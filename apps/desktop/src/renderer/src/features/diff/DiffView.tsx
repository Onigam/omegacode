import { Fragment, memo, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import {
  changedRanges,
  type DiffFile,
  type DiffHunk,
  type DiffLine,
  type TextRange,
  toSplitRows,
} from "@/lib/diff";

const ROW_TONE: Record<
  DiffLine["kind"],
  { row: string; gutter: string; strong: string; sign: string }
> = {
  add: {
    row: "bg-diff-add",
    gutter: "bg-diff-add-gutter",
    strong: "bg-diff-add-strong",
    sign: "+",
  },
  remove: {
    row: "bg-diff-remove",
    gutter: "bg-diff-remove-gutter",
    strong: "bg-diff-remove-strong",
    sign: "−",
  },
  context: { row: "", gutter: "", strong: "", sign: "" },
};

const GUTTER = "w-9 shrink-0 select-none pr-1.5 text-right text-fg-muted tabular";

function LineText({ line, range }: { line: DiffLine; range: TextRange | undefined }) {
  if (!range || range.start >= range.end) return <>{line.text === "" ? " " : line.text}</>;
  return (
    <>
      {line.text.slice(0, range.start)}
      <span className={cn("rounded-xs", ROW_TONE[line.kind].strong)}>
        {line.text.slice(range.start, range.end)}
      </span>
      {line.text.slice(range.end)}
    </>
  );
}

function NoNewline() {
  return <div className="pl-22 text-fg-subtle italic">No newline at end of file</div>;
}

function UnifiedRow({ line, range }: { line: DiffLine; range: TextRange | undefined }) {
  const tone = ROW_TONE[line.kind];
  return (
    <>
      <div className={cn("flex", tone.row)}>
        <span className={cn(GUTTER, tone.gutter)}>{line.oldNumber ?? ""}</span>
        <span className={cn(GUTTER, tone.gutter)}>{line.newNumber ?? ""}</span>
        {/* The sign is real text: the change must not depend on colour alone. */}
        <span className="w-4 shrink-0 select-none text-center text-fg-muted">{tone.sign}</span>
        <span className="min-w-0 flex-1 whitespace-pre-wrap break-words pr-3">
          <LineText line={line} range={range} />
        </span>
      </div>
      {line.noNewline ? <NoNewline /> : null}
    </>
  );
}

function SplitCell({ line, range }: { line: DiffLine | null; range: TextRange | undefined }) {
  if (!line) return <div className="min-w-0 flex-1 basis-0 bg-surface-2/40" />;
  const tone = ROW_TONE[line.kind];
  return (
    <div className={cn("flex min-w-0 flex-1 basis-0", tone.row)}>
      <span className={cn(GUTTER, tone.gutter)}>{line.oldNumber ?? line.newNumber ?? ""}</span>
      <span className="w-4 shrink-0 select-none text-center text-fg-muted">{tone.sign}</span>
      <span className="min-w-0 flex-1 whitespace-pre-wrap break-words pr-2">
        <LineText line={line} range={range} />
      </span>
    </div>
  );
}

function HunkHeader({ hunk }: { hunk: DiffHunk }) {
  return (
    <div data-hunk className="truncate bg-diff-hunk px-3 py-1 text-fg-muted">
      {hunk.header}
    </div>
  );
}

function UnifiedHunk({ hunk, limit }: { hunk: DiffHunk; limit: number }) {
  const ranges = changedRanges(hunk.lines);
  return (
    <>
      {hunk.lines.slice(0, limit).map((line, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: diff lines are static and ordered.
        <UnifiedRow key={index} line={line} range={ranges.get(index)} />
      ))}
    </>
  );
}

function SplitHunk({ hunk }: { hunk: DiffHunk }) {
  const ranges = changedRanges(hunk.lines);
  const rangeOf = (line: DiffLine | null) =>
    line ? ranges.get(hunk.lines.indexOf(line)) : undefined;
  return (
    <>
      {toSplitRows(hunk.lines).map((row, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: diff rows are static and ordered.
        <div key={index} className="flex gap-px">
          <SplitCell line={row.left} range={rangeOf(row.left)} />
          <SplitCell line={row.right} range={rangeOf(row.right)} />
        </div>
      ))}
    </>
  );
}

interface DiffViewProps {
  file: DiffFile;
  view?: "unified" | "split";
  /** Show at most this many lines (the inline preview on an edit step). */
  maxLines?: number;
  /** Rendered after the lines when `maxLines` cut the diff short. */
  renderMore?: (hiddenLines: number) => ReactNode;
}

/** The body of one file's diff: hunk headers and numbered, signed lines. */
export const DiffView = memo(function DiffView({
  file,
  view = "unified",
  maxLines,
  renderMore,
}: DiffViewProps) {
  let remaining = maxLines ?? Number.POSITIVE_INFINITY;
  const total = file.hunks.reduce((sum, hunk) => sum + hunk.lines.length, 0);
  return (
    <div className="selectable font-mono text-code">
      {file.hunks.map((hunk, index) => {
        if (remaining <= 0) return null;
        const limit = remaining;
        remaining -= hunk.lines.length;
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: hunks are static and ordered.
          <Fragment key={index}>
            <HunkHeader hunk={hunk} />
            {view === "split" ? (
              <SplitHunk hunk={hunk} />
            ) : (
              <UnifiedHunk hunk={hunk} limit={limit} />
            )}
          </Fragment>
        );
      })}
      {maxLines !== undefined && total > maxLines && renderMore
        ? renderMore(total - maxLines)
        : null}
    </div>
  );
});
