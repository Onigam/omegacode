import type { TodoEntry, ToolCallItem } from "@omegacode/contracts";
import { Check, Circle } from "lucide-react";
import { useMemo, useState } from "react";
import { Spinner } from "@/components/StatusGlyph";
import { DiffView } from "@/features/diff/DiffView";
import { CopyButton } from "@/features/markdown/CodeBlock";
import { Markdown } from "@/features/markdown/Markdown";
import { cn } from "@/lib/cn";
import { parseUnifiedDiff } from "@/lib/diff";
import { lastLines, plural, relativePath, tildePath } from "@/lib/format";
import { openInEditor } from "@/state/actions";
import type { Step } from "@/state/selectors/work-group";
import { ui } from "@/state/ui-store";

const LINK = "text-xs text-accent-fg hover:underline";
const PANEL = "overflow-hidden rounded-md border border-line-subtle bg-surface-1";

function CommandDetail({
  detail,
  tailLines,
}: {
  detail: Extract<ToolCallItem["detail"], { type: "command" }>;
  tailLines: number;
}) {
  const [showAll, setShowAll] = useState(false);
  const { lines, total } = lastLines(detail.output, tailLines);
  const hidden = total - lines.length;
  const shown = showAll ? detail.output.replace(/\n$/, "") : lines.join("\n");
  return (
    <div className={PANEL}>
      <div className="flex h-7 items-center justify-between gap-2 border-b border-line-subtle pr-1 pl-3 text-xs text-fg-subtle">
        <span className="truncate">{detail.cwd ? `in ${tildePath(detail.cwd)}` : "Output"}</span>
        <span className="flex shrink-0 items-center gap-1">
          {hidden > 0 || showAll ? (
            <button type="button" className={LINK} onClick={() => setShowAll((value) => !value)}>
              {showAll ? "Show less" : `Show all ${plural(total, "line")}`}
            </button>
          ) : null}
          <CopyButton text={detail.output} />
        </span>
      </div>
      {detail.output === "" ? (
        <p className="px-3 py-2 text-xs text-fg-subtle">No output.</p>
      ) : (
        // The tail is short by construction; only the full output needs a height cap.
        <pre
          className={cn(
            "selectable overflow-auto px-3 py-2 font-mono text-code whitespace-pre-wrap break-words",
            showAll && "max-h-90",
          )}
        >
          {shown}
        </pre>
      )}
      {detail.outputTruncated ? (
        <p className="border-t border-line-subtle px-3 py-1 text-xs text-fg-subtle">
          Earlier output was cut to keep the thread small.
        </p>
      ) : null}
    </div>
  );
}

function EditDetail({
  detail,
}: {
  detail: Extract<ToolCallItem["detail"], { type: "file_edit" }>;
}) {
  const file = useMemo(() => parseUnifiedDiff(detail.diff, detail.path)[0] ?? null, [detail]);
  if (!file || file.hunks.length === 0) {
    return <p className="text-xs text-fg-subtle">No diff recorded for this edit.</p>;
  }
  return (
    <div className={PANEL}>
      <DiffView
        file={file}
        maxLines={14}
        renderMore={(hidden) => (
          <div className="px-3 py-1 font-sans text-xs text-fg-subtle">
            {plural(hidden, "more line")}
          </div>
        )}
      />
      <div className="flex h-7 items-center border-t border-line-subtle px-3">
        <button type="button" className={LINK} onClick={() => ui.showInspectorTab("changes")}>
          Open in Changes
        </button>
      </div>
    </div>
  );
}

export function TodoList({ entries }: { entries: readonly TodoEntry[] }) {
  return (
    <ul className="flex flex-col gap-1.5">
      {entries.map((entry, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a task list is ordered and may repeat text.
        <li key={index} className="flex items-start gap-2 text-base">
          <span className="flex h-4.5 w-icon-sm shrink-0 items-center justify-center">
            {entry.status === "completed" ? (
              <Check size={14} className="text-fg-muted" aria-label="Done" />
            ) : entry.status === "in_progress" ? (
              <Spinner size={11} className="text-accent" />
            ) : (
              <Circle size={11} className="text-fg-subtle" aria-label="Pending" />
            )}
          </span>
          <span
            className={cn(
              "selectable min-w-0",
              entry.status === "completed" ? "text-fg-muted" : "text-fg",
              entry.status === "in_progress" && "font-medium",
            )}
          >
            {entry.text}
          </span>
        </li>
      ))}
    </ul>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <p className="selectable text-xs text-fg-muted">
      <span className="text-fg-subtle">{label} </span>
      <span className="font-mono">{value}</span>
    </p>
  );
}

function ToolDetailBody({
  item,
  cwd,
  tailLines,
}: {
  item: ToolCallItem;
  cwd: string | null;
  tailLines: number;
}) {
  const detail = item.detail;
  switch (detail.type) {
    case "command":
      return <CommandDetail detail={detail} tailLines={tailLines} />;
    case "file_edit":
      return <EditDetail detail={detail} />;
    case "file_read":
      return (
        <div className="flex items-center gap-3">
          <Fact label="File" value={relativePath(detail.path, cwd)} />
          <button type="button" className={LINK} onClick={() => void openInEditor(detail.path)}>
            Open in editor
          </button>
        </div>
      );
    case "search":
      return (
        <div className="flex flex-col gap-1">
          <Fact label="Pattern" value={detail.query} />
          {detail.scope ? <Fact label="In" value={relativePath(detail.scope, cwd)} /> : null}
        </div>
      );
    case "web":
      return detail.isSearch ? (
        <Fact label="Query" value={detail.target} />
      ) : (
        <p className="selectable text-xs">
          <span className="text-fg-subtle">The agent requested </span>
          <a
            className="font-mono text-accent-fg hover:underline"
            href={detail.target}
            target="_blank"
            rel="noreferrer"
          >
            {detail.target}
          </a>
        </p>
      );
    case "todo":
      return <TodoList entries={detail.entries} />;
    case "subagent":
      return detail.agentType ? <Fact label="Agent type" value={detail.agentType} /> : null;
    case "mcp":
    case "other":
      return (
        <pre
          className={cn(PANEL, "selectable max-h-60 overflow-auto px-3 py-2 font-mono text-code")}
        >
          {detail.input}
        </pre>
      );
  }
}

interface StepDetailProps {
  step: Step;
  cwd: string | null;
  /** How many trailing output lines a command shows: 12 normally, 20 for the failing step. */
  tailLines: number;
}

/** The expanded body of a step row (docs/design.md §5, "Expanded" column). */
export function StepDetail({ step, cwd, tailLines }: StepDetailProps) {
  if (step.kind !== "tool") {
    return <Markdown text={step.item.text} streaming={step.item.streaming} muted />;
  }
  const { item } = step;
  const showError =
    item.error !== null && item.status === "failed" && item.detail.type !== "command";
  return (
    <div className="flex flex-col gap-2">
      <ToolDetailBody item={item} cwd={cwd} tailLines={tailLines} />
      {showError ? <p className="selectable text-xs text-danger">{item.error}</p> : null}
    </div>
  );
}
