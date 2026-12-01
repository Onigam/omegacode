/**
 * One conversation with Claude Code: the lifecycle around a long-lived SDK `query()`.
 *
 * The CLI process starts lazily on the first turn and then stays up. A turn is usually one
 * user message pushed into the query's input stream, ended by the CLI's `result` message —
 * but the CLI also runs turns nobody here started (a background task settles, say), on the
 * same stream. So a `result` is matched to a turn rather than taken to end "the" turn, and
 * work that begins while no turn is open is announced as a turn of its own.
 *
 * The process is replaced (resuming the same conversation) only when it has to be: a
 * setting that cannot change live, an interrupt the CLI did not confirm, or a crash.
 */
import type { UUID } from "node:crypto";
import type { PermissionMode, TokenUsage } from "@omegacode/contracts";
import type { Timers } from "../../deps.ts";
import type { Logger } from "../../logger.ts";
import type {
  ProviderEvent,
  ProviderResponse,
  ProviderSession,
  SessionConfig,
  SessionOptions,
  TurnInput,
  TurnOutcome,
} from "../port.ts";
import { createInputQueue } from "./input-queue.ts";
import { applyLiveConfig, canSwitchModeLive, type LiveQuery } from "./live-query.ts";
import { createMessageMapper, type MapperOutput, type MessageMapper } from "./message-mapper.ts";
import type { ResultMessage } from "./message-schemas.ts";
import { buildQueryOptions } from "./options.ts";
import { createPermissionBroker, type PermissionBroker } from "./permissions.ts";
import { KILL_CONFIRM_MS, type ProcessTracker } from "./process.ts";
import { classifyResult } from "./result-classifier.ts";
import type { ClaudeQueryFn, SDKUserMessage } from "./sdk.ts";
import {
  type ActiveTurn,
  CONVERSATION_NOT_FOUND,
  createTurn,
  describeFailure,
  exitMessage,
  isAutonomousOrigin,
} from "./session-support.ts";
import { type AttachmentFiles, buildUserMessage } from "./user-message.ts";

export interface SessionDeps {
  log: Logger;
  timers: Timers;
  query: ClaudeQueryFn;
  resolveBinary(binaryPath: string | null, env: Record<string, string>): Promise<string | null>;
  randomUUID(): UUID;
  files: AttachmentFiles;
  createProcessTracker(): ProcessTracker;
  /** Resolves once messages already read from the CLI have been handled. */
  settle(): Promise<void>;
}

/** How long the CLI gets to confirm an interrupt with a `result` before it is replaced. */
export const INTERRUPT_TIMEOUT_MS = 10_000;
/**
 * How long a closed CLI gets to exit by itself before its process group is killed. Short on
 * purpose: the SDK only signals the CLI two seconds after closing it, and by then the app
 * may be gone and whatever the CLI started (MCP servers, shells) left behind.
 */
export const EXIT_GRACE_MS = 1_500;
/**
 * The longest `close()` can take. The budgets nest, each well inside the next: this, the
 * engine's wait for all sessions when it is disposed, the shell's wait for the engine on quit.
 */
export const CLOSE_BUDGET_MS = EXIT_GRACE_MS + KILL_CONFIRM_MS;
const CLOSED_ERROR = "This Claude session is closed.";

export function openClaudeSession(options: SessionOptions, deps: SessionDeps): ProviderSession {
  return new ClaudeSession(options, deps);
}

class ClaudeSession implements ProviderSession {
  private config: SessionConfig;
  /**
   * Conversation to resume on the next start; null starts a new one. Only ever an id the
   * engine stored or the CLI's `init` confirmed, never one merely proposed to the CLI.
   */
  private resumeId: string | null;
  private announcedCursor: string | null = null;
  private live: LiveQuery | null = null;
  private turn: ActiveTurn | null = null;
  private starting = false;
  private closed = false;
  private closing: Promise<void> | null = null;
  /** A setting could not be changed live: replace the CLI at the next turn boundary. */
  private restartPending = false;
  private freshFallbackUsed = false;
  private previousGone: Promise<void> = Promise.resolve();
  private configQueue: Promise<void> = Promise.resolve();
  private readonly mapper: MessageMapper;
  private readonly broker: PermissionBroker;

  private readonly options: SessionOptions;
  private readonly deps: SessionDeps;

  constructor(options: SessionOptions, deps: SessionDeps) {
    this.options = options;
    this.deps = deps;
    this.config = {
      model: options.model,
      effort: options.effort,
      permissionMode: options.permissionMode,
    };
    this.resumeId = options.resumeCursor;
    this.mapper = createMessageMapper(deps.log);
    this.broker = createPermissionBroker({
      emit: (event) => this.emit(event),
      // Any turn will do: one Claude Code started is announced to the engine like the user's.
      canAsk: () => !this.closed && this.turn !== null,
      settle: deps.settle,
      announceTool: (id, name, input) => this.emitAll(this.mapper.announceTool(id, name, input)),
      onDenied: (id, reason) => this.mapper.markDenied(id, reason),
      canSwitchModeLive: (mode) => this.canSwitchModeLive(mode),
    });
  }

  async startTurn(input: TurnInput): Promise<void> {
    if (this.closed) throw new Error(CLOSED_ERROR);
    if (this.turn || this.starting) throw new Error("A turn is already running in this session.");
    this.starting = true;
    try {
      const built = await buildUserMessage(input, this.deps.files);
      if (this.restartPending && this.live) this.retire(this.live);
      const live = this.live ?? (await this.startQuery());
      for (const text of built.skipped) {
        this.emit({ type: "notice", level: "warning", code: "generic", text });
      }
      // The uuid is the name the CLI answers to this message by (see `trackTurn`).
      const message: SDKUserMessage = { ...built.message, uuid: this.deps.randomUUID() };
      this.turn = createTurn(message);
      live.input.push(message);
    } finally {
      this.starting = false;
    }
  }

  async interrupt(): Promise<void> {
    const turn = this.turn;
    if (this.closed || !turn) return;
    if (!turn.interruptRequested) {
      turn.interruptRequested = true;
      const live = this.live;
      if (!live) {
        this.forceInterrupt(turn);
        return;
      }
      turn.cancelInterruptTimer = this.deps.timers.setTimeout(
        () => this.forceInterrupt(turn),
        INTERRUPT_TIMEOUT_MS,
      );
      // Written before the withdrawals below, so the CLI sees the interrupt first.
      this.requestInterrupt(live);
      this.broker.withdrawAll("The user interrupted the turn.");
    }
    await turn.finished;
  }

  async respond(requestKey: string, response: ProviderResponse): Promise<void> {
    if (this.closed) throw new Error(CLOSED_ERROR);
    const effect = this.broker.respond(requestKey, response);
    switch (effect.type) {
      case "none":
        return;
      case "plan_approved": {
        // The approval itself carried the new mode to the CLI when it could (see
        // permissions.ts). Record it, so later comparisons and restarts start from the mode
        // the user chose.
        const switched = this.canSwitchModeLive(effect.mode);
        this.config = { ...this.config, permissionMode: effect.mode };
        if (this.live) this.live.applied.permissionMode = switched ? effect.mode : "ask";
        if (!switched) this.restartPending = true;
        return;
      }
      case "mode_switched":
        // The answer put the CLI in another mode. Record it like any other switch, and say
        // so: the engine did not ask for this one, and its thread must show the mode the
        // CLI is really in — or choosing the old mode again would change nothing.
        this.config = { ...this.config, permissionMode: effect.mode };
        if (this.live) this.live.applied.permissionMode = effect.mode;
        this.emit({ type: "session.mode", permissionMode: effect.mode });
        return;
    }
  }

  configure(config: SessionConfig): Promise<void> {
    if (this.closed) return Promise.resolve();
    this.config = { ...config };
    const applied = this.configQueue.then(() => this.applyConfig());
    // One failed change must not poison the changes queued behind it.
    this.configQueue = applied.catch(() => {});
    return applied;
  }

  close(): Promise<void> {
    this.closing ??= this.shutDown();
    return this.closing;
  }

  private async shutDown(): Promise<void> {
    const turn = this.turn;
    // Stop the work before closing the door. Closing alone lets the CLI carry on with what
    // it is doing until the SDK signals it, seconds later. Written before the withdrawals,
    // so that the CLI sees the interrupt first.
    if (turn && !turn.interruptRequested && this.live) this.requestInterrupt(this.live);
    this.broker.withdrawAll(CLOSED_ERROR);
    // From here on nothing is emitted.
    this.closed = true;
    this.turn = null;
    turn?.cancelInterruptTimer?.();
    turn?.markFinished();
    if (this.live) this.retire(this.live);
    await this.previousGone;
  }

  private requestInterrupt(live: LiveQuery): void {
    const refused = (error: unknown) =>
      this.deps.log.debug("claude: interrupt request failed", { error: describeFailure(error) });
    try {
      live.handle.interrupt().catch(refused);
    } catch (error) {
      refused(error);
    }
  }

  private emit(event: ProviderEvent): void {
    if (this.closed) return;
    this.options.emit(event);
  }

  private emitAll(events: readonly ProviderEvent[]): void {
    for (const event of events) this.emit(event);
  }

  private announceCursor(cursor: string): void {
    if (cursor === this.announcedCursor) return;
    this.announcedCursor = cursor;
    this.emit({ type: "session.cursor", cursor });
  }

  private canSwitchModeLive(mode: PermissionMode): boolean {
    return this.live !== null && canSwitchModeLive(this.live, mode);
  }

  private async startQuery(): Promise<LiveQuery> {
    // Two CLIs must not work on one conversation file at the same time.
    await this.previousGone;
    const binary = await this.deps.resolveBinary(this.options.binaryPath, this.options.env);
    if (this.closed) throw new Error(CLOSED_ERROR);
    if (binary === null) {
      throw new Error("Claude Code was not found. Install it, or set its path in Settings.");
    }
    const resume = this.resumeId;
    const sessionId = resume ?? this.deps.randomUUID();
    const config = { ...this.config };
    const tracker = this.deps.createProcessTracker();
    const input = createInputQueue<SDKUserMessage>();
    const handle = this.deps.query({
      prompt: input,
      options: buildQueryOptions({
        cwd: this.options.cwd,
        binary,
        env: this.options.env,
        config,
        conversation: resume === null ? { sessionId } : { resume },
        canUseTool: this.broker.canUseTool,
        spawn: (spawnOptions) => {
          const child = tracker.spawn(spawnOptions);
          this.deps.log.debug("claude: cli started", { pid: tracker.pid });
          return child;
        },
      }),
    });
    const live: LiveQuery = {
      handle,
      input,
      process: tracker,
      applied: config,
      canBypass: config.permissionMode === "full_auto",
      resumed: resume !== null,
      retired: false,
    };
    this.live = live;
    this.restartPending = false;
    this.deps.log.info("claude: starting cli", {
      resumed: live.resumed,
      permissionMode: config.permissionMode,
    });
    // No cursor yet for a new conversation: the id is only a proposal until the CLI's
    // `init` confirms it. Announced now, a CLI that died while starting would leave the
    // engine resuming a conversation that was never stored.
    void this.consume(live);
    return live;
  }

  private async consume(live: LiveQuery): Promise<void> {
    let failure: unknown = null;
    try {
      // Iterate the Query object itself. A generator obtained from it deadlocks interrupt:
      // its return() queues behind the pending read of the CLI's output.
      for await (const message of live.handle) {
        if (this.closed || live.retired) continue;
        try {
          this.handleMessage(live, message);
        } catch (error) {
          // A bug in mapping one message must not take the whole session down.
          this.deps.log.error("claude: message handling failed", {
            error: error instanceof Error ? error.name : typeof error,
          });
        }
      }
    } catch (error) {
      failure = error;
    }
    this.onQueryEnded(live, failure);
  }

  private handleMessage(live: LiveQuery, message: unknown): void {
    const mapped = this.mapper.map(message);
    if (mapped.sessionId !== null) {
      this.resumeId = mapped.sessionId;
      this.announceCursor(mapped.sessionId);
    }
    this.trackTurn(mapped);
    this.emitAll(mapped.events);
    if (mapped.result) this.onResult(live, mapped.result);
  }

  /** Keeps `this.turn` in step with what the CLI is doing, before the message's events go out. */
  private trackTurn(mapped: MapperOutput): void {
    const turn = this.turn;
    const uuid = turn?.message?.uuid;
    if (turn && uuid !== undefined && mapped.answering.includes(uuid)) turn.acknowledged = true;
    // The model is at work and nobody here started a turn: Claude Code did, by itself. It
    // becomes a turn like any other, so that it shows, can be stopped and can ask the user.
    // (While a user's message is on its way in, the work is taken to be for that message.)
    if (mapped.working && !turn && !this.starting) {
      this.turn = createTurn(null);
      this.emit({ type: "turn.started" });
    }
  }

  private onResult(live: LiveQuery, result: ResultMessage): void {
    const turn = this.turn;
    if (!turn || this.endsAnotherTurn(turn, result)) {
      // Nobody is waiting on this turn; what it left open is closed all the same.
      this.emitAll(this.mapper.endTurn());
      return;
    }
    if (this.conversationMissing(live, turn, (result.errors ?? []).join("\n"))) {
      this.restartFresh(live, turn);
      return;
    }
    const hint = this.mapper.takeFailureHint();
    const outcome = classifyResult(result, { hint, interruptRequested: turn.interruptRequested });
    if (outcome.status === "completed" && hint?.text) {
      // The CLI reported an API error and then called the turn a success: keep the error visible.
      this.emit({ type: "notice", level: "error", code: hint.cause, text: hint.text });
    }
    this.finishTurn(outcome, this.mapper.turnUsage(result));
  }

  /**
   * True when the result closes a turn Claude Code ran by itself while the user's message
   * was still waiting in its queue. That turn began in the moment before the message
   * arrived, so its result comes first; taking it for the user's would end the user's turn
   * one result early, and every turn after it.
   *
   * Two things say so together: the result's origin is not a person, and the CLI has not
   * named the user's message on any reply (it does when it takes a message into a running
   * turn, and then the result does answer it). After an interrupt the next result ends the
   * turn whatever it is: the user asked for a stop, not for the right result.
   */
  private endsAnotherTurn(turn: ActiveTurn, result: ResultMessage): boolean {
    return (
      turn.message !== null &&
      !turn.acknowledged &&
      !turn.interruptRequested &&
      isAutonomousOrigin(result.origin?.kind)
    );
  }

  private onQueryEnded(live: LiveQuery, failure: unknown): void {
    if (this.live === live) this.live = null;
    if (this.closed || live.retired) return;
    live.retired = true;
    this.leave(live.process);
    const turn = this.turn;
    const stderr = live.process.stderrTail();
    const detail = failure === null ? "" : describeFailure(failure);
    this.deps.log.warn("claude: cli ended on its own", { duringTurn: turn !== null });
    if (!turn) {
      this.emit({ type: "session.closed", error: null });
      return;
    }
    if (this.conversationMissing(live, turn, `${detail}\n${stderr}`)) {
      this.restartFresh(live, turn);
      return;
    }
    if (turn.interruptRequested) {
      this.finishTurn({ status: "interrupted" }, null);
      this.emit({ type: "session.closed", error: null });
      return;
    }
    const error = exitMessage(detail, stderr);
    this.finishTurn({ status: "failed", cause: "provider_error", error }, null);
    this.emit({ type: "session.closed", error });
  }

  private conversationMissing(
    live: LiveQuery,
    turn: ActiveTurn,
    text: string,
  ): turn is ActiveTurn & { message: SDKUserMessage } {
    return (
      turn.message !== null &&
      live.resumed &&
      !this.freshFallbackUsed &&
      text.includes(CONVERSATION_NOT_FOUND)
    );
  }

  /** The stored conversation is gone: run the waiting turn in a new one, once. */
  private restartFresh(live: LiveQuery, turn: ActiveTurn & { message: SDKUserMessage }): void {
    this.freshFallbackUsed = true;
    this.resumeId = null;
    this.retire(live);
    this.emit({
      type: "notice",
      level: "warning",
      code: "generic",
      text: "The earlier conversation could not be restored. Claude is continuing without its previous context.",
    });
    this.startQuery().then(
      (fresh) => {
        if (this.turn === turn) fresh.input.push(turn.message);
      },
      (error: unknown) => {
        if (this.turn !== turn) return;
        const reason = exitMessage(describeFailure(error), "");
        this.finishTurn({ status: "failed", cause: "provider_error", error: reason }, null);
      },
    );
  }

  private finishTurn(outcome: TurnOutcome, usage: TokenUsage | null): void {
    const turn = this.turn;
    if (!turn) return;
    this.turn = null;
    turn.cancelInterruptTimer?.();
    this.broker.withdrawAll("The turn ended before this was answered.");
    this.emitAll(this.mapper.endTurn());
    this.emit({ type: "turn.finished", outcome, usage });
    turn.markFinished();
    if (this.restartPending && this.live) this.retire(this.live);
  }

  private forceInterrupt(turn: ActiveTurn): void {
    if (this.turn !== turn) return;
    this.deps.log.warn("claude: interrupt not confirmed in time; replacing the cli");
    if (this.live) this.retire(this.live);
    this.finishTurn({ status: "interrupted" }, null);
  }

  /** Closes a CLI on purpose. The next turn starts a new one, resuming the conversation. */
  private retire(live: LiveQuery): void {
    live.retired = true;
    if (this.live === live) this.live = null;
    live.input.end();
    try {
      live.handle.close();
    } catch {
      // Already gone.
    }
    this.leave(live.process);
  }

  /**
   * Sees a CLI out, killing its process group if it lingers. Side by side with any CLI
   * still on its way out, not after it: closing must fit `CLOSE_BUDGET_MS` however many
   * are leaving.
   */
  private leave(process: ProcessTracker): void {
    const gone = process.ensureGone(EXIT_GRACE_MS);
    this.previousGone = Promise.all([this.previousGone, gone]).then(() => {});
  }

  private async applyConfig(): Promise<void> {
    const live = this.live;
    if (this.closed || !live) return;
    const refused = await applyLiveConfig(live, { ...this.config }, this.deps);
    if (refused) this.restartPending = true;
    // Never mid-turn: a running turn's CLI is replaced at the turn's end, by finishTurn.
    if (this.restartPending && !this.turn && !this.starting && this.live === live) {
      this.retire(live);
    }
  }
}
