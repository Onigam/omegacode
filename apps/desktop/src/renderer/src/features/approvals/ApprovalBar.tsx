import type { PendingRequest, Thread } from "@omegacode/contracts";
import { useState } from "react";
import { Button } from "@/components/Button";
import { StatusGlyph } from "@/components/StatusGlyph";
import { cn } from "@/lib/cn";
import { shortPath } from "@/lib/format";
import { useShortcut } from "@/lib/use-shortcut";
import { respondToRequest } from "@/state/actions";
import { useEngineStore } from "@/state/engine-store";
import { requestSubject, requestTitle } from "@/state/selectors/steps";
import { useArmed } from "./arming";
import { FeedbackField } from "./FeedbackField";
import { QuestionForm } from "./QuestionForm";

/** The mode a thread continues in once its plan is approved. */
function modeAfterPlan(): "ask" | "accept_edits" | "full_auto" {
  const preferred = useEngineStore.getState().settings.defaultPermissionMode;
  return preferred === "plan" ? "ask" : preferred;
}

function firstLine(markdown: string): string {
  const line = markdown.split("\n").find((candidate) => candidate.trim() !== "") ?? "";
  return line.replace(/^#+\s*/, "");
}

function titleOf(request: PendingRequest): string {
  if (request.kind === "approval") return requestTitle(request.detail, request.toolName);
  return request.kind === "plan" ? "Plan ready" : "Question";
}

function scrollToCard(requestId: string): void {
  document
    .querySelector(`[data-request-card="${requestId}"]`)
    ?.scrollIntoView({ block: "center", behavior: "smooth" });
}

interface ApprovalBarProps {
  thread: Thread;
  /** Oldest first; the bar shows the first and counts the rest. */
  requests: readonly PendingRequest[];
}

/**
 * The docked half of an approval (docs/design.md §6): always in the same place above the
 * composer, never focused, answerable from anywhere in the window with ⌘-shortcuts.
 */
export function ApprovalBar({ thread, requests }: ApprovalBarProps) {
  const request = requests[0] ?? null;
  const [feedbackFor, setFeedbackFor] = useState<string | null>(null);
  const isArmed = useArmed(request?.id ?? null);
  const writingFeedback = request !== null && feedbackFor === request.id;

  const answer = (decision: "allow" | "always" | "deny", feedback: string | null = null) => {
    if (!request || !isArmed()) return;
    setFeedbackFor(null);
    if (request.kind === "approval") {
      const mapped =
        decision === "allow" ? "allow_once" : decision === "always" ? "allow_always" : "deny";
      void respondToRequest(request, { kind: "approval", decision: mapped, feedback });
    } else if (request.kind === "plan") {
      const approved = decision !== "deny";
      void respondToRequest(request, {
        kind: "plan",
        approved,
        continueIn: approved ? modeAfterPlan() : null,
        feedback,
      });
    }
  };

  const canAlways = request?.kind === "approval" && request.alwaysAllowScope !== null;
  const answerable = request !== null && request.kind !== "question";

  // ⌘↵ is swallowed whenever a request is showing, armed or not, so it can never fall
  // through and do something else. Questions submit through their own form.
  useShortcut(
    "approval.allowOnce",
    () => {
      if (request?.kind === "question") {
        if (isArmed())
          document.querySelector<HTMLFormElement>("[data-question-form] form")?.requestSubmit();
      } else answer("allow");
      return true;
    },
    request !== null,
  );
  useShortcut("approval.allowAlways", () => answer("always"), canAlways);
  useShortcut("approval.deny", () => answer("deny"), answerable);
  useShortcut(
    "approval.denyWithFeedback",
    () => {
      if (request && isArmed()) setFeedbackFor(request.id);
    },
    answerable,
  );
  useShortcut(
    "approval.show",
    () => (request ? scrollToCard(request.id) : undefined),
    request !== null,
  );

  if (!request) return null;
  const cwd =
    request.kind === "approval" && request.detail.type === "command" ? request.detail.cwd : null;
  const subject =
    request.kind === "approval"
      ? requestSubject(request.detail, thread.cwd)
      : request.kind === "plan"
        ? firstLine(request.plan)
        : "";
  const isCommand = request.kind === "approval" && request.detail.type === "command";

  return (
    <section
      aria-label="Approval required"
      className="mb-2 max-h-[50vh] animate-bar-in overflow-y-auto rounded-lg border border-warning-solid bg-warning-subtle px-3 py-2.5"
      onMouseDown={(event) => {
        // Clicking a button must not move focus out of the composer. Fields still focus.
        if (!(event.target instanceof HTMLInputElement)) event.preventDefault();
      }}
    >
      <div className="flex items-center gap-1.5 text-sm">
        <StatusGlyph glyph="approval" />
        <span className="shrink-0 whitespace-nowrap font-semibold text-fg">{titleOf(request)}</span>
        <span className="shrink-0 whitespace-nowrap text-fg-muted tabular">
          · {1} of {requests.length}
        </span>
        <span
          className="min-w-0 flex-1 truncate text-right text-fg-muted"
          title={cwd ?? thread.cwd}
        >
          in {shortPath(cwd ?? thread.cwd)}
        </span>
      </div>

      {subject !== "" ? (
        <p
          className={cn(
            "selectable mt-1.5 line-clamp-2 break-words pl-5.5 text-fg",
            isCommand || request.kind === "approval" ? "font-mono text-code" : "text-base",
          )}
        >
          {isCommand ? <span className="text-fg-muted">$ </span> : null}
          {subject}
        </p>
      ) : null}
      {request.kind === "approval" && request.reason ? (
        <p className="selectable mt-1 pl-5.5 text-sm text-fg-muted">{request.reason}</p>
      ) : null}

      <div className="mt-2.5" data-question-form={request.kind === "question" ? "" : undefined}>
        {request.kind === "question" ? (
          <QuestionForm
            key={request.id}
            request={request}
            onSubmit={(answers) => {
              if (isArmed()) void respondToRequest(request, { kind: "question", answers });
            }}
          />
        ) : writingFeedback ? (
          <FeedbackField
            onSubmit={(feedback) => answer("deny", feedback)}
            onCancel={() => setFeedbackFor(null)}
          />
        ) : (
          // Two groups, so that when the bar is narrow the allow buttons wrap together and
          // stay on the right, where the primary action always is.
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <div className="flex gap-1.5">
              <Button shortcut="approval.deny" onClick={() => answer("deny")}>
                {request.kind === "plan" ? "Keep planning" : "Deny"}
              </Button>
              <Button
                shortcut="approval.denyWithFeedback"
                onClick={() => isArmed() && setFeedbackFor(request.id)}
              >
                {request.kind === "plan" ? "Give feedback" : "Deny with feedback"}
              </Button>
            </div>
            <div className="ml-auto flex gap-1.5">
              {request.kind === "approval" && request.alwaysAllowScope !== null ? (
                <Button shortcut="approval.allowAlways" onClick={() => answer("always")}>
                  <span className="max-w-56 truncate">Always allow {request.alwaysAllowScope}</span>
                </Button>
              ) : null}
              <Button
                variant="primary"
                shortcut="approval.allowOnce"
                onClick={() => answer("allow")}
              >
                {request.kind === "plan" ? "Approve plan" : "Allow once"}
              </Button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
