/**
 * Everything that is live about one thread: its provider session, the turn state machine
 * (`idle → running ⇄ awaiting_input → idle`, or `error` after a failed turn), the queue of
 * user messages, the open requests and the event sequence.
 *
 * Provider events are handled synchronously, one at a time: each step persists and then
 * emits, with no `await` in between, so events leave in the order the database changed.
 */
import type {
  Attachment,
  RequestId,
  RequestResponse,
  ThreadId,
  ThreadSnapshot,
  TokenUsage,
  Turn,
} from "@omegacode/contracts";
import { buildAgentEnv } from "../agent-env.ts";
import type { CancelTimer, Clock, Timers } from "../deps.ts";
import { EngineError } from "../errors.ts";
import { type EventBus, errorMessage } from "../event-bus.ts";
import type { IdFactory } from "../ids.ts";
import type { Logger } from "../logger.ts";
import type { ProviderEvent, ProviderSession, TurnOutcome } from "../providers/port.ts";
import type { ProviderRegistry } from "../providers/registry.ts";
import type { Store } from "../store/store.ts";
import { applyProviderEvent, type ProviderEventTargets } from "./provider-events.ts";
import { RequestDesk } from "./request-desk.ts";
import { createThreadEmitter, type ThreadEmitter } from "./thread-events.ts";
import type { ThreadWriter } from "./thread-writer.ts";
import { Timeline } from "./timeline.ts";
import { DEFAULT_THREAD_TITLE, titleFromMessage } from "./title.ts";
import { turnEndNotices } from "./turn-notices.ts";

export interface UserMessage {
  text: string;
  attachments: Attachment[];
}

export interface ThreadRuntimeDeps {
  threadId: ThreadId;
  store: Store;
  bus: EventBus;
  threads: ThreadWriter;
  providers: ProviderRegistry;
  clock: Clock;
  timers: Timers;
  ids: IdFactory;
  log: Logger;
  /** The host environment; each session gets the agent environment derived from it. */
  env: Record<string, string>;
  /** Whether the UI is currently showing this thread (decides `unread`). */
  isOnScreen: () => boolean;
}

/**
 * How long an interrupted turn may take to report that it stopped. Adapters have their own,
 * shorter, way of forcing a stuck turn to end; this is the backstop for when that fails too.
 * After it the engine ends the turn itself and discards the session: a thread stuck on
 * "running" with no way out is worse than a session that has to be resumed.
 */
export const INTERRUPT_GRACE_MS = 15_000;

export class ThreadRuntime {
  private readonly deps: ThreadRuntimeDeps;
  private readonly events: ThreadEmitter;
  private readonly timeline: Timeline;
  private readonly requests: RequestDesk;
  private readonly targets: ProviderEventTargets;

  private session: ProviderSession | null = null;
  /** Identifies the current session to its `emit` callback; events of older sessions are dropped. */
  private sessionToken: object | null = null;
  private activeTurn: Turn | null = null;
  /** Settles when the adapter has taken (or refused) the active turn's message. */
  private handOff: Promise<void> = Promise.resolve();
  private lastUsage: TokenUsage | null = null;
  private queue: UserMessage[] = [];
  /** Queued messages thrown away by an interrupt, to be reported when the turn ends. */
  private droppedMessages = 0;
  private drainScheduled = false;
  private cancelInterruptWatchdog: CancelTimer | null = null;
  private disposed = false;

  constructor(deps: ThreadRuntimeDeps) {
    this.deps = deps;
    this.events = createThreadEmitter(deps.threadId, deps.bus);
    this.timeline = new Timeline({
      threadId: deps.threadId,
      store: deps.store,
      events: this.events,
      clock: deps.clock,
      timers: deps.timers,
      ids: deps.ids,
      log: deps.log,
    });
    this.requests = new RequestDesk({
      threadId: deps.threadId,
      events: this.events,
      threads: deps.threads,
      ids: deps.ids,
      clock: deps.clock,
      turnIsActive: () => this.activeTurn !== null,
    });
    this.targets = {
      timeline: this.timeline,
      requests: this.requests,
      log: deps.log,
      activeTurnId: () => this.activeTurn?.id ?? null,
      saveCursor: (cursor) => deps.store.threads.setResumeCursor(deps.threadId, cursor),
      recordUsage: (usage) => {
        this.lastUsage = usage;
      },
      finishTurn: (outcome, usage) => this.finishTurn(outcome, usage),
      sessionClosed: (error) => this.sessionClosed(error),
    };
  }

  // ── Queries ────────────────────────────────────────────────────────────────

  hasRequest(requestId: RequestId): boolean {
    return this.requests.has(requestId);
  }

  /** The thread as of the last emitted event. Buffered deltas are released first. */
  snapshot(): ThreadSnapshot {
    this.timeline.settle();
    const { store, threadId } = this.deps;
    return {
      thread: this.deps.threads.require(threadId),
      items: store.items.listByThread(threadId),
      turns: store.turns.listByThread(threadId),
      pendingRequests: this.requests.pending(),
      seq: this.events.seq,
    };
  }

  // ── Commands ───────────────────────────────────────────────────────────────

  /** Starts a turn with the message, or queues it behind the turn that is running. */
  send(message: UserMessage): void {
    this.queue.push(message);
    if (!this.activeTurn && !this.drainScheduled) this.startNextTurn();
  }

  /**
   * Stops the running turn; a no-op when idle. Queued messages are discarded (their text was
   * never shown in the timeline, and sending them after the user said "stop" would be wrong);
   * the notice that closes the turn says how many.
   */
  async interrupt(): Promise<void> {
    const turn = this.activeTurn;
    if (!turn) return;
    this.droppedMessages += this.queue.length;
    this.queue = [];
    this.cancelInterruptWatchdog ??= this.deps.timers.setTimeout(() => {
      this.cancelInterruptWatchdog = null;
      if (this.activeTurn?.id === turn.id) this.abandonTurn("interrupt was not acknowledged");
    }, INTERRUPT_GRACE_MS);
    // An adapter can only stop a turn it has: a stop that overtakes the message on its way
    // in would be lost, and the turn would run on after the user said stop.
    await this.handOff;
    const session = this.session;
    if (this.activeTurn?.id !== turn.id || !session) return;
    try {
      await session.interrupt();
    } catch (error) {
      this.deps.log.warn("interrupt failed", { error: errorMessage(error) });
      if (this.activeTurn?.id === turn.id) this.abandonTurn("interrupt failed");
    }
  }

  respond(requestId: RequestId, response: RequestResponse): Promise<void> {
    return this.requests.respond(this.session, requestId, response);
  }

  /** Applies the thread's stored model, effort and permission mode to the live session. */
  async applyConfig(): Promise<void> {
    const session = this.session;
    if (!session) return;
    const thread = this.deps.threads.require(this.deps.threadId);
    try {
      await session.configure({
        model: thread.model,
        effort: thread.effort,
        permissionMode: thread.permissionMode,
      });
    } catch (error) {
      this.deps.log.warn("session could not be reconfigured", { error: errorMessage(error) });
      // The stored configuration is what the next session starts with, so when nothing is
      // running the simplest correct state is no session at all.
      if (!this.activeTurn && this.session === session) await this.stop();
    }
  }

  /** Ends the running turn as interrupted and closes the session. The runtime stays usable. */
  async stop(): Promise<void> {
    this.queue = [];
    if (this.activeTurn) this.finishTurn({ status: "interrupted" }, null);
    else this.timeline.finalize("interrupted");
    const session = this.detachSession();
    if (session) await this.closeQuietly(session);
  }

  /** `stop`, for good: the thread is being removed or the engine is shutting down. */
  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    await this.stop();
    this.timeline.dispose();
  }

  // ── Turns ──────────────────────────────────────────────────────────────────

  private startNextTurn(): void {
    const message = this.queue.shift();
    if (!message || this.disposed) return;
    const { store, threadId, clock } = this.deps;
    const thread = this.deps.threads.require(threadId);
    const isFirstTurn = store.turns.countByThread(threadId) === 0;
    const turn: Turn = {
      id: this.deps.ids.turn(),
      threadId,
      status: "running",
      startedAt: clock.now(),
      completedAt: null,
      usage: null,
      error: null,
    };
    store.turns.insert(turn);
    this.activeTurn = turn;
    this.lastUsage = null;

    // A title the user already chose is kept.
    const title =
      isFirstTurn && thread.title === DEFAULT_THREAD_TITLE ? titleFromMessage(message.text) : null;
    this.deps.threads.patch(
      threadId,
      { status: "running", ...(title === null ? {} : { title }) },
      { touch: true },
    );
    this.events.emit({ type: "turn.started", turn });
    this.timeline.userMessage(turn.id, message.text, message.attachments);

    this.handOff = this.handToProvider(turn, message).catch((error: unknown) => {
      // Only reachable if failing the turn itself failed (the database is gone).
      this.deps.log.error("turn could not be failed", { error: errorMessage(error) });
    });
  }

  /** A turn the adapter cannot start is finished as failed. */
  private async handToProvider(turn: Turn, message: UserMessage): Promise<void> {
    try {
      await this.ensureSession().startTurn(message);
    } catch (error) {
      this.deps.log.warn("turn could not start", { error: errorMessage(error) });
      if (this.activeTurn?.id !== turn.id) return;
      this.finishTurn(
        { status: "failed", error: startFailureMessage(error), cause: "provider_error" },
        null,
      );
    }
  }

  /** The single exit of a turn, whatever ended it. */
  private finishTurn(outcome: TurnOutcome, usage: TokenUsage | null): void {
    const turn = this.activeTurn;
    if (!turn) return;
    this.activeTurn = null;
    this.cancelInterruptWatchdog?.();
    this.cancelInterruptWatchdog = null;

    this.timeline.finalize(outcome.status === "completed" ? "completed" : "interrupted");
    this.requests.cancelAll();
    // Notices are added before the turn is announced as finished, so that a finished turn
    // is always complete in the timeline.
    for (const notice of turnEndNotices(outcome, this.droppedMessages)) {
      this.timeline.notice(turn.id, notice);
    }
    this.droppedMessages = 0;

    const finished: Turn = {
      ...turn,
      status: outcome.status,
      completedAt: this.deps.clock.now(),
      usage: usage ?? this.lastUsage,
      error: outcome.status === "failed" ? outcome.error : null,
    };
    this.deps.store.turns.update(finished);
    this.events.emit({ type: "turn.finished", turn: finished });
    this.deps.threads.patch(
      this.deps.threadId,
      {
        status: outcome.status === "failed" ? "error" : "idle",
        ...(this.deps.isOnScreen() ? {} : { unread: true }),
      },
      { touch: true },
    );
    this.scheduleDrain();
  }

  /**
   * Starts the next queued message, after the current call stack unwinds. `finishTurn` usually
   * runs inside the adapter's `emit`; calling back into the adapter from there would start a
   * turn before it finished ending the last one, and before a `session.closed` that follows
   * a failed turn could be seen.
   */
  private scheduleDrain(): void {
    if (this.queue.length === 0 || this.drainScheduled) return;
    this.drainScheduled = true;
    queueMicrotask(() => {
      this.drainScheduled = false;
      if (this.activeTurn) return;
      try {
        this.startNextTurn();
      } catch (error) {
        this.deps.log.error("queued message could not start", { error: errorMessage(error) });
      }
    });
  }

  /** Ends a turn the provider will not end, and drops the session that went quiet. */
  private abandonTurn(reason: string): void {
    this.deps.log.warn("turn abandoned", { reason });
    this.finishTurn({ status: "interrupted" }, null);
    const session = this.detachSession();
    if (session) void this.closeQuietly(session);
  }

  // ── Session ────────────────────────────────────────────────────────────────

  private ensureSession(): ProviderSession {
    if (this.session) return this.session;
    const { store, threadId } = this.deps;
    const thread = this.deps.threads.require(threadId);
    const adapter = this.deps.providers.requireAdapter(thread.provider);
    const settings = store.settings.get();
    // The token exists before the session does: an adapter may emit while it is opening.
    const token = {};
    this.sessionToken = token;
    this.session = adapter.openSession({
      cwd: thread.cwd,
      binaryPath: settings.providers[thread.provider].binaryPath,
      env: buildAgentEnv(this.deps.env, { disableTelemetry: settings.disableAgentTelemetry }),
      resumeCursor: store.threads.getResumeCursor(threadId),
      model: thread.model,
      effort: thread.effort,
      permissionMode: thread.permissionMode,
      emit: (event) => {
        if (this.sessionToken === token) this.receive(event);
      },
    });
    return this.session;
  }

  private detachSession(): ProviderSession | null {
    const session = this.session;
    this.session = null;
    this.sessionToken = null;
    this.timeline.forgetKeys();
    return session;
  }

  private async closeQuietly(session: ProviderSession): Promise<void> {
    try {
      await session.close();
    } catch (error) {
      this.deps.log.warn("session did not close cleanly", { error: errorMessage(error) });
    }
  }

  // ── Provider events ────────────────────────────────────────────────────────

  private receive(event: ProviderEvent): void {
    try {
      applyProviderEvent(event, this.targets);
    } catch (error) {
      // An engine bug must not unwind into the adapter's read loop and kill the session.
      this.deps.log.error("provider event could not be handled", {
        type: event.type,
        error: errorMessage(error),
      });
    }
  }

  private sessionClosed(error: string | null): void {
    if (error !== null) this.deps.log.warn("provider session closed with an error");
    const session = this.detachSession();
    // The adapter reports a running turn as failed before this event; if it did not, the turn
    // is over all the same.
    if (this.activeTurn) {
      this.finishTurn(
        {
          status: "failed",
          error: error ?? "The agent stopped unexpectedly.",
          cause: "provider_error",
        },
        null,
      );
    } else {
      this.timeline.finalize("interrupted");
    }
    if (session) void this.closeQuietly(session);
  }
}

function startFailureMessage(error: unknown): string {
  // An `EngineError` is written for the user; anything else gets context.
  return error instanceof EngineError
    ? error.message
    : `The agent could not be started: ${errorMessage(error)}`;
}
