/** Small pieces of the session lifecycle that carry no session state of their own. */
import type { CancelTimer, Timers } from "../../deps.ts";
import type { SDKUserMessage } from "./sdk.ts";

/** Claude Code's answer to a `--resume` whose stored conversation no longer exists. */
export const CONVERSATION_NOT_FOUND = "No conversation found with session ID";

const MAX_EXIT_DETAIL_CHARS = 400;

export interface ActiveTurn {
  /**
   * The user's message, stamped with the uuid the CLI names it by. Kept so the turn can be
   * replayed into a fresh conversation if resuming fails. Null for a turn Claude Code
   * started by itself.
   */
  readonly message: SDKUserMessage | null;
  /** The CLI has named this turn's message as the one it is answering. */
  acknowledged: boolean;
  interruptRequested: boolean;
  cancelInterruptTimer: CancelTimer | null;
  /** Settles when the turn's `turn.finished` was emitted, or the session closed. */
  readonly finished: Promise<void>;
  markFinished(): void;
}

export function createTurn(message: SDKUserMessage | null): ActiveTurn {
  let markFinished = () => {};
  const finished = new Promise<void>((resolve) => {
    markFinished = resolve;
  });
  return {
    message,
    acknowledged: false,
    interruptRequested: false,
    cancelInterruptTimer: null,
    finished,
    markFinished: () => markFinished(),
  };
}

/**
 * `origin.kind` values of a result that say the turn was not started by a person typing:
 * a background task reporting back, another session, a channel. Anything else — no origin
 * (older CLIs, and our own messages), `human`, a kind this build does not know — counts as
 * the user's, because wrongly holding a user's turn open is the worse mistake.
 */
const AUTONOMOUS_ORIGINS: ReadonlySet<string> = new Set([
  "task-notification",
  "coordinator",
  "peer",
  "channel",
]);

export function isAutonomousOrigin(kind: string | undefined): boolean {
  return kind !== undefined && AUTONOMOUS_ORIGINS.has(kind);
}

/** Rejects when `promise` has not settled after `ms`. */
export function withTimeout<T>(promise: Promise<T>, ms: number, timers: Timers): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const cancel = timers.setTimeout(() => reject(new Error(`Timed out after ${ms} ms`)), ms);
    promise.then(
      (value) => {
        cancel();
        resolve(value);
      },
      (error: unknown) => {
        cancel();
        reject(error);
      },
    );
  });
}

/** An error's message, for text shown to the user. Never passed to the log. */
export function describeFailure(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * What to tell the user when the CLI died: its own last words (stderr) when it had any,
 * otherwise the SDK's description of the exit.
 */
export function exitMessage(detail: string, stderrTail: string): string {
  const lines = stderrTail
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
  const reason = (lines.slice(-3).join(" ") || detail.trim()).slice(0, MAX_EXIT_DETAIL_CHARS);
  return reason === ""
    ? "Claude Code stopped unexpectedly."
    : `Claude Code stopped unexpectedly: ${reason}`;
}
