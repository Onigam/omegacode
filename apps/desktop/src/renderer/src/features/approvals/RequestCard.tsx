import type { ToolDetail } from "@omegacode/contracts";
import { memo, useMemo } from "react";
import { StatusGlyph } from "@/components/StatusGlyph";
import { DiffView } from "@/features/diff/DiffView";
import { Markdown } from "@/features/markdown/Markdown";
import { parseUnifiedDiff } from "@/lib/diff";
import { relativePath, shortPath } from "@/lib/format";
import { useEngineStore } from "@/state/engine-store";
import { requestSubject, requestTitle } from "@/state/selectors/steps";
import type { RequestCard as RequestCardModel } from "@/state/selectors/timeline";

function DetailBody({ detail, cwd }: { detail: ToolDetail; cwd: string | null }) {
  const file = useMemo(
    () =>
      detail.type === "file_edit" ? (parseUnifiedDiff(detail.diff, detail.path)[0] ?? null) : null,
    [detail],
  );
  if (detail.type === "command") {
    return (
      <pre className="selectable overflow-x-auto px-3 py-2.5 font-mono text-code whitespace-pre-wrap break-words">
        <span className="text-fg-muted">$ </span>
        {detail.command}
      </pre>
    );
  }
  if (detail.type === "file_edit") {
    return (
      <div>
        <p className="selectable border-b border-line-subtle px-3 py-1.5 font-mono text-code">
          {relativePath(detail.path, cwd)}
        </p>
        {file && file.hunks.length > 0 ? (
          <DiffView file={file} />
        ) : (
          <p className="px-3 py-2 text-xs text-fg-subtle">
            The diff is shown once the edit is prepared.
          </p>
        )}
      </div>
    );
  }
  if (detail.type === "mcp" || detail.type === "other") {
    return (
      <pre className="selectable max-h-60 overflow-auto px-3 py-2.5 font-mono text-code">
        {detail.input}
      </pre>
    );
  }
  return (
    <p className="selectable px-3 py-2.5 font-mono text-code">{requestSubject(detail, cwd)}</p>
  );
}

/**
 * The inline half of a request: the full command, diff, plan or questions, in the timeline
 * where it happened. The buttons live on the docked bar; ⌘I scrolls here.
 */
export const RequestCard = memo(function RequestCard({
  card,
  cwd,
}: {
  card: RequestCardModel;
  cwd: string | null;
}) {
  const { request } = card;
  // Requests are answered oldest first; only that one is what the docked bar is asking about.
  const isCurrent = useEngineStore(
    (state) => state.caches[request.threadId]?.pendingRequests[0]?.id === request.id,
  );
  // The agent's plan is usually already in the conversation, right above this card, and
  // stays there once the request is answered. Printing it a second time helps nobody.
  const planShownAbove = useEngineStore(
    (state) =>
      request.kind === "plan" &&
      (state.caches[request.threadId]?.items.some(
        (item) => item.kind === "assistant_message" && item.text === request.plan,
      ) ??
        false),
  );
  const title =
    request.kind === "approval"
      ? requestTitle(request.detail, request.toolName)
      : request.kind === "plan"
        ? "Plan ready"
        : "Question";
  const location =
    request.kind === "approval" && request.detail.type === "command" && request.detail.cwd
      ? `in ${shortPath(request.detail.cwd)}`
      : null;

  return (
    <div
      data-request-card={request.id}
      className="overflow-hidden rounded-lg border border-warning-solid bg-surface-1"
    >
      <div className="flex h-8 items-center gap-1.5 bg-warning-subtle px-3 text-sm">
        <StatusGlyph glyph="approval" />
        <span className="font-semibold text-fg">{title}</span>
        {location ? <span className="truncate text-fg-muted">{location}</span> : null}
        <span className="flex-1" />
        <span className="shrink-0 text-xs text-warning">
          {isCurrent ? "Waiting for you" : "Next"}
        </span>
      </div>
      {request.kind === "approval" ? (
        <>
          <DetailBody detail={card.item?.detail ?? request.detail} cwd={cwd} />
          {request.reason ? (
            <p className="selectable border-t border-line-subtle px-3 py-2 text-sm text-fg-muted">
              {request.reason}
            </p>
          ) : null}
        </>
      ) : request.kind === "plan" ? (
        planShownAbove ? (
          <p className="px-4 py-2.5 text-sm text-fg-muted">
            Approve it to let the agent start, or keep planning.
          </p>
        ) : (
          <div className="px-4 py-3">
            <Markdown text={request.plan} />
          </div>
        )
      ) : (
        <ul className="selectable flex flex-col gap-1.5 px-4 py-3 text-base">
          {request.questions.map((question, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a request's questions are fixed and ordered.
            <li key={index}>
              {question.header ? (
                <span className="mr-2 text-xs font-medium text-fg-muted">{question.header}</span>
              ) : null}
              {question.question}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
});
