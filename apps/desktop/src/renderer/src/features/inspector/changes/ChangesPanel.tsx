import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import { Segmented } from "@/components/Segmented";
import { SkeletonRows } from "@/components/Skeleton";
import { cn } from "@/lib/cn";
import { parseUnifiedDiff } from "@/lib/diff";
import { plural } from "@/lib/format";
import { matchesShortcut } from "@/lib/keyboard";
import { refreshGit, useGitStore } from "@/state/git-store";
import { useThreadCache } from "@/state/hooks";
import { editedPaths } from "@/state/selectors/timeline";
import { ui, useUiStore } from "@/state/ui-store";
import { Counts, FileDiff, FilePath, StatusLetter } from "./FileDiff";
import { buildChangeEntries, type ChangeEntry, totals } from "./files";

/** Side-by-side needs room for two readable columns. */
const SPLIT_MIN_WIDTH = 640;

function Message({ title, body }: { title: string; body: string }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
      <p className="text-base font-semibold text-fg">{title}</p>
      <p className="mt-1 text-sm text-fg-muted">{body}</p>
    </div>
  );
}

function scrollToFile(container: HTMLElement | null, path: string): void {
  container
    ?.querySelector(`[data-file-diff="${CSS.escape(path)}"]`)
    ?.scrollIntoView({ block: "start" });
}

function FileList({
  entries,
  selected,
  onSelect,
}: {
  entries: readonly ChangeEntry[];
  selected: string | null;
  onSelect: (path: string) => void;
}) {
  const firstOther = entries.findIndex((entry) => !entry.editedHere);
  return (
    // Five 26px rows, then it scrolls.
    <ul
      className="max-h-[130px] shrink-0 overflow-y-auto border-b border-line px-1.5 py-1"
      aria-label="Changed files"
    >
      {entries.map((entry, index) => (
        <li key={entry.file.path}>
          {index === firstOther && firstOther > 0 ? (
            <p className="px-1.5 pt-1.5 pb-0.5 text-xs text-fg-subtle">Other changes</p>
          ) : null}
          <button
            type="button"
            aria-current={selected === entry.file.path}
            onClick={() => onSelect(entry.file.path)}
            className="focus-inset flex h-row-compact w-full items-center gap-1.5 rounded-sm px-1.5 text-left hover:bg-hover aria-[current=true]:bg-selected"
          >
            <StatusLetter status={entry.file.status} />
            <span className="flex min-w-0 flex-1">
              <FilePath path={entry.file.path} />
            </span>
            <Counts additions={entry.file.additions} deletions={entry.file.deletions} />
          </button>
        </li>
      ))}
    </ul>
  );
}

interface ChangesPanelProps {
  threadId: string;
  cwd: string;
  /** The inspector's width, which decides whether Split is offered. */
  width: number;
}

/** The working tree against HEAD: a file list, then every diff in one scroll. Read-only. */
export function ChangesPanel({ threadId, cwd, width }: ChangesPanelProps) {
  const entry = useGitStore((state) => state.byThread[threadId]);
  const cache = useThreadCache(threadId);
  const preferred = useUiStore((state) => state.diffView);
  const [selected, setSelected] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const canSplit = width >= SPLIT_MIN_WIDTH;
  const view = canSplit ? preferred : "unified";

  // Load when the tab opens, and again whenever the window regains focus: the tree may have
  // changed in another app. (Turn ends trigger a refresh from the effect layer.)
  useEffect(() => {
    void refreshGit(threadId, true);
    const onFocus = () => void refreshGit(threadId, true);
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [threadId]);

  const status = entry?.status ?? null;
  const diffText = entry?.diff ?? null;
  const items = cache?.items;
  const entries = useMemo(() => {
    if (!status) return [];
    const diffs = diffText === null ? [] : parseUnifiedDiff(diffText);
    return buildChangeEntries(status.files, diffs, items ? editedPaths(items) : new Set());
  }, [status, diffText, items]);

  const select = (path: string) => {
    setSelected(path);
    scrollToFile(scroller.current, path);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target instanceof HTMLInputElement) return;
    const step = matchesShortcut(event, "changes.nextFile")
      ? 1
      : matchesShortcut(event, "changes.previousFile")
        ? -1
        : 0;
    if (step !== 0 && entries.length > 0) {
      event.preventDefault();
      const index = entries.findIndex((candidate) => candidate.file.path === selected);
      const next = entries[Math.max(0, Math.min(entries.length - 1, index + step))];
      if (next) select(next.file.path);
      return;
    }
    const hunkStep = matchesShortcut(event, "changes.nextHunk")
      ? 1
      : matchesShortcut(event, "changes.previousHunk")
        ? -1
        : 0;
    if (hunkStep !== 0) {
      event.preventDefault();
      jumpHunk(scroller.current, hunkStep);
    } else if (matchesShortcut(event, "changes.toggleView") && canSplit) {
      event.preventDefault();
      ui.set({ diffView: preferred === "split" ? "unified" : "split" });
    }
  };

  if (!status) {
    if (entry?.error) return <Message title="Changes could not be loaded." body={entry.error} />;
    return <SkeletonRows rows={6} className="p-4" />;
  }
  if (!status.isRepository) {
    return <Message title="Not a Git repository." body="Changes can't be shown for this folder." />;
  }
  const sum = totals(status.files);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: keyboard shortcuts for the panel as a whole (file and hunk navigation).
    <div className="flex min-h-0 flex-1 flex-col" onKeyDown={onKeyDown}>
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-line-subtle px-3 text-sm">
        <span className="min-w-0 truncate text-fg">
          Working tree
          {status.branch ? <span className="text-fg-muted"> · {status.branch}</span> : null}
        </span>
        {status.files.length > 0 ? (
          <span className="flex shrink-0 items-center gap-1.5 text-xs text-fg-muted tabular">
            {plural(status.files.length, "file")}
            <Counts additions={sum.additions} deletions={sum.deletions} />
          </span>
        ) : null}
        <span className="flex-1" />
        <Segmented
          label="Diff layout"
          size="sm"
          value={view}
          onChange={(next) => ui.set({ diffView: next })}
          options={[
            { value: "unified", label: "Unified" },
            { value: "split", label: "Split", disabled: !canSplit },
          ]}
        />
      </div>
      {status.files.length === 0 ? (
        <Message title="No changes." body="The working tree matches HEAD." />
      ) : (
        <>
          <FileList entries={entries} selected={selected} onSelect={select} />
          <div
            ref={scroller}
            className={cn("min-h-0 flex-1 overflow-y-auto", diffText === null && "p-4")}
          >
            {diffText === null ? (
              <SkeletonRows rows={8} />
            ) : (
              entries.map((item) => (
                <FileDiff key={item.file.path} entry={item} cwd={cwd} view={view} />
              ))
            )}
          </div>
        </>
      )}
    </div>
  );
}

/** N / P: scrolls to the next or previous hunk header relative to the top of the view. */
function jumpHunk(container: HTMLElement | null, step: 1 | -1): void {
  if (!container) return;
  const top = container.getBoundingClientRect().top;
  // Sticky file headers cover the first 28px.
  const offsets = [...container.querySelectorAll<HTMLElement>("[data-hunk]")].map(
    (hunk) => hunk.getBoundingClientRect().top - top - 28,
  );
  const target =
    step === 1
      ? offsets.find((offset) => offset > 4)
      : offsets.reverse().find((offset) => offset < -4);
  if (target !== undefined) container.scrollBy({ top: target });
}
