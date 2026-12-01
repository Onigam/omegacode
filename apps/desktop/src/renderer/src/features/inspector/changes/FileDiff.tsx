import { ChevronRight, Ellipsis } from "lucide-react";
import { memo, useState } from "react";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/components/Menu";
import { DiffView } from "@/features/diff/DiffView";
import { copyText } from "@/lib/clipboard";
import { cn } from "@/lib/cn";
import { joinPath, splitPath } from "@/lib/format";
import { revealInFinder } from "@/state/actions";
import { type ChangeEntry, LARGE_DIFF_LINES, statusLetter, statusWord } from "./files";

export function Counts({ additions, deletions }: { additions: number; deletions: number }) {
  return (
    <span className="shrink-0 text-xs tabular">
      {additions > 0 ? <span className="text-success">+{additions}</span> : null}
      {additions > 0 && deletions > 0 ? " " : null}
      {deletions > 0 ? <span className="text-danger">−{deletions}</span> : null}
    </span>
  );
}

const LETTER_TONE: Record<ChangeEntry["file"]["status"], string> = {
  added: "text-success",
  untracked: "text-success",
  modified: "text-warning",
  renamed: "text-info",
  deleted: "text-danger",
};

export function StatusLetter({ status }: { status: ChangeEntry["file"]["status"] }) {
  return (
    <abbr
      title={statusWord(status)}
      className={cn(
        "w-3 shrink-0 text-center font-mono text-xs font-medium no-underline",
        LETTER_TONE[status],
      )}
    >
      {statusLetter(status)}
    </abbr>
  );
}

export function FilePath({ path }: { path: string }) {
  const { directory, name } = splitPath(path);
  return (
    <span className="min-w-0 truncate font-mono text-sm" title={path}>
      <span className="text-fg-muted">{directory}</span>
      <span className="text-fg">{name}</span>
    </span>
  );
}

interface FileDiffProps {
  entry: ChangeEntry;
  cwd: string;
  view: "unified" | "split";
}

/** One file in the diff scroll: a sticky 28px header, then its hunks. Read-only. */
export const FileDiff = memo(function FileDiff({ entry, cwd, view }: FileDiffProps) {
  const { file, diff } = entry;
  const large = (diff?.lineCount ?? 0) > LARGE_DIFF_LINES;
  const [collapsed, setCollapsed] = useState(false);
  const [showLarge, setShowLarge] = useState(false);

  return (
    <section
      data-file-diff={file.path}
      aria-label={file.path}
      className="border-b border-line-subtle"
    >
      <div className="sticky top-0 z-(--z-sticky) flex h-7 items-center gap-1.5 border-b border-line-subtle bg-surface-1 pr-1 pl-1.5">
        <button
          type="button"
          aria-expanded={!collapsed}
          aria-label={collapsed ? `Expand ${file.path}` : `Collapse ${file.path}`}
          onClick={() => setCollapsed((value) => !value)}
          className="focus-inset flex h-full min-w-0 flex-1 items-center gap-1.5 text-left"
        >
          <ChevronRight
            size={12}
            aria-hidden="true"
            className={cn("shrink-0 text-fg-subtle", !collapsed && "rotate-90")}
          />
          <StatusLetter status={file.status} />
          <FilePath path={file.path} />
        </button>
        <Counts additions={file.additions} deletions={file.deletions} />
        <Menu>
          <MenuTrigger asChild>
            <button
              type="button"
              aria-label={`Actions for ${file.path}`}
              className="flex size-5 shrink-0 items-center justify-center rounded-xs text-fg-subtle hover:bg-hover hover:text-fg"
            >
              <Ellipsis size={14} aria-hidden="true" />
            </button>
          </MenuTrigger>
          <MenuContent align="end">
            <MenuItem onSelect={() => void copyText(file.path)}>Copy path</MenuItem>
            <MenuItem onSelect={() => void revealInFinder(joinPath(cwd, file.path))}>
              Reveal in Finder
            </MenuItem>
          </MenuContent>
        </Menu>
      </div>
      {collapsed ? null : (
        <div className="bg-surface-0">
          {file.previousPath ? (
            <p className="selectable px-3 py-1 font-mono text-xs text-fg-muted">
              Renamed from {file.previousPath}
            </p>
          ) : null}
          {file.binary ? (
            <p className="px-3 py-2 text-sm text-fg-muted">Binary file — not shown.</p>
          ) : !diff || diff.hunks.length === 0 ? (
            <p className="px-3 py-2 text-sm text-fg-muted">
              {file.previousPath ? "No content changes." : "No diff available for this file."}
            </p>
          ) : large && !showLarge ? (
            <p className="flex items-center gap-2 px-3 py-2 text-sm text-fg-muted">
              Large diff —
              <button
                type="button"
                className="text-accent-fg hover:underline"
                onClick={() => setShowLarge(true)}
              >
                Show
              </button>
            </p>
          ) : (
            <DiffView file={diff} view={view} />
          )}
        </div>
      )}
    </section>
  );
});
