/**
 * One conversation with Claude Code: the lifecycle around a long-lived SDK `query()`.
 *
 * The CLI process starts lazily on the first turn and then stays up; every turn is one user
 * message pushed into the query's input stream and ends with the CLI's `result` message.
 * The process is replaced (resuming the same conversation) only when it has to be: a
 * setting that cannot change live, an interrupt the CLI did not confirm, or a crash.
 */
import type { PermissionMode, RequestResponse, TokenUsage } from "@omegacode/contracts";
import type { Logger } from "../../logger.ts";
import type {
  ProviderEvent,
  ProviderSession,
  SessionConfig,
  SessionOptions,
  TurnInput,
  TurnOutcome,
} from "../port.ts";
import { createInputQueue } from "./input-queue.ts";
import { applyLiveConfig, canSwitchModeLive, type LiveQuery } from "./live-query.ts";
import { createMessageMapper, type MessageMapper } from "./message-mapper.ts";
import type { ResultMessage } from "./message-schemas.ts";
import { buildQueryOptions } from "./options.ts";
import { createPermissionBroker, type PermissionBroker } from "./permissions.ts";
import type { ProcessTracker } from "./process.ts";
import { classifyResult } from "./result-classifier.ts";
import type { ClaudeQueryFn, SDKUserMessage } from "./sdk.ts";
import {
  type ActiveTurn,
  CONVERSATION_NOT_FOUND,
  createTurn,
  describeFailure,
  exitMessage,
} from "./session-support.ts";
import { type AttachmentFiles, buildUserMessage } from "./user-message.ts";

export interface SessionDeps {
  log: Logger;
  query: ClaudeQueryFn;
  resolveBinary(binaryPath: string | null, env: Record<string, string>): Promise<string | null>;
  randomUUID(): string;
  files: AttachmentFiles;
  createProcessTracker(): ProcessTracker;
  /** Resolves once messages already read from the CLI have been handled. */
  settle(): Promise<void>;
}

/** How long the CLI gets to confirm an interrupt with a `result` before it is replaced. */
export const INTERRUPT_TIMEOUT_MS = 10_000;
/** How long a closed CLI gets to exit by itself before its process group is killed. */
const EXIT_GRACE_MS = 5_000;
const CLOSED_ERROR = "This Claude session is closed.";

export function openClaudeSession(options: SessionOptions, deps: SessionDeps): ProviderSession {
  return new ClaudeSession(options, deps);
}

class ClaudeSession implements ProviderSession {
  private config: SessionConfig;
  /** Conversation to resume on the next start; null starts a new one. */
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
      this.turn = createTurn(built.message);
      live.input.push(built.message);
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
      const timer = setTimeout(() => this.forceInterrupt(turn), INTERRUPT_TIMEOUT_MS);
      turn.cancelInterruptTimer = () => clearTimeout(timer);
      const refused = (error: unknown) =>
        this.deps.log.debug("claude: interrupt request failed", { error: describeFailure(error) });
      try {
        // Written before the withdrawals below, so the CLI sees the interrupt first.
        live.handle.interrupt().catch(refused);
      } catch (error) {
        refused(error);
      }
      this.broker.withdrawAll("The user interrupted the turn.");
    }
    await turn.finished;
  }

  async respond(requestKey: string, response: RequestResponse): Promise<void> {
    if (this.closed) throw new Error(CLOSED_ERROR);
    const effect = this.broker.respond(requestKey, response);
    if (effect.type !== "plan_approved") return;
    // The approval itself carried the new mode to the CLI when it could (see permissions.ts).
    // Record it, so later comparisons and restarts start from the mode the user chose.
    const switched = this.canSwitchModeLive(effect.mode);
    this.config = { ...this.config, permissionMode: effect.mode };
    if (this.live) this.live.applied.permissionMode = switched ? effect.mode : "ask";
    if (!switched) this.restartPending = true;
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
    this.broker.withdrawAll(CLOSED_ERROR);
    // From here on nothing is emitted.
    this.closed = true;
    const turn = this.turn;
    this.turn = null;
    turn?.cancelInterruptTimer?.();
    turn?.markFinished();
    if (this.live) this.retire(this.live);
    await this.previousGone;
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
    // A new conversation is resumable under the id we chose as soon as the CLI stores it.
    if (resume === null) this.announceCursor(sessionId);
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
    this.emitAll(mapped.events);
    if (mapped.result) this.onResult(live, mapped.result);
  }

  private onResult(live: LiveQuery, result: ResultMessage): void {
    const turn = this.turn;
    // A turn Claude Code ran by itself (after a background task, say) is not ours to finish.
    if (!turn) return;
    if (this.conversationMissing(live, (result.errors ?? []).join("\n"))) {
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

  private onQueryEnded(live: LiveQuery, failure: unknown): void {
    if (this.live === live) this.live = null;
    if (this.closed || live.retired) return;
    live.retired = true;
    this.previousGone = live.process.ensureGone(EXIT_GRACE_MS);
    const turn = this.turn;
    const stderr = live.process.stderrTail();
    const detail = failure === null ? "" : describeFailure(failure);
    this.deps.log.warn("claude: cli ended on its own", { duringTurn: turn !== null });
    if (!turn) {
      this.emit({ type: "session.closed", error: null });
      return;
    }
    if (this.conversationMissing(live, `${detail}\n${stderr}`)) {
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

  private conversationMissing(live: LiveQuery, text: string): boolean {
    return live.resumed && !this.freshFallbackUsed && text.includes(CONVERSATION_NOT_FOUND);
  }

  /** The stored conversation is gone: run the waiting turn in a new one, once. */
  private restartFresh(live: LiveQuery, turn: ActiveTurn): void {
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
    const before = this.previousGone;
    this.previousGone = before.then(() => live.process.ensureGone(EXIT_GRACE_MS));
  }

  private async applyConfig(): Promise<void> {
    const live = this.live;
    if (this.closed || !live) return;
    const refused = await applyLiveConfig(live, { ...this.config }, this.deps.log);
    if (refused) this.restartPending = true;
    // Never mid-turn: a running turn's CLI is replaced at the turn's end, by finishTurn.
    if (this.restartPending && !this.turn && !this.starting && this.live === live) {
      this.retire(live);
    }
  }
}
