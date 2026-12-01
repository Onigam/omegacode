/** Small pieces of the session lifecycle that carry no session state of their own. */
import type { SDKUserMessage } from "./sdk.ts";

/** Claude Code's answer to a `--resume` whose stored conversation no longer exists. */
export const CONVERSATION_NOT_FOUND = "No conversation found with session ID";

const MAX_EXIT_DETAIL_CHARS = 400;

export interface ActiveTurn {
  /** Kept so the turn can be replayed into a fresh conversation if resuming fails. */
  readonly message: SDKUserMessage;
  interruptRequested: boolean;
  cancelInterruptTimer: (() => void) | null;
  /** Settles when the turn's `turn.finished` was emitted, or the session closed. */
  readonly finished: Promise<void>;
  markFinished(): void;
}

export function createTurn(message: SDKUserMessage): ActiveTurn {
  let markFinished = () => {};
  const finished = new Promise<void>((resolve) => {
    markFinished = resolve;
  });
  return {
    message,
    interruptRequested: false,
    cancelInterruptTimer: null,
    finished,
    markFinished: () => markFinished(),
  };
}

/** Rejects when `promise` has not settled after `ms`. */
export function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out after ${ms} ms`)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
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
