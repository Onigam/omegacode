/**
 * The work group of a turn (docs/design.md §5): its steps, the one-line summary, which rows
 * merge when it is expanded, and when it opens by itself. Pure, and tested as tables.
 */
import type {
  AssistantMessageItem,
  ReasoningItem,
  ToolCallItem,
  TurnStatus,
} from "@omegacode/contracts";
import { plural } from "@/lib/format";

export type Step =
  | { kind: "tool"; id: string; item: ToolCallItem; children: Step[] }
  | { kind: "reasoning"; id: string; item: ReasoningItem; durationMs: number | null }
  | { kind: "note"; id: string; item: AssistantMessageItem };

export type ToolStep = Extract<Step, { kind: "tool" }>;

export interface WorkSummary {
  stepCount: number;
  /** Up to three phrases such as `edited 3 files`, in the design's category order. */
  parts: string[];
  failed: number;
}

export interface WorkGroup {
  key: string;
  steps: Step[];
  summary: WorkSummary;
}

// ── Summary line ─────────────────────────────────────────────────────────────

type Category = "edit" | "command" | "read" | "search" | "fetch" | "agent";

/** The design's order; the summary shows the first three that are non-zero. */
const CATEGORY_ORDER: readonly Category[] = ["edit", "command", "read", "search", "fetch", "agent"];

function categoryOf(step: Step): Category | null {
  if (step.kind !== "tool") return null;
  switch (step.item.detail.type) {
    case "file_edit":
      return "edit";
    case "command":
      return "command";
    case "file_read":
      return "read";
    case "search":
      return "search";
    case "web":
      return "fetch";
    case "subagent":
      return "agent";
    case "todo":
    case "mcp":
    case "other":
      return null;
  }
}

function phrase(category: Category, count: number): string {
  switch (category) {
    case "edit":
      return `edited ${plural(count, "file")}`;
    case "command":
      return `ran ${plural(count, "command")}`;
    case "read":
      return `read ${plural(count, "file")}`;
    case "search":
      return `searched ${plural(count, "time")}`;
    case "fetch":
      return `fetched ${plural(count, "page")}`;
    case "agent":
      return plural(count, "agent");
  }
}

export function summarizeSteps(steps: readonly Step[]): WorkSummary {
  const counts: Record<Category, number> = {
    edit: 0,
    command: 0,
    read: 0,
    search: 0,
    fetch: 0,
    agent: 0,
  };
  // Files are counted once however often they were touched; commands are counted per run.
  const editedPaths = new Set<string>();
  const readPaths = new Set<string>();
  let failed = 0;
  for (const step of steps) {
    if (step.kind !== "tool") continue;
    if (step.item.status === "failed") failed += 1;
    const detail = step.item.detail;
    if (detail.type === "file_edit") editedPaths.add(detail.path);
    else if (detail.type === "file_read") readPaths.add(detail.path);
    else {
      const category = categoryOf(step);
      if (category !== null) counts[category] += 1;
    }
  }
  counts.edit = editedPaths.size;
  counts.read = readPaths.size;
  const parts = CATEGORY_ORDER.filter((category) => counts[category] > 0)
    .slice(0, 3)
    .map((category) => phrase(category, counts[category]));
  return { stepCount: steps.length, parts, failed };
}

/** `14 steps · edited 3 files, ran 3 commands, read 6 files` */
export function summaryText(summary: WorkSummary): string {
  const steps = plural(summary.stepCount, "step");
  return summary.parts.length === 0 ? steps : `${steps} · ${summary.parts.join(", ")}`;
}

// ── Rows of an expanded group ────────────────────────────────────────────────

export type MergeCategory = "read" | "search" | "fetch";

export type StepRow =
  | { kind: "step"; id: string; step: Step }
  | { kind: "merged"; id: string; category: MergeCategory; steps: ToolStep[] };

function mergeCategoryOf(step: Step): MergeCategory | null {
  const category = categoryOf(step);
  // A step that failed or is still running stays visible on its own.
  if (step.kind !== "tool" || step.item.status !== "completed") return null;
  return category === "read" || category === "search" || category === "fetch" ? category : null;
}

/** Three or more consecutive reads, searches or fetches become one row; nothing else merges. */
export function mergeRows(steps: readonly Step[]): StepRow[] {
  const rows: StepRow[] = [];
  let index = 0;
  while (index < steps.length) {
    const step = steps[index];
    if (!step) break;
    const category = mergeCategoryOf(step);
    let end = index + 1;
    if (category !== null) {
      while (end < steps.length) {
        const next = steps[end];
        if (!next || mergeCategoryOf(next) !== category) break;
        end += 1;
      }
    }
    const run = steps.slice(index, end);
    if (category !== null && run.length >= 3) {
      rows.push({
        kind: "merged",
        id: `merged:${step.id}`,
        category,
        steps: run.filter((candidate): candidate is ToolStep => candidate.kind === "tool"),
      });
    } else {
      for (const single of run) rows.push({ kind: "step", id: single.id, step: single });
    }
    index = end;
  }
  return rows;
}

export function mergedRowLabel(category: MergeCategory, count: number): string {
  switch (category) {
    case "read":
      return `Read ${plural(count, "file")}`;
    case "search":
      return `Searched ${plural(count, "time")}`;
    case "fetch":
      return `Fetched ${plural(count, "page")}`;
  }
}

// ── Disclosure state ─────────────────────────────────────────────────────────

export type GroupDisplay = "collapsed" | "tail" | "expanded";

/** How many steps a running turn shows without being expanded. */
export const RUNNING_TAIL = 3;

/**
 * The auto-expand rules. A manual toggle always wins. Otherwise a running turn shows its
 * tail, a turn that ended in error opens, and everything else stays one collapsed line.
 * (The third auto-expand case, a step awaiting approval, is handled by taking the step out
 * of the group: see `RequestCard`.)
 */
export function groupDisplay(status: TurnStatus | null, manual: boolean | undefined): GroupDisplay {
  if (manual !== undefined) return manual ? "expanded" : "collapsed";
  if (status === "running") return "tail";
  if (status === "failed") return "expanded";
  return "collapsed";
}
