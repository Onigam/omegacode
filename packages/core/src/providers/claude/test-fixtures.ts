/**
 * Test support: SDK messages for scripting a session (the fake `query` is in `fake-sdk.ts`).
 *
 * Every builder is typed against the SDK's own declarations (through `Pick`, to leave out
 * the dozens of fields the adapter never reads), so a field renamed in a future SDK breaks
 * the build here instead of silently breaking the adapter.
 */
import type { UUID } from "node:crypto";
import type {
  SDKAPIRetryMessage,
  SDKAssistantMessage,
  SDKCompactBoundaryMessage,
  SDKPartialAssistantMessage,
  SDKPermissionDeniedMessage,
  SDKResultError,
  SDKResultSuccess,
  SDKStatusMessage,
  SDKSystemMessage,
} from "@anthropic-ai/claude-agent-sdk";
import type { ProviderEvent } from "../port.ts";
import type { SDKUserMessage } from "./sdk.ts";

type ApiMessage = SDKAssistantMessage["message"];
type ApiUsage = Pick<
  ApiMessage["usage"],
  "input_tokens" | "output_tokens" | "cache_read_input_tokens" | "cache_creation_input_tokens"
>;
type StreamEvent = SDKPartialAssistantMessage["event"];
type EventOf<T extends StreamEvent["type"]> = Extract<StreamEvent, { type: T }>;
type ContentBlock = ApiMessage["content"][number];

export const SESSION_ID = "5e551017-0000-4000-8000-000000000001";
export const MODEL = "claude-test-1";

let uuidCounter = 0;
export function nextUuid(): UUID {
  uuidCounter += 1;
  return `00000000-0000-4000-8000-${String(uuidCounter).padStart(12, "0")}`;
}

// ── system ───────────────────────────────────────────────────────────────────

export function init(
  sessionId = SESSION_ID,
): Pick<SDKSystemMessage, "type" | "subtype" | "session_id" | "model" | "permissionMode"> {
  return {
    type: "system",
    subtype: "init",
    session_id: sessionId,
    model: MODEL,
    permissionMode: "default",
  };
}

export function status(
  fields: Partial<Pick<SDKStatusMessage, "status" | "compact_result" | "compact_error">>,
): Pick<SDKStatusMessage, "type" | "subtype" | "status" | "session_id"> {
  return { type: "system", subtype: "status", status: null, session_id: SESSION_ID, ...fields };
}

export function compactBoundary(): Pick<
  SDKCompactBoundaryMessage,
  "type" | "subtype" | "compact_metadata" | "session_id"
> {
  return {
    type: "system",
    subtype: "compact_boundary",
    compact_metadata: { trigger: "auto", pre_tokens: 150_000 },
    session_id: SESSION_ID,
  };
}

export function apiRetry(
  errorStatus: number | null,
  error: SDKAPIRetryMessage["error"] = "unknown",
): Pick<
  SDKAPIRetryMessage,
  "type" | "subtype" | "attempt" | "max_retries" | "error_status" | "error"
> {
  return {
    type: "system",
    subtype: "api_retry",
    attempt: 1,
    max_retries: 10,
    error_status: errorStatus,
    error,
  };
}

export function permissionDenied(
  toolUseId: string,
  message: string,
): Pick<SDKPermissionDeniedMessage, "type" | "subtype" | "tool_name" | "tool_use_id" | "message"> {
  return {
    type: "system",
    subtype: "permission_denied",
    tool_name: "Bash",
    tool_use_id: toolUseId,
    message,
  };
}

// ── stream events ────────────────────────────────────────────────────────────

function streamEvent(
  event: unknown,
  parent: string | null,
): Pick<SDKPartialAssistantMessage, "type" | "parent_tool_use_id" | "session_id"> & {
  event: unknown;
} {
  return { type: "stream_event", parent_tool_use_id: parent, session_id: SESSION_ID, event };
}

export function messageStart(
  id: string,
  usage: Partial<ApiUsage> = {},
  parent: string | null = null,
) {
  const event: Pick<EventOf<"message_start">, "type"> & {
    message: Pick<ApiMessage, "id" | "model" | "role" | "type"> & { usage: Partial<ApiUsage> };
  } = {
    type: "message_start",
    message: { id, model: MODEL, role: "assistant", type: "message", usage },
  };
  return streamEvent(event, parent);
}

export function blockStart(index: number, kind: "text" | "thinking", parent: string | null = null) {
  const event: EventOf<"content_block_start"> =
    kind === "text"
      ? {
          type: "content_block_start",
          index,
          content_block: { type: "text", text: "", citations: null },
        }
      : {
          type: "content_block_start",
          index,
          content_block: { type: "thinking", thinking: "", signature: "" },
        };
  return streamEvent(event, parent);
}

export function textDelta(index: number, text: string, parent: string | null = null) {
  const event: EventOf<"content_block_delta"> = {
    type: "content_block_delta",
    index,
    delta: { type: "text_delta", text },
  };
  return streamEvent(event, parent);
}

export function thinkingDelta(index: number, thinking: string) {
  const event: Pick<EventOf<"content_block_delta">, "type" | "index"> & {
    delta: { type: "thinking_delta"; thinking: string };
  } = { type: "content_block_delta", index, delta: { type: "thinking_delta", thinking } };
  return streamEvent(event, null);
}

export function blockStop(index: number) {
  const event: EventOf<"content_block_stop"> = { type: "content_block_stop", index };
  return streamEvent(event, null);
}

export function messageDelta(usage: Partial<ApiUsage>) {
  const event: Pick<EventOf<"message_delta">, "type"> & { usage: Partial<ApiUsage> } = {
    type: "message_delta",
    usage,
  };
  return streamEvent(event, null);
}

// ── assistant and user messages ──────────────────────────────────────────────

export const textBlock = (text: string): ContentBlock => ({ type: "text", text, citations: null });
export const thinkingBlock = (thinking: string): ContentBlock => ({
  type: "thinking",
  thinking,
  signature: "sig",
});
export const toolUse = (
  id: string,
  name: string,
  input: Record<string, unknown>,
): ContentBlock => ({
  type: "tool_use",
  id,
  name,
  input,
});

export function assistant(
  id: string,
  content: ContentBlock[],
  extra: Partial<Pick<SDKAssistantMessage, "parent_tool_use_id" | "error" | "uuid">> & {
    model?: string;
  } = {},
): Pick<SDKAssistantMessage, "type" | "parent_tool_use_id" | "uuid" | "session_id"> & {
  message: Pick<ApiMessage, "id" | "model" | "role" | "type" | "content">;
} {
  const { model = MODEL, ...envelope } = extra;
  return {
    type: "assistant",
    parent_tool_use_id: null,
    uuid: nextUuid(),
    session_id: SESSION_ID,
    ...envelope,
    message: { id, model, role: "assistant", type: "message", content },
  };
}

export function toolResult(
  toolUseId: string,
  content: string,
  extra: { isError?: boolean; structured?: unknown; parent?: string | null } = {},
): SDKUserMessage {
  return {
    type: "user",
    parent_tool_use_id: extra.parent ?? null,
    message: {
      role: "user",
      content: [
        {
          type: "tool_result",
          tool_use_id: toolUseId,
          content,
          ...(extra.isError === undefined ? {} : { is_error: extra.isError }),
        },
      ],
    },
    ...(extra.structured === undefined ? {} : { tool_use_result: extra.structured }),
  };
}

// ── results ──────────────────────────────────────────────────────────────────

type SuccessFields = Pick<
  SDKResultSuccess,
  "is_error" | "result" | "api_error_status" | "terminal_reason"
> & {
  usage: Partial<ApiUsage>;
  modelUsage: Record<string, Pick<SDKResultSuccess["modelUsage"][string], "contextWindow">>;
};

export function resultSuccess(
  fields: Partial<SuccessFields> = {},
): Pick<SDKResultSuccess, "type" | "subtype"> & Partial<SuccessFields> {
  return {
    type: "result",
    subtype: "success",
    is_error: false,
    result: "done",
    usage: {
      input_tokens: 10,
      output_tokens: 5,
      cache_read_input_tokens: 100,
      cache_creation_input_tokens: 20,
    },
    modelUsage: { [MODEL]: { contextWindow: 200_000 } },
    ...fields,
  };
}

export function resultError(
  subtype: SDKResultError["subtype"],
  fields: Partial<Pick<SDKResultError, "errors" | "terminal_reason" | "is_error">> = {},
): Pick<SDKResultError, "type" | "subtype" | "is_error" | "errors"> &
  Partial<Pick<SDKResultError, "terminal_reason">> {
  return { type: "result", subtype, is_error: true, errors: [], ...fields };
}

/** Lets promise continuations run; independent of timers, so it works with fake ones. */
export async function flush(): Promise<void> {
  for (let i = 0; i < 50; i++) await Promise.resolve();
}

export const eventTypes = (events: readonly ProviderEvent[]) => events.map((event) => event.type);
