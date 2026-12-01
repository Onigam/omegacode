import { ChevronRight, Files, Globe, Search } from "lucide-react";
import { memo } from "react";
import { Spinner } from "@/components/StatusGlyph";
import { cn } from "@/lib/cn";
import { formatClock, plural } from "@/lib/format";
import { useNow } from "@/lib/use-now";
import { useDisclosure } from "@/state/hooks";
import {
  groupDisplay,
  type MergeCategory,
  mergedRowLabel,
  mergeRows,
  RUNNING_TAIL,
  type StepRow as StepRowModel,
  summaryText,
  type WorkGroup as WorkGroupModel,
} from "@/state/selectors/work-group";
import { useUiStore } from "@/state/ui-store";
import { RowButton, StepRow } from "./StepRow";

const MERGED_ICONS: Record<MergeCategory, typeof Files> = {
  read: Files,
  search: Search,
  fetch: Globe,
};

interface SharedProps {
  cwd: string | null;
  turnFailed: boolean;
}

function MergedRow({
  row,
  ...shared
}: { row: Extract<StepRowModel, { kind: "merged" }> } & SharedProps) {
  const [open, toggle] = useDisclosure(`step:${row.id}`, false);
  const Icon = MERGED_ICONS[row.category];
  const label = mergedRowLabel(row.category, row.steps.length);
  return (
    <div>
      <RowButton open={open} onToggle={toggle} copyText={label}>
        <Icon
          size={14}
          aria-hidden="true"
          className={row.category === "fetch" ? "shrink-0 text-info" : "shrink-0 text-fg-subtle"}
        />
        <span className="min-w-0 flex-1 truncate text-fg-muted">{label}</span>
      </RowButton>
      {open ? (
        <div className="ml-3 border-l border-line-subtle pl-2.5">
          {row.steps.map((step) => (
            <StepRow key={step.id} step={step} {...shared} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function Rows({ rows, ...shared }: { rows: readonly StepRowModel[] } & SharedProps) {
  return (
    <>
      {rows.map((row) =>
        row.kind === "merged" ? (
          <MergedRow key={row.id} row={row} {...shared} />
        ) : (
          <StepRow key={row.id} step={row.step} {...shared} />
        ),
      )}
    </>
  );
}

function RunningClock({ startedAt }: { startedAt: number }) {
  const now = useNow(1000);
  return <span className="tabular">{formatClock(now - startedAt)}</span>;
}

interface WorkGroupProps extends SharedProps {
  group: WorkGroupModel;
  /** The turn's status decides the default display; null for items outside a turn. */
  turnStatus: "running" | "completed" | "interrupted" | "failed" | null;
  startedAt: number | null;
}

/**
 * The receipt of a turn's work (docs/design.md §5): one collapsed line when finished, a
 * header plus the last three steps while running, every step when expanded.
 */
export const WorkGroup = memo(function WorkGroup({
  group,
  turnStatus,
  startedAt,
  ...shared
}: WorkGroupProps) {
  const key = `group:${group.key}`;
  const manual = useUiStore((state) => state.disclosures[key]);
  const display = groupDisplay(turnStatus, manual);
  const running = turnStatus === "running";
  const { steps, summary } = group;

  // A finished group of one step is just that step.
  if (!running && steps.length === 1 && steps[0]) {
    return <StepRow step={steps[0]} {...shared} />;
  }

  const expanded = display === "expanded";
  const toggle = () =>
    useUiStore.setState((state) => ({ disclosures: { ...state.disclosures, [key]: !expanded } }));
  const rows: StepRowModel[] = expanded
    ? mergeRows(steps)
    : display === "tail"
      ? steps.slice(-RUNNING_TAIL).map((step) => ({ kind: "step", id: step.id, step }))
      : [];
  const hiddenBefore = display === "tail" ? Math.max(0, steps.length - RUNNING_TAIL) : 0;

  return (
    <div>
      <button
        type="button"
        aria-expanded={expanded}
        data-timeline-item=""
        data-copy={summaryText(summary)}
        onClick={toggle}
        className="focus-inset flex h-row-compact w-full items-center gap-2 rounded-sm px-1.5 text-left text-sm text-fg-muted hover:bg-hover"
      >
        {running ? (
          <span className="flex size-icon-sm shrink-0 items-center justify-center">
            <Spinner size={11} className="text-status-running" />
          </span>
        ) : (
          <ChevronRight
            size={14}
            aria-hidden="true"
            className={cn("shrink-0 text-fg-subtle", expanded && "rotate-90")}
          />
        )}
        <span className="min-w-0 truncate">
          {running ? (
            <>
              <span className="font-medium text-fg">Working</span>
              {" · "}
              {plural(summary.stepCount, "step")}
              {startedAt !== null ? (
                <>
                  {" · "}
                  <RunningClock startedAt={startedAt} />
                </>
              ) : null}
            </>
          ) : (
            summaryText(summary)
          )}
          {summary.failed > 0 ? (
            <span className="text-danger"> · {summary.failed} failed</span>
          ) : null}
        </span>
        {running ? (
          <ChevronRight
            size={12}
            aria-hidden="true"
            className={cn("shrink-0 text-fg-subtle", expanded && "rotate-90")}
          />
        ) : null}
      </button>
      {rows.length > 0 ? (
        <div className="ml-3 border-l border-line-subtle pl-2.5">
          {hiddenBefore > 0 ? (
            <button
              type="button"
              onClick={toggle}
              className="focus-inset flex h-5 items-center rounded-sm px-1.5 text-xs text-fg-subtle hover:text-fg"
            >
              {plural(hiddenBefore, "earlier step")}
            </button>
          ) : null}
          <Rows rows={rows} {...shared} />
        </div>
      ) : null}
    </div>
  );
});
