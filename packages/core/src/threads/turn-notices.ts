import type { NoticeItem } from "@omegacode/contracts";
import { assertNever } from "../assert-never.ts";
import type { TurnOutcome } from "../providers/port.ts";
import type { NoticeSpec } from "./timeline.ts";

type FailureCause = Extract<TurnOutcome, { status: "failed" }>["cause"];

/** The notice code the UI uses to offer the right action (sign in, wait, …). */
function noticeCode(cause: FailureCause): NoticeItem["code"] {
  switch (cause) {
    case "auth_required":
      return "auth_required";
    case "rate_limited":
      return "rate_limited";
    // The contract has no code for a full context window; the message carries the detail.
    case "context_full":
    case "provider_error":
      return "provider_error";
    default:
      return assertNever(cause);
  }
}

function discarded(count: number): string {
  return count === 1
    ? "1 queued message was discarded."
    : `${count} queued messages were discarded.`;
}

/**
 * The notices that close a turn in the timeline. A completed turn needs none; a failed one
 * says why; an interrupted one says so. `droppedMessages` is how many queued messages an
 * interrupt threw away, which the user must be told because their text is gone.
 */
export function turnEndNotices(outcome: TurnOutcome, droppedMessages: number): NoticeSpec[] {
  const dropped: NoticeSpec[] =
    droppedMessages > 0
      ? [{ level: "info", code: "interrupted", text: discarded(droppedMessages) }]
      : [];
  switch (outcome.status) {
    case "completed":
      return dropped;
    case "interrupted":
      return [
        {
          level: "info",
          code: "interrupted",
          text: droppedMessages > 0 ? `Interrupted. ${discarded(droppedMessages)}` : "Interrupted.",
        },
      ];
    case "failed":
      return [{ level: "error", code: noticeCode(outcome.cause), text: outcome.error }, ...dropped];
    default:
      return assertNever(outcome);
  }
}
