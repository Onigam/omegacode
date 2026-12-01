/**
 * One mock thread: its timeline, turns, open requests and per-thread `seq`, mirroring the
 * engine's ThreadRuntime closely enough that the UI cannot tell the difference. Every
 * mutation goes through a method that also emits the matching contract event.
 */
import {
  type Attachment,
  ItemId,
  type NoticeItem,
  type PendingRequest,
  RequestId,
  type RequestResponse,
  type Thread,
  type ThreadEvent,
  type ThreadSnapshot,
  type TimelineItem,
  type TokenUsage,
  type ToolCallPatch,
  type Turn,
  TurnId,
} from "@omegacode/contracts";
import type { ScriptStep } from "./script";
import { TurnRunner } from "./turn-runner";

export interface MockTimers {
  set(callback: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

/** What a thread needs from the engine around it. */
export interface RuntimeHost {
  now(): number;
  /** Moves the mock clock, used while history is built instantly. */
  advance(ms: number): void;
  /** Returns the mock clock to real time, when a script goes from history to live. */
  syncClock(): void;
  timers: MockTimers;
  nextId(prefix: string): string;
  emit(event: unknown): void;
  threadChanged(thread: Thread): void;
  isOnScreen(threadId: string): boolean;
}

export interface UserMessage {
  text: string;
  attachments: Attachment[];
}

export type TurnOutcome =
  | { status: "completed" }
  | { status: "interrupted" }
  | { status: "failed"; error: string; code: NoticeItem["code"] };

interface OpenRequest {
  request: PendingRequest;
  resolve: (response: RequestResponse) => void;
}

type ThreadEventBody = ThreadEvent extends infer E
  ? E extends ThreadEvent
    ? Omit<E, "threadId" | "seq">
    : never
  : never;

const DEFAULT_TITLE = "New thread";

export class MockThread {
  thread: Thread;
  items: TimelineItem[] = [];
  turns: Turn[] = [];
  /** Played for messages that arrive without a scripted reply. */
  reply: ScriptStep[];
  readonly allowedScopes = new Set<string>();

  private readonly requests = new Map<string, OpenRequest>();
  private readonly queue: { message: UserMessage; script: ScriptStep[] }[] = [];
  private seq = 0;
  private position = 0;
  private activeTurn: Turn | null = null;
  private runner: TurnRunner | null = null;

  constructor(
    thread: Thread,
    reply: ScriptStep[],
    private readonly host: RuntimeHost,
  ) {
    this.thread = thread;
    this.reply = reply;
  }

  snapshot(): ThreadSnapshot {
    return {
      thread: this.thread,
      items: this.items,
      turns: this.turns,
      pendingRequests: [...this.requests.values()].map((open) => open.request),
      seq: this.seq,
    };
  }

  get running(): boolean {
    return this.activeTurn !== null;
  }

  // ── Commands ───────────────────────────────────────────────────────────────

  /** Starts a turn, or queues the message behind the running one, as the engine does. */
  send(message: UserMessage, script: ScriptStep[] = this.reply, instant = false): void {
    this.queue.push({ message, script });
    if (!this.activeTurn) this.startNextTurn(instant);
  }

  interrupt(): void {
    if (!this.activeTurn) return;
    this.queue.length = 0;
    this.finishTurn({ status: "interrupted" });
  }

  /** Returns false when no such request is open. */
  respond(requestId: string, response: RequestResponse): boolean {
    const open = this.requests.get(requestId);
    if (!open || open.request.kind !== response.kind) return false;
    this.closeRequest(requestId, "answered");
    open.resolve(response);
    return true;
  }

  patch(changes: Partial<Thread>, touch = false): void {
    this.thread = {
      ...this.thread,
      ...changes,
      ...(touch ? { updatedAt: this.host.now() } : {}),
    };
    this.host.threadChanged(this.thread);
  }

  dispose(): void {
    this.runner?.cancel();
    this.runner = null;
  }

  // ── Used by the turn runner ────────────────────────────────────────────────

  itemBase(turnId: TurnId | null) {
    this.position += 1;
    return {
      id: ItemId.parse(this.host.nextId("item")),
      threadId: this.thread.id,
      turnId,
      position: this.position,
      createdAt: this.host.now(),
    };
  }

  addItem(item: TimelineItem): void {
    this.items.push(item);
    this.emit({ type: "item.added", item });
  }

  appendText(itemId: ItemId, delta: string): void {
    this.replaceItem(itemId, (item) =>
      item.kind === "assistant_message" || item.kind === "reasoning"
        ? { ...item, text: item.text + delta }
        : item,
    );
    this.emit({ type: "item.text_delta", itemId, delta });
  }

  finishText(itemId: ItemId, text: string): void {
    this.replaceItem(itemId, (item) =>
      item.kind === "assistant_message" || item.kind === "reasoning"
        ? { ...item, text, streaming: false }
        : item,
    );
    this.emit({ type: "item.text_done", itemId, text });
  }

  appendOutput(itemId: ItemId, delta: string): void {
    this.replaceItem(itemId, (item) =>
      item.kind === "tool_call" && item.detail.type === "command"
        ? { ...item, detail: { ...item.detail, output: item.detail.output + delta } }
        : item,
    );
    this.emit({ type: "item.output_delta", itemId, delta });
  }

  updateTool(itemId: ItemId, patch: ToolCallPatch): void {
    this.replaceItem(itemId, (item) =>
      item.kind === "tool_call"
        ? {
            ...item,
            status: patch.status ?? item.status,
            detail: patch.detail ?? item.detail,
            error: patch.error === undefined ? item.error : patch.error,
            completedAt: patch.completedAt === undefined ? item.completedAt : patch.completedAt,
          }
        : item,
    );
    this.emit({ type: "item.tool_updated", itemId, patch });
  }

  openRequest(request: PendingRequest, resolve: (response: RequestResponse) => void): void {
    this.requests.set(request.id, { request, resolve });
    this.emit({ type: "request.opened", request });
    if (this.thread.status !== "awaiting_input") this.patch({ status: "awaiting_input" });
  }

  nextRequestId(): RequestId {
    return RequestId.parse(this.host.nextId("request"));
  }

  finishTurn(outcome: TurnOutcome): void {
    const turn = this.activeTurn;
    if (!turn) return;
    this.activeTurn = null;
    this.runner?.cancel();
    this.runner = null;

    this.settleOpenItems(turn.id, outcome.status === "completed");
    for (const requestId of [...this.requests.keys()]) this.closeRequest(requestId, "cancelled");
    if (outcome.status === "interrupted") {
      this.addNotice(turn.id, "info", "interrupted", "Interrupted.");
    } else if (outcome.status === "failed") {
      this.addNotice(turn.id, "error", outcome.code, outcome.error);
    }

    const finished: Turn = {
      ...turn,
      status: outcome.status,
      completedAt: this.host.now(),
      usage: this.usageFor(turn.id),
      error: outcome.status === "failed" ? outcome.error : null,
    };
    this.turns = this.turns.map((existing) => (existing.id === turn.id ? finished : existing));
    this.emit({ type: "turn.finished", turn: finished });
    this.patch(
      {
        status: outcome.status === "failed" ? "error" : "idle",
        ...(this.host.isOnScreen(this.thread.id) ? {} : { unread: true }),
      },
      true,
    );
    if (this.queue.length > 0) this.startNextTurn(false);
  }

  // ── Internals ──────────────────────────────────────────────────────────────

  private startNextTurn(instant: boolean): void {
    const next = this.queue.shift();
    if (!next) return;
    const turn: Turn = {
      id: TurnId.parse(this.host.nextId("turn")),
      threadId: this.thread.id,
      status: "running",
      startedAt: this.host.now(),
      completedAt: null,
      usage: null,
      error: null,
    };
    const isFirstTurn = this.turns.length === 0;
    this.turns = [...this.turns, turn];
    this.activeTurn = turn;
    const title =
      isFirstTurn && this.thread.title === DEFAULT_TITLE ? titleFrom(next.message.text) : null;
    this.patch({ status: "running", ...(title === null ? {} : { title }) }, true);
    this.emit({ type: "turn.started", turn });
    this.addItem({
      ...this.itemBase(turn.id),
      kind: "user_message",
      text: next.message.text,
      attachments: next.message.attachments,
    });

    this.runner = new TurnRunner(this, this.host, turn.id, instant);
    this.runner.run(next.script, () => this.finishTurn({ status: "completed" }));
  }

  private closeRequest(requestId: string, outcome: "answered" | "cancelled"): void {
    if (!this.requests.delete(requestId)) return;
    this.emit({ type: "request.closed", requestId: RequestId.parse(requestId), outcome });
    if (this.requests.size === 0 && this.activeTurn && this.thread.status === "awaiting_input") {
      this.patch({ status: "running" });
    }
  }

  private settleOpenItems(turnId: TurnId, completed: boolean): void {
    for (const item of [...this.items]) {
      if (item.turnId !== turnId) continue;
      if (item.kind === "tool_call" && item.status === "running") {
        this.updateTool(
          item.id,
          completed ? { status: "completed" } : { status: "failed", error: "Interrupted" },
        );
      } else if (
        (item.kind === "assistant_message" || item.kind === "reasoning") &&
        item.streaming
      ) {
        this.finishText(item.id, item.text);
      }
    }
  }

  private addNotice(
    turnId: TurnId,
    level: NoticeItem["level"],
    code: NoticeItem["code"],
    text: string,
  ): void {
    this.addItem({ ...this.itemBase(turnId), kind: "notice", level, code, text });
  }

  /** Plausible numbers derived from the turn's size, so footers differ between turns. */
  private usageFor(turnId: TurnId): TokenUsage {
    let characters = 0;
    let steps = 0;
    for (const item of this.items) {
      if (item.turnId !== turnId) continue;
      steps += 1;
      if (item.kind !== "tool_call" && item.kind !== "notice") characters += item.text.length;
    }
    const inputTokens = 2400 + steps * 870;
    return {
      inputTokens,
      outputTokens: 180 + Math.round(characters / 3.2),
      cacheReadTokens: inputTokens * 6,
      cacheWriteTokens: Math.round(inputTokens / 2),
      contextTokens: 21_000 + steps * 1900,
      contextWindow: 200_000,
    };
  }

  private replaceItem(itemId: string, update: (item: TimelineItem) => TimelineItem): void {
    this.items = this.items.map((item) => (item.id === itemId ? update(item) : item));
  }

  private emit(body: ThreadEventBody): void {
    this.seq += 1;
    this.host.emit({ ...body, threadId: this.thread.id, seq: this.seq });
  }
}

function titleFrom(text: string): string | null {
  const firstLine = text.split(/\r?\n/).find((line) => line.trim() !== "");
  if (firstLine === undefined) return null;
  const collapsed = firstLine.trim().replace(/\s+/g, " ");
  return collapsed.length <= 60 ? collapsed : `${collapsed.slice(0, 59).trimEnd()}…`;
}
