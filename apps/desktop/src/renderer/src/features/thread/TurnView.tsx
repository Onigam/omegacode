import { memo } from "react";
import { RequestCard } from "@/features/approvals/RequestCard";
import { Markdown } from "@/features/markdown/Markdown";
import type { TurnModel } from "@/state/selectors/timeline";
import { WorkGroup } from "./steps/WorkGroup";
import { NoticeRow, TurnEnd, TurnFooter } from "./TurnEnd";
import { UserMessage } from "./UserMessage";

interface TurnViewProps {
  model: TurnModel;
  threadId: string;
  cwd: string | null;
  /** Whether this is the thread's last turn and nothing is running (enables Retry). */
  canRetry: boolean;
}

/**
 * One turn: user message, the work receipt, the answer, then how it ended. Memoised on the
 * model object, which the timeline builder keeps identical while the turn is unchanged.
 */
export const TurnView = memo(function TurnView({ model, threadId, cwd, canRetry }: TurnViewProps) {
  const status = model.turn?.status ?? null;
  const firstUser = model.segments.find((segment) => segment.user !== null)?.user ?? null;

  return (
    <article className="flex flex-col gap-3" aria-busy={model.running}>
      {model.segments.map((segment) => (
        <div key={segment.key} className="flex flex-col gap-3">
          {segment.user ? <UserMessage item={segment.user} /> : null}
          {segment.work ? (
            <WorkGroup
              group={segment.work}
              turnStatus={status}
              startedAt={model.turn?.startedAt ?? null}
              cwd={cwd}
              turnFailed={status === "failed"}
            />
          ) : null}
          {segment.answer ? (
            <div
              tabIndex={-1}
              data-timeline-item=""
              data-copy={segment.answer.text}
              className="px-1.5"
            >
              <Markdown text={segment.answer.text} streaming={segment.answer.streaming} />
            </div>
          ) : null}
        </div>
      ))}
      {model.requests.map((card) => (
        <RequestCard key={card.request.id} card={card} cwd={cwd} />
      ))}
      {model.notices.map((notice) => (
        <NoticeRow key={notice.id} notice={notice} />
      ))}
      <TurnEnd
        end={model.end}
        threadId={threadId}
        userText={firstUser?.text ?? null}
        canRetry={canRetry}
      />
      {model.footer && model.end.kind !== "error" ? <TurnFooter footer={model.footer} /> : null}
    </article>
  );
});
