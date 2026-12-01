/**
 * Turns Claude Code's `result` message into a `TurnOutcome`. Pure.
 *
 * The result's `subtype` alone is not trustworthy (learned from T3 Code):
 * - `success` with `is_error` set, or with API status 429/529, is a failure;
 * - `success` with a `terminal_reason` starting with "aborted" is an interruption;
 * - an interrupt on some CLI versions surfaces as `error_during_execution`.
 */
import type { TurnOutcome } from "../port.ts";
import type { ResultMessage } from "./message-schemas.ts";

/** Why the turn's last API request failed, read from an assistant message's `error`. */
export interface FailureHint {
  cause: "auth_required" | "rate_limited" | "provider_error";
  /** The CLI's own wording, when it gave one. */
  text: string | null;
}

export interface ClassifyContext {
  hint: FailureHint | null;
  /** True when `interrupt()` was called for this turn. */
  interruptRequested: boolean;
}

export const CONTEXT_FULL_MESSAGE =
  "This conversation no longer fits in the model's context window. Start a new thread, or send /compact to summarise it and continue.";
const RATE_LIMITED_MESSAGE = "Claude is rate limited or overloaded right now. Try again shortly.";
const AUTH_REQUIRED_MESSAGE =
  "Claude Code is not signed in. Run `claude auth login` in a terminal, then try again.";
const GENERIC_ERROR_MESSAGE = "Claude Code reported an error.";

/**
 * `terminal_reason` values that mean the turn did not do what was asked. Maps, not objects:
 * the keys looked up come from the CLI, and an object would answer "constructor" with what
 * it inherits.
 */
const TERMINAL_FAILURES: ReadonlyMap<string, string> = new Map([
  ["api_error", "Claude gave up after repeated API errors."],
  ["malformed_tool_use_exhausted", "Claude gave up after repeated malformed tool calls."],
  ["budget_exhausted", "Claude stopped: the turn's token budget was used up."],
  ["structured_output_retry_exhausted", "Claude could not produce the requested output."],
  ["tool_deferred_unavailable", "Claude could not resume a tool call: the tool is gone."],
  ["turn_setup_failed", "Claude could not start the turn."],
  ["rapid_refill_breaker", "Claude stopped: the context refilled too quickly after compaction."],
  ["image_error", "Claude stopped: an image in the conversation could not be processed."],
  ["model_error", "Claude stopped: the model returned an error."],
]);

const SUBTYPE_FAILURES: ReadonlyMap<string, string> = new Map([
  ["error_max_turns", "Claude stopped after reaching the maximum number of steps for one turn."],
  ["error_max_budget_usd", "Claude stopped: the spending limit for this session was reached."],
  ["error_max_structured_output_retries", "Claude could not produce the requested output."],
]);

export function classifyResult(result: ResultMessage, context: ClassifyContext): TurnOutcome {
  const reason = result.terminal_reason ?? "";
  const cliText = cliMessage(result);
  const failed =
    result.subtype !== "success" ||
    result.is_error === true ||
    isOverloadStatus(result.api_error_status) ||
    TERMINAL_FAILURES.has(reason) ||
    isContextFull(reason, cliText, context.hint);

  if (reason.startsWith("aborted")) return { status: "interrupted" };
  if (failed && (context.interruptRequested || mentionsInterrupt(result))) {
    return { status: "interrupted" };
  }
  if (!failed) return { status: "completed" };

  if (isContextFull(reason, cliText, context.hint)) {
    return { status: "failed", cause: "context_full", error: CONTEXT_FULL_MESSAGE };
  }
  if (isOverloadStatus(result.api_error_status) || context.hint?.cause === "rate_limited") {
    return {
      status: "failed",
      cause: "rate_limited",
      error: cliText ?? context.hint?.text ?? RATE_LIMITED_MESSAGE,
    };
  }
  if (context.hint?.cause === "auth_required" || result.api_error_status === 401) {
    return {
      status: "failed",
      cause: "auth_required",
      error: cliText ?? context.hint?.text ?? AUTH_REQUIRED_MESSAGE,
    };
  }
  return {
    status: "failed",
    cause: "provider_error",
    error:
      cliText ??
      context.hint?.text ??
      TERMINAL_FAILURES.get(reason) ??
      SUBTYPE_FAILURES.get(result.subtype) ??
      GENERIC_ERROR_MESSAGE,
  };
}

/** The CLI's own description of what went wrong, or null when it gave none. */
function cliMessage(result: ResultMessage): string | null {
  // On `success` the text is the model's answer unless `is_error` marks it as an error.
  const candidate =
    result.subtype === "success"
      ? result.is_error === true
        ? result.result
        : undefined
      : result.errors?.join("\n");
  const trimmed = candidate?.trim() ?? "";
  return trimmed === "" ? null : trimmed;
}

function isOverloadStatus(status: number | null | undefined): boolean {
  return status === 429 || status === 529;
}

function isContextFull(reason: string, cliText: string | null, hint: FailureHint | null): boolean {
  if (reason === "prompt_too_long") return true;
  // `blocking_limit` is also how a usage limit ends a turn; rate-limit evidence wins.
  if (reason === "blocking_limit") return hint?.cause !== "rate_limited";
  return cliText !== null && /prompt is too long/i.test(cliText);
}

function mentionsInterrupt(result: ResultMessage): boolean {
  if (result.subtype === "success") return false;
  return (result.errors ?? []).some((error) => /interrupt|aborted/i.test(error));
}
