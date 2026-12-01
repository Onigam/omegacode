/**
 * SDK message → `ProviderEvent[]`. Holds only the small state needed to map a stream
 * (which text is open, which tool calls are known, the latest usage); it performs no I/O
 * and never throws on an unexpected message.
 *
 * What is deliberately not surfaced: text and reasoning produced inside a sub-agent. Only a
 * sub-agent's tool calls are shown, nested under the call that started it, to keep the
 * timeline readable.
 */
import type { TokenUsage, ToolDetail } from "@omegacode/contracts";
import type { Logger } from "../../logger.ts";
import type { ProviderEvent } from "../port.ts";
import {
  AssistantMessageSchema,
  AuthStatusSchema,
  EnvelopeSchema,
  parseContentBlocks,
  type RawUsage,
  ReplyStampSchema,
  type ResultMessage,
  ResultMessageSchema,
  StreamEventMessageSchema,
  StreamEventSchema,
  UserMessageSchema,
} from "./message-schemas.ts";
import type { FailureHint } from "./result-classifier.ts";
import { mapSystemMessage, type SystemState } from "./system-messages.ts";
import { createTextStream } from "./text-stream.ts";
import { type ToolInput, toolDetailFor } from "./tool-detail.ts";
import { toolResultEvents, toolResultText } from "./tool-results.ts";
import { contextTokensOf, mergeUsage, toTokenUsage } from "./usage.ts";

/**
 * Tools whose whole purpose is to ask the user something. They reach the user as a request
 * (a question, a plan to approve), so showing them as tool rows too would only add a line
 * of raw JSON to the timeline.
 */
const INTERACTION_TOOLS: ReadonlySet<string> = new Set(["AskUserQuestion", "ExitPlanMode"]);

export interface MapperOutput {
  events: ProviderEvent[];
  /** Session id from an `init` message: the cursor to resume this conversation with. */
  sessionId: string | null;
  /** Set when the message ends a turn; the session decides whose, and classifies it. */
  result: ResultMessage | null;
  /**
   * The message shows the model at work on the main thread, so a turn is running. Never
   * set by a sub-agent's frames, a replayed message or the CLI's own notices.
   */
  working: boolean;
  /** Uuids of the user messages the CLI says this reply answers; empty when it does not say. */
  answering: readonly string[];
}

export interface MessageMapper {
  map(message: unknown): MapperOutput;
  /** Announces a tool call that a permission request names before its snapshot arrived. */
  announceTool(toolUseId: string, toolName: string, input: ToolInput): ProviderEvent[];
  /** Records that the user refused a tool call, so its result is reported as `denied`. */
  markDenied(toolUseId: string, reason: string | null): void;
  /** Why the last API request of the turn failed, if it did. Reading it clears it. */
  takeFailureHint(): FailureHint | null;
  /** Turn totals from the result, with the context size of the latest request. */
  turnUsage(result: ResultMessage): TokenUsage | null;
  /** Closes whatever a turn left open. Call once per `result`, before `turn.finished` if one follows. */
  endTurn(): ProviderEvent[];
}

interface KnownTool {
  toolName: string;
  detail: ToolDetail;
  finished: boolean;
}

/** Model name Claude Code puts on messages it wrote itself (notices, API error texts). */
const SYNTHETIC_MODEL = "<synthetic>";
/** Snapshots remembered to recognise a replay; old ones are forgotten first. */
const MAX_SEEN_SNAPSHOTS = 2_000;

function answeredBy(message: unknown): string[] {
  const stamp = ReplyStampSchema.safeParse(message);
  if (!stamp.success) return [];
  const { user_message_uuid: latest, user_message_uuids: all = [] } = stamp.data;
  return latest === undefined ? all : [...all, latest];
}

export function createMessageMapper(log: Logger): MessageMapper {
  const text = createTextStream();
  const tools = new Map<string, KnownTool>();
  const denials = new Map<string, { reason: string | null }>();
  const seenSnapshots = new Set<string>();
  const ignoredTypes = new Set<string>();
  const contextWindows = new Map<string, number>();
  const system: SystemState = { retrying: false, compacting: false };
  let model: string | null = null;
  let requestUsage: RawUsage | null = null;
  let failureHint: FailureHint | null = null;

  const output = (events: ProviderEvent[] = []): MapperOutput => ({
    events,
    sessionId: null,
    result: null,
    working: false,
    answering: [],
  });
  const atWork = (events: ProviderEvent[]): MapperOutput => ({ ...output(events), working: true });

  /** Logs an ignored message kind once, by name only: content never reaches the log. */
  const ignore = (kind: string): MapperOutput => {
    if (!ignoredTypes.has(kind)) {
      ignoredTypes.add(kind);
      log.debug("claude: ignoring message kind", { kind });
    }
    return output();
  };

  const contextWindow = (): number | null => {
    if (model !== null) {
      const exact = contextWindows.get(model);
      if (exact !== undefined) return exact;
      // Usage is keyed by ids that may carry a suffix the message's model lacks, or the reverse.
      for (const [name, window] of contextWindows) {
        if (name.startsWith(model) || model.startsWith(name)) return window;
      }
    }
    const [only] = contextWindows.size === 1 ? contextWindows.values() : [];
    return only ?? null;
  };

  const usageEvent = (): ProviderEvent[] => {
    if (requestUsage === null) return [];
    const usage = toTokenUsage(requestUsage, contextTokensOf(requestUsage), contextWindow());
    return [{ type: "usage", usage }];
  };

  const startTool = (
    id: string,
    toolName: string,
    input: ToolInput,
    parentKey: string | null,
  ): ProviderEvent[] => {
    if (tools.has(id) || INTERACTION_TOOLS.has(toolName)) return [];
    const detail = toolDetailFor(toolName, input);
    tools.set(id, { toolName, detail, finished: false });
    return [{ type: "tool.started", key: id, toolName, detail, parentKey }];
  };

  const mapStreamEvent = (message: unknown): MapperOutput => {
    const envelope = StreamEventMessageSchema.safeParse(message);
    // Sub-agent streams are not shown; see the module comment.
    if (!envelope.success || envelope.data.parent_tool_use_id) return output();
    const parsed = StreamEventSchema.safeParse(envelope.data.event);
    if (!parsed.success) return output();
    const event = parsed.data;
    switch (event.type) {
      case "message_start": {
        system.retrying = false;
        model = event.message.model ?? model;
        requestUsage = event.message.usage ?? {};
        return atWork([...text.messageStart(event.message.id), ...usageEvent()]);
      }
      case "message_delta": {
        if (!event.usage) return output();
        requestUsage = mergeUsage(requestUsage, event.usage);
        return output(usageEvent());
      }
      case "content_block_start": {
        const block = event.content_block;
        if (block.type === "text") {
          return output(text.blockStart(event.index, "text", block.text ?? ""));
        }
        if (block.type === "thinking") {
          return output(text.blockStart(event.index, "thinking", block.thinking ?? ""));
        }
        return output();
      }
      case "content_block_delta": {
        const delta = event.delta;
        if (delta.type === "text_delta")
          return output(text.blockDelta(event.index, delta.text ?? ""));
        if (delta.type === "thinking_delta") {
          return output(text.blockDelta(event.index, delta.thinking ?? ""));
        }
        return output();
      }
      case "content_block_stop":
        return output(text.blockStop(event.index));
    }
  };

  const mapAssistant = (message: unknown): MapperOutput => {
    const parsed = AssistantMessageSchema.safeParse(message);
    if (!parsed.success) return ignore("assistant (unreadable)");
    const { uuid, error, parent_tool_use_id: parentKey } = parsed.data;
    const { id, model: messageModel, content } = parsed.data.message;
    // A replayed snapshot must not announce its blocks a second time — nor, arriving after
    // its turn has ended, pass for the start of a new one. So it is remembered past the turn.
    if (uuid !== undefined) {
      if (seenSnapshots.has(uuid)) return output();
      seenSnapshots.add(uuid);
      if (seenSnapshots.size > MAX_SEEN_SNAPSHOTS) {
        const [oldest] = seenSnapshots;
        if (oldest !== undefined) seenSnapshots.delete(oldest);
      }
    }
    const blocks = parseContentBlocks(content);
    const events: ProviderEvent[] = [];

    if (parentKey) {
      for (const block of blocks) {
        if (block.type === "tool_use") {
          events.push(...startTool(block.id, block.name, block.input, parentKey));
        }
      }
      return output(events);
    }

    system.retrying = false;
    const written = blocks.flatMap((block) => (block.type === "text" ? [block.text] : []));
    if (error !== undefined) noteFailure(error, written.join("\n").trim());
    if (messageModel === SYNTHETIC_MODEL) {
      // Claude Code's own words, not the model's. An error text is kept for the turn's
      // outcome instead, so it is not shown twice.
      const notice = written.join("\n").trim();
      if (error === undefined && notice !== "") {
        events.push({ type: "notice", level: "info", code: "generic", text: notice });
      }
      return output(events);
    }

    if (messageModel !== undefined) model = messageModel;
    for (const block of blocks) {
      if (block.type === "text") events.push(...text.snapshot(id, "text", block.text));
      else if (block.type === "thinking") {
        events.push(...text.snapshot(id, "thinking", block.thinking));
      } else if (block.type === "tool_use") {
        events.push(...startTool(block.id, block.name, block.input, null));
      }
    }
    return atWork(events);
  };

  const noteFailure = (error: string, cliText: string) => {
    // The CLI recovers from a cut-off response on its own; it is not a failed turn.
    if (error === "max_output_tokens") return;
    const cause =
      error === "authentication_failed"
        ? "auth_required"
        : error === "rate_limit" || error === "overloaded"
          ? "rate_limited"
          : "provider_error";
    failureHint = { cause, text: cliText === "" ? null : cliText };
  };

  const mapUser = (message: unknown): MapperOutput => {
    const parsed = UserMessageSchema.safeParse(message);
    if (!parsed.success || parsed.data.isReplay === true) return output();
    const results = parseContentBlocks(parsed.data.message.content).flatMap((block) =>
      block.type === "tool_result" ? [block] : [],
    );
    // One structured result travels with the message; with several blocks it is ambiguous.
    const structured = results.length === 1 ? parsed.data.tool_use_result : undefined;
    const events: ProviderEvent[] = [];
    for (const block of results) {
      const tool = tools.get(block.tool_use_id);
      if (!tool || tool.finished) continue;
      tool.finished = true;
      events.push(
        ...toolResultEvents({
          key: block.tool_use_id,
          toolName: tool.toolName,
          detail: tool.detail,
          resultText: toolResultText(block.content),
          isError: block.is_error === true,
          structured,
          denial: denials.get(block.tool_use_id) ?? null,
        }),
      );
    }
    return output(events);
  };

  const mapResult = (message: unknown): MapperOutput => {
    const parsed = ResultMessageSchema.safeParse(message);
    // A result always ends the turn, readable or not: a turn must never hang on a parse.
    const result: ResultMessage = parsed.success
      ? parsed.data
      : { type: "result", subtype: "unknown", is_error: true };
    for (const [name, usage] of Object.entries(result.modelUsage ?? {})) {
      if (usage.contextWindow !== undefined && usage.contextWindow > 0) {
        contextWindows.set(name, usage.contextWindow);
      }
    }
    return { ...output(), result };
  };

  return {
    map(message) {
      const envelope = EnvelopeSchema.safeParse(message);
      if (!envelope.success) return ignore("(no type)");
      switch (envelope.data.type) {
        case "stream_event":
          return { ...mapStreamEvent(message), answering: answeredBy(message) };
        case "assistant":
          return { ...mapAssistant(message), answering: answeredBy(message) };
        case "user":
          return mapUser(message);
        case "result":
          return mapResult(message);
        case "system": {
          const mapped = mapSystemMessage(envelope.data.subtype ?? "", message, system);
          if (mapped === null) return ignore(`system/${envelope.data.subtype ?? ""}`);
          if (mapped.model !== null) model = mapped.model;
          if (mapped.denied) denials.set(mapped.denied.toolUseId, { reason: mapped.denied.reason });
          return { ...output(mapped.events), sessionId: mapped.sessionId };
        }
        case "auth_status": {
          const parsed = AuthStatusSchema.safeParse(message);
          const problem = parsed.success ? parsed.data.error : undefined;
          if (!problem) return output();
          return output([{ type: "notice", level: "error", code: "auth_required", text: problem }]);
        }
        default:
          return ignore(envelope.data.type);
      }
    },
    announceTool(toolUseId, toolName, input) {
      return startTool(toolUseId, toolName, input, null);
    },
    markDenied(toolUseId, reason) {
      denials.set(toolUseId, { reason });
    },
    takeFailureHint() {
      const hint = failureHint;
      failureHint = null;
      return hint;
    },
    turnUsage(result) {
      if (!result.usage) return null;
      const context = requestUsage === null ? null : contextTokensOf(requestUsage);
      return toTokenUsage(result.usage, context, contextWindow());
    },
    endTurn() {
      const events = text.flush();
      // A call that never got a result is the engine's to settle (it knows how the turn
      // ended); only a refusal is something it cannot know, so that much is said here.
      for (const [key, tool] of tools) {
        const denial = tool.finished ? undefined : denials.get(key);
        if (denial)
          events.push({ type: "tool.updated", key, status: "denied", error: denial.reason });
      }
      tools.clear();
      denials.clear();
      system.retrying = false;
      system.compacting = false;
      failureHint = null;
      return events;
    },
  };
}
