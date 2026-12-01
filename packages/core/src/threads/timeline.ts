/**
 * Writes one thread's timeline: turns provider keys into items, keeps the items that are
 * still changing in memory, and persists and announces every change in that order.
 *
 * Everything here is synchronous on purpose. `node:sqlite` is synchronous too, so "persist,
 * then emit" cannot be interleaved with another change and events leave in commit order.
 */
import {
  type AssistantMessageItem,
  type Attachment,
  type ItemId,
  type NoticeItem,
  type ReasoningItem,
  type ThreadId,
  type TimelineItem,
  type ToolCallItem,
  type ToolCallPatch,
  type ToolCallStatus,
  ToolDetail,
  type TurnId,
} from "@omegacode/contracts";
import type { Clock, Timers } from "../deps.ts";
import type { IdFactory } from "../ids.ts";
import type { Logger } from "../logger.ts";
import type { Store } from "../store/store.ts";
import {
  type CoalescedDelta,
  createDeltaCoalescer,
  type DeltaCoalescer,
} from "./delta-coalescer.ts";
import { appendCapped, capOutput } from "./output-cap.ts";
import type { ThreadEmitter } from "./thread-events.ts";

type TextItem = AssistantMessageItem | ReasoningItem;
type LiveItem = TextItem | ToolCallItem;
type TextChannel = "assistant" | "reasoning";

export interface ToolUpdate {
  status?: ToolCallStatus;
  detail?: ToolDetail;
  error?: string | null;
}

export interface NoticeSpec {
  level: NoticeItem["level"];
  code: NoticeItem["code"];
  text: string;
}

export interface TimelineDeps {
  threadId: ThreadId;
  store: Store;
  events: ThreadEmitter;
  clock: Clock;
  timers: Timers;
  ids: IdFactory;
  log: Logger;
}

/** A long stream is written through to SQLite this often, so a crash loses seconds, not minutes. */
export const STREAM_PERSIST_INTERVAL_MS = 2000;

/** What an unfinished tool call becomes when its turn ends without the provider settling it. */
export const INTERRUPTED_TOOL_ERROR = "Interrupted";

/**
 * A detail is checked before it is stored: one that is not a `ToolDetail` (an adapter bug)
 * would make the row, and with it the thread, unreadable. The call is then shown as a tool
 * the app does not model.
 */
function validDetail(detail: ToolDetail): ToolDetail | null {
  const parsed = ToolDetail.safeParse(detail);
  return parsed.success ? parsed.data : null;
}

const UNREADABLE_DETAIL: ToolDetail = { type: "other", input: "" };

/** Applies the output cap to a command detail coming from the provider. */
function capDetail(detail: ToolDetail): ToolDetail {
  if (detail.type !== "command") return detail;
  const capped = capOutput(detail.output);
  return capped.truncated ? { ...detail, output: capped.output, outputTruncated: true } : detail;
}

/**
 * A detail from the provider replaces the stored one, with one protection: output that was
 * already streamed is kept when the new detail carries none (an adapter reporting only the
 * exit code must not blank the transcript).
 */
function mergeDetail(previous: ToolDetail, incoming: ToolDetail): ToolDetail {
  if (incoming.type === "command" && incoming.output === "" && previous.type === "command") {
    return {
      ...incoming,
      output: previous.output,
      outputTruncated: previous.outputTruncated || incoming.outputTruncated,
    };
  }
  return capDetail(incoming);
}

/**
 * The detail as it goes into a patch. Command output the UI already holds is left out: it
 * arrived as deltas, and repeating up to the whole cap in every patch would send it across
 * the process boundary twice. An empty `output` in a patch therefore means "unchanged". It
 * is sent when the patch really changes it, and once as a truncated call settles, when the
 * UI may hold more than the item keeps.
 */
function detailForPatch(previous: ToolDetail, next: ToolDetail, settling: boolean): ToolDetail {
  if (next.type !== "command" || next.output === "") return next;
  const known = previous.type === "command" && previous.output === next.output;
  return known && !(settling && next.outputTruncated) ? { ...next, output: "" } : next;
}

const isTextItem = (item: TimelineItem): item is TextItem =>
  item.kind === "assistant_message" || item.kind === "reasoning";

export class Timeline {
  private readonly deps: TimelineDeps;
  private readonly coalescer: DeltaCoalescer;
  /** Items that can still change: streaming text and running tool calls. */
  private readonly live = new Map<ItemId, { item: LiveItem; dirty: boolean }>();
  /** Provider key → item, for the current provider session. */
  private readonly itemIds = new Map<string, ItemId>();
  /** When the oldest unsaved streamed change happened; null when everything is saved. */
  private dirtySince: number | null = null;

  constructor(deps: TimelineDeps) {
    this.deps = deps;
    this.coalescer = createDeltaCoalescer({
      timers: deps.timers,
      onFlush: (deltas) => this.release(deltas),
    });
  }

  // ── Text ───────────────────────────────────────────────────────────────────

  textDelta(turnId: TurnId | null, key: string, channel: TextChannel, delta: string): void {
    const mapKey = textKey(channel, key);
    const known = this.itemIds.get(mapKey);
    if (known === undefined) {
      const item: TextItem = {
        ...this.base(turnId),
        kind: channel === "assistant" ? "assistant_message" : "reasoning",
        text: "",
        streaming: true,
      };
      this.itemIds.set(mapKey, item.id);
      this.add(item);
      this.live.set(item.id, { item, dirty: false });
      this.appendText(item.id, delta);
      return;
    }
    this.appendText(known, delta);
  }

  /**
   * The authoritative text for a key. It replaces whatever was streamed (the stream and the
   * final message both carry the text; the key is what keeps them one item), and creates a
   * finished item when nothing was streamed at all.
   */
  textDone(turnId: TurnId | null, key: string, channel: TextChannel, text: string): void {
    const mapKey = textKey(channel, key);
    const known = this.itemIds.get(mapKey);
    if (known === undefined) {
      const item: TextItem = {
        ...this.base(turnId),
        kind: channel === "assistant" ? "assistant_message" : "reasoning",
        text,
        streaming: false,
      };
      this.itemIds.set(mapKey, item.id);
      this.add(item);
      return;
    }
    const current = this.live.get(known)?.item ?? this.deps.store.items.get(known);
    if (!current || !isTextItem(current)) return;
    // A repeated final message changes nothing and is not worth an event.
    if (!current.streaming && current.text === text) return;
    const done: TextItem = { ...current, text, streaming: false };
    this.live.delete(known);
    this.deps.store.items.update(done);
    this.deps.events.emit({ type: "item.text_done", itemId: known, text });
  }

  private appendText(itemId: ItemId, delta: string): void {
    const entry = this.live.get(itemId);
    // No live entry means the item is final: a stray delta after `text.done` must not reopen it.
    if (!entry || !isTextItem(entry.item) || delta === "") return;
    entry.item = { ...entry.item, text: entry.item.text + delta };
    this.markDirty(entry);
    this.coalescer.push(itemId, "text", delta);
  }

  // ── Tool calls ─────────────────────────────────────────────────────────────

  toolStarted(
    turnId: TurnId | null,
    key: string,
    toolName: string,
    detail: ToolDetail,
    parentKey: string | null,
  ): void {
    if (this.itemIds.has(toolKey(key))) {
      // A replayed start is an update: the key already has its item.
      this.toolUpdated(key, { detail });
      return;
    }
    const item: ToolCallItem = {
      ...this.base(turnId),
      kind: "tool_call",
      toolName,
      status: "running",
      detail: capDetail(this.checked(detail)),
      error: null,
      parentItemId: parentKey === null ? null : (this.itemIds.get(toolKey(parentKey)) ?? null),
      completedAt: null,
    };
    this.itemIds.set(toolKey(key), item.id);
    this.add(item);
    this.live.set(item.id, { item, dirty: false });
  }

  toolOutput(key: string, delta: string): void {
    const itemId = this.itemIds.get(toolKey(key));
    const entry = itemId === undefined ? undefined : this.live.get(itemId);
    if (itemId === undefined || !entry || entry.item.kind !== "tool_call") {
      this.deps.log.debug("output for an unknown or finished tool call ignored");
      return;
    }
    const detail = entry.item.detail;
    if (detail.type !== "command" || delta === "") return;
    const capped = appendCapped(detail.output, delta);
    entry.item = {
      ...entry.item,
      detail: {
        ...detail,
        output: capped.output,
        outputTruncated: detail.outputTruncated || capped.truncated,
      },
    };
    this.markDirty(entry);
    // The UI gets every byte live; only what is kept on the item is capped.
    this.coalescer.push(itemId, "output", delta);
  }

  toolUpdated(key: string, update: ToolUpdate): void {
    const itemId = this.itemIds.get(toolKey(key));
    if (itemId === undefined) {
      this.deps.log.debug("update for an unknown tool call ignored");
      return;
    }
    const current = this.live.get(itemId)?.item ?? this.deps.store.items.get(itemId);
    if (current?.kind !== "tool_call") return;
    this.applyToolPatch(current, {
      ...(update.status !== undefined && update.status !== current.status
        ? { status: update.status }
        : {}),
      ...(update.detail !== undefined
        ? { detail: mergeDetail(current.detail, this.checked(update.detail)) }
        : {}),
      ...(update.error !== undefined && update.error !== current.error
        ? { error: update.error }
        : {}),
    });
  }

  private checked(detail: ToolDetail): ToolDetail {
    const valid = validDetail(detail);
    if (valid === null) this.deps.log.error("tool detail from the provider is not valid");
    return valid ?? UNREADABLE_DETAIL;
  }

  /** The item a tool key refers to, if that tool call was announced. */
  toolItemId(key: string): ItemId | null {
    return this.itemIds.get(toolKey(key)) ?? null;
  }

  private applyToolPatch(current: ToolCallItem, changes: ToolCallPatch): void {
    const patch: ToolCallPatch = { ...changes };
    const settling =
      patch.status !== undefined && patch.status !== "running" && current.status === "running";
    if (settling) {
      patch.completedAt = this.deps.clock.now();
      // Past the cap the UI holds more output than the item does. Sending the kept detail
      // once, as the call settles, brings its copy back in line with what is stored.
      if (
        patch.detail === undefined &&
        current.detail.type === "command" &&
        current.detail.outputTruncated
      ) {
        patch.detail = current.detail;
      }
    } else if (patch.status === "running") {
      patch.completedAt = null;
    }
    if (Object.keys(patch).length === 0) return;
    const next: ToolCallItem = {
      ...current,
      status: patch.status ?? current.status,
      detail: patch.detail ?? current.detail,
      error: patch.error !== undefined ? patch.error : current.error,
      completedAt: patch.completedAt !== undefined ? patch.completedAt : current.completedAt,
    };
    if (next.status === "running") this.live.set(next.id, { item: next, dirty: false });
    else this.live.delete(next.id);
    this.deps.store.items.update(next);
    this.deps.events.emit({
      type: "item.tool_updated",
      itemId: next.id,
      patch:
        patch.detail === undefined
          ? patch
          : { ...patch, detail: detailForPatch(current.detail, patch.detail, settling) },
    });
  }

  // ── Whole items ────────────────────────────────────────────────────────────

  userMessage(turnId: TurnId, text: string, attachments: Attachment[]): void {
    this.add({ ...this.base(turnId), kind: "user_message", text, attachments });
  }

  notice(turnId: TurnId | null, notice: NoticeSpec): void {
    this.add({ ...this.base(turnId), kind: "notice", ...notice });
  }

  // ── Lifecycle ──────────────────────────────────────────────────────────────

  /** Releases buffered deltas now, so that the next event comes after them. */
  flush(): void {
    this.coalescer.flush();
  }

  /** Brings SQLite fully up to date, for a snapshot read. */
  settle(): void {
    this.coalescer.flush();
    this.persistDirty();
  }

  /**
   * Settles everything still open, when a turn or the session ends. Text simply stops
   * streaming. A tool call the provider never settled is assumed done after a completed
   * turn, and marked failed otherwise.
   */
  finalize(turnOutcome: "completed" | "interrupted"): void {
    this.coalescer.flush();
    for (const { item } of [...this.live.values()]) {
      if (item.kind === "tool_call") {
        this.applyToolPatch(
          item,
          turnOutcome === "completed"
            ? { status: "completed" }
            : { status: "failed", error: INTERRUPTED_TOOL_ERROR },
        );
      } else {
        this.deps.store.items.update({ ...item, streaming: false });
        this.deps.events.emit({ type: "item.text_done", itemId: item.id, text: item.text });
      }
    }
    this.live.clear();
    this.dirtySince = null;
  }

  /** Keys belong to a provider session; a new session may reuse them for other things. */
  forgetKeys(): void {
    this.itemIds.clear();
  }

  dispose(): void {
    this.coalescer.cancel();
  }

  // ── Internals ──────────────────────────────────────────────────────────────

  private base(turnId: TurnId | null) {
    return {
      id: this.deps.ids.item(),
      threadId: this.deps.threadId,
      turnId,
      position: this.deps.store.threads.takePosition(this.deps.threadId),
      createdAt: this.deps.clock.now(),
    };
  }

  private add(item: TimelineItem): void {
    this.deps.store.items.insert(item);
    this.deps.events.emit({ type: "item.added", item });
  }

  private markDirty(entry: { dirty: boolean }): void {
    entry.dirty = true;
    this.dirtySince ??= this.deps.clock.now();
  }

  private release(deltas: CoalescedDelta[]): void {
    for (const { itemId, kind, delta } of deltas) {
      this.deps.events.emit(
        kind === "text"
          ? { type: "item.text_delta", itemId, delta }
          : { type: "item.output_delta", itemId, delta },
      );
    }
    if (
      this.dirtySince !== null &&
      this.deps.clock.now() - this.dirtySince >= STREAM_PERSIST_INTERVAL_MS
    ) {
      this.persistDirty();
    }
  }

  private persistDirty(): void {
    for (const entry of this.live.values()) {
      if (!entry.dirty) continue;
      this.deps.store.items.update(entry.item);
      entry.dirty = false;
    }
    this.dirtySince = null;
  }
}

// The channel is part of the key so that an adapter reusing one native id for a message's
// reasoning and its answer still gets two items.
const textKey = (channel: TextChannel, key: string) => `${channel}\u0000${key}`;
const toolKey = (key: string) => `tool\u0000${key}`;
