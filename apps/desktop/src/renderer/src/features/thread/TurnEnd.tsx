import type { NoticeItem } from "@omegacode/contracts";
import { CircleAlert, Info, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/Button";
import { copyText } from "@/lib/clipboard";
import { cn } from "@/lib/cn";
import { formatCount, formatDuration, plural } from "@/lib/format";
import { refreshProviders, sendText } from "@/state/actions";
import { useEngineStore } from "@/state/engine-store";
import type {
  TurnEnd as TurnEndModel,
  TurnFooter as TurnFooterModel,
} from "@/state/selectors/timeline";
import { ui } from "@/state/ui-store";

interface CardProps {
  tone: "danger" | "info";
  title: string;
  children?: ReactNode;
  actions?: ReactNode;
}

/** Errors are inline cards at the end of the turn, never toasts (docs/design.md §11). */
export function InlineCard({ tone, title, children, actions }: CardProps) {
  return (
    <div
      role={tone === "danger" ? "alert" : "status"}
      className={cn(
        "rounded-lg border px-3 py-2.5",
        tone === "danger"
          ? "border-danger-solid bg-danger-subtle"
          : "border-info-solid bg-info-subtle",
      )}
    >
      <p className="selectable text-base font-semibold text-fg">{title}</p>
      {children ? <div className="selectable mt-1 text-sm text-fg-muted">{children}</div> : null}
      {actions ? <div className="mt-2.5 flex flex-wrap gap-1.5">{actions}</div> : null}
    </div>
  );
}

interface TurnEndProps {
  end: TurnEndModel;
  threadId: string;
  /** The message that started the turn, for Retry. */
  userText: string | null;
  /** Retry is offered on the thread's last turn only, and not while another is running. */
  canRetry: boolean;
}

export function TurnEnd({ end, threadId, userText, canRetry }: TurnEndProps) {
  const signedOut = useEngineStore((state) => {
    const providerId = state.threads[threadId]?.provider;
    return state.providers.some((p) => p.id === providerId && p.auth === "signed_out");
  });
  if (end.kind === "none") return null;
  if (end.kind === "stopped") {
    return <p className="px-1.5 text-sm text-fg-subtle">{end.text}</p>;
  }
  const retry = canRetry && userText !== null ? () => void sendText(threadId, userText) : null;

  if (end.code === "auth_required") {
    // While the agent is still signed out the card docked above the composer already says
    // so, with the same actions. Saying it twice would only push the conversation up.
    if (signedOut) {
      return <p className="px-1.5 text-sm text-fg-subtle">Stopped: Claude Code isn't signed in.</p>;
    }
    return (
      <InlineCard
        tone="info"
        title="Claude Code isn't signed in"
        actions={
          <>
            <Button onClick={() => ui.showInspectorTab("terminal")}>Open Terminal</Button>
            {retry ? (
              <Button onClick={() => void refreshProviders().then(retry)}>Try again</Button>
            ) : null}
          </>
        }
      >
        Run <code className="font-mono text-fg">claude auth login</code> in a terminal, then try
        again.
      </InlineCard>
    );
  }
  return (
    <InlineCard
      tone="danger"
      title="The agent stopped with an error."
      actions={
        <>
          {retry ? <Button onClick={retry}>Retry</Button> : null}
          <Button onClick={() => void copyText(end.detail)}>Copy details</Button>
        </>
      }
    >
      <p className="truncate font-mono text-code text-danger" title={end.detail}>
        {end.detail}
      </p>
    </InlineCard>
  );
}

const NOTICE_ICONS = { info: Info, warning: TriangleAlert, error: CircleAlert };

/** A notice that is not the turn's ending: context compaction, warnings from the provider. */
export function NoticeRow({ notice }: { notice: NoticeItem }) {
  const Icon = NOTICE_ICONS[notice.level];
  return (
    <p
      className={cn(
        "selectable flex items-start gap-2 px-1.5 text-sm",
        notice.level === "error"
          ? "text-danger"
          : notice.level === "warning"
            ? "text-warning"
            : "text-fg-subtle",
      )}
    >
      <Icon size={14} aria-hidden="true" className="mt-px shrink-0" />
      {notice.text}
    </p>
  );
}

/** `1m 12s · 18.4k tokens · 3 files changed +42 −7`; the files part opens Changes. */
export function TurnFooter({ footer }: { footer: TurnFooterModel }) {
  const usage = footer.usage;
  const breakdown = usage
    ? `${formatCount(usage.inputTokens)} in · ${formatCount(usage.outputTokens)} out · ${formatCount(usage.cacheReadTokens)} cached`
    : undefined;
  return (
    <p className="flex flex-wrap items-center gap-x-1.5 px-1.5 text-xs text-fg-subtle tabular">
      <span>{formatDuration(footer.durationMs)}</span>
      {footer.tokens !== null ? (
        <>
          <span aria-hidden="true">·</span>
          <span title={breakdown}>{formatCount(footer.tokens)} tokens</span>
        </>
      ) : null}
      {footer.filesChanged > 0 ? (
        <>
          <span aria-hidden="true">·</span>
          <button
            type="button"
            onClick={() => ui.showInspectorTab("changes")}
            className="rounded-xs hover:text-fg hover:underline"
          >
            {plural(footer.filesChanged, "file")} changed
            {footer.additions > 0 ? (
              <span className="text-success"> +{footer.additions}</span>
            ) : null}
            {footer.deletions > 0 ? (
              <span className="text-danger"> −{footer.deletions}</span>
            ) : null}
          </button>
        </>
      ) : null}
    </p>
  );
}
