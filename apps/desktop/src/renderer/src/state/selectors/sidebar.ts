/**
 * What the sidebar shows, derived from the project and thread summaries (docs/design.md §3).
 * Pure: the caller passes the clock and the UI's filter state.
 */
import type { Project, Thread } from "@omegacode/contracts";
import { formatRelativeTime } from "@/lib/format";

/** A thread's state as a shape; `none` is idle. Ordered here from least to most urgent. */
export type ThreadGlyph = "none" | "unread" | "running" | "error" | "approval";

export type AttentionFilter = "needs_you" | "running" | "unread";

const URGENCY: Record<ThreadGlyph, number> = {
  none: 0,
  unread: 1,
  running: 2,
  error: 3,
  approval: 4,
};

/** The thread on screen is never unread: looking at it is reading it. */
export function threadGlyph(thread: Thread, isActive: boolean): ThreadGlyph {
  switch (thread.status) {
    case "awaiting_input":
      return "approval";
    case "running":
      return "running";
    case "error":
      return "error";
    case "idle":
      return thread.unread && !isActive ? "unread" : "none";
  }
}

const GLYPH_WORDS: Record<ThreadGlyph, string> = {
  none: "",
  unread: "unread",
  running: "running",
  error: "error",
  approval: "needs approval",
};

export function glyphLabel(glyph: ThreadGlyph): string {
  return GLYPH_WORDS[glyph];
}

export interface SidebarCounts {
  needsYou: number;
  running: number;
  unread: number;
}

export interface SidebarThreadRow {
  thread: Thread;
  glyph: ThreadGlyph;
  /** Relative time, or the state word that replaces it. Empty while running. */
  timeLabel: string;
  timeTone: "muted" | "warning" | "danger";
  /** e.g. "Fix flaky auth test, needs approval" */
  accessibleName: string;
}

export interface SidebarProjectGroup {
  project: Project;
  collapsed: boolean;
  /** Shown on a collapsed project: its most urgent child state. */
  urgentGlyph: ThreadGlyph;
  rows: SidebarThreadRow[];
  /** Threads beyond the first six, behind `Show n more`. */
  hiddenCount: number;
}

export interface SidebarModel {
  counts: SidebarCounts;
  groups: SidebarProjectGroup[];
  /** Thread ids in display order, for ⌘1–⌘9 and previous/next. */
  visibleThreadIds: Thread["id"][];
}

export interface SidebarInput {
  projects: Readonly<Record<string, Project>>;
  threads: Readonly<Record<string, Thread>>;
  activeThreadId: string | null;
  filter: string;
  chip: AttentionFilter | null;
  collapsedProjects: Readonly<Record<string, boolean>>;
  expandedProjects: Readonly<Record<string, boolean>>;
  now: number;
}

/** How many threads a project shows before `Show n more`. */
export const THREADS_PER_PROJECT = 6;

function matchesChip(glyph: ThreadGlyph, chip: AttentionFilter): boolean {
  switch (chip) {
    case "needs_you":
      return glyph === "approval" || glyph === "error";
    case "running":
      return glyph === "running";
    case "unread":
      return glyph === "unread";
  }
}

function toRow(thread: Thread, glyph: ThreadGlyph, now: number): SidebarThreadRow {
  const word = glyphLabel(glyph);
  const base = { thread, glyph, accessibleName: word ? `${thread.title}, ${word}` : thread.title };
  if (glyph === "approval") return { ...base, timeLabel: "Needs you", timeTone: "warning" };
  if (glyph === "error") return { ...base, timeLabel: "Error", timeTone: "danger" };
  if (glyph === "running") return { ...base, timeLabel: "", timeTone: "muted" };
  return { ...base, timeLabel: formatRelativeTime(thread.updatedAt, now), timeTone: "muted" };
}

export function sidebarCounts(
  threads: Readonly<Record<string, Thread>>,
  activeThreadId: string | null,
): SidebarCounts {
  const counts: SidebarCounts = { needsYou: 0, running: 0, unread: 0 };
  for (const thread of Object.values(threads)) {
    if (thread.archivedAt !== null) continue;
    const glyph = threadGlyph(thread, thread.id === activeThreadId);
    if (glyph === "approval" || glyph === "error") counts.needsYou += 1;
    else if (glyph === "running") counts.running += 1;
    else if (glyph === "unread") counts.unread += 1;
  }
  return counts;
}

export function buildSidebar(input: SidebarInput): SidebarModel {
  const query = input.filter.trim().toLowerCase();
  const filtering = query !== "" || input.chip !== null;
  const projects = Object.values(input.projects).sort((a, b) => a.createdAt - b.createdAt);
  const threads = Object.values(input.threads).filter((thread) => thread.archivedAt === null);

  const groups: SidebarProjectGroup[] = [];
  const visibleThreadIds: Thread["id"][] = [];

  for (const project of projects) {
    const projectMatches = query !== "" && project.name.toLowerCase().includes(query);
    const all = threads
      .filter((thread) => thread.projectId === project.id)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((thread) => ({
        thread,
        glyph: threadGlyph(thread, thread.id === input.activeThreadId),
      }));

    const matching = all.filter(({ thread, glyph }) => {
      if (input.chip !== null && !matchesChip(glyph, input.chip)) return false;
      if (query === "" || projectMatches) return true;
      return thread.title.toLowerCase().includes(query);
    });
    // A filter hides projects with nothing to show; without one, empty projects stay listed.
    if (filtering && matching.length === 0) continue;

    // While filtering, every match is shown: collapsing and paging would hide results.
    const collapsed = !filtering && input.collapsedProjects[project.id] === true;
    const showAll = filtering || input.expandedProjects[project.id] === true;
    const shown = showAll ? matching : matching.slice(0, THREADS_PER_PROJECT);
    const urgentGlyph = all.reduce<ThreadGlyph>(
      (most, { glyph }) => (URGENCY[glyph] > URGENCY[most] ? glyph : most),
      "none",
    );

    const rows = shown.map(({ thread, glyph }) => toRow(thread, glyph, input.now));
    if (!collapsed) for (const row of rows) visibleThreadIds.push(row.thread.id);
    groups.push({
      project,
      collapsed,
      urgentGlyph,
      rows,
      hiddenCount: matching.length - shown.length,
    });
  }

  return {
    counts: sidebarCounts(input.threads, input.activeThreadId),
    groups,
    visibleThreadIds,
  };
}

/**
 * ⌘J: the next thread that needs the user (approval first, then error, then unread), after
 * the current one in sidebar order and wrapping around.
 */
export function nextAttentionThread(
  threads: Readonly<Record<string, Thread>>,
  orderedIds: readonly string[],
  activeThreadId: string | null,
): string | null {
  const start = activeThreadId === null ? -1 : orderedIds.indexOf(activeThreadId);
  const rotated = [...orderedIds.slice(start + 1), ...orderedIds.slice(0, Math.max(start, 0))];
  const candidates = rotated.flatMap((id) => {
    const thread = threads[id];
    if (!thread || thread.archivedAt !== null) return [];
    const glyph = threadGlyph(thread, false);
    return glyph === "approval" || glyph === "error" || glyph === "unread" ? [{ id, glyph }] : [];
  });
  candidates.sort((a, b) => URGENCY[b.glyph] - URGENCY[a.glyph]);
  return candidates[0]?.id ?? null;
}

/** Every unarchived thread in sidebar order, ignoring collapse and paging (for ⌘J). */
export function allThreadIdsInOrder(
  projects: Readonly<Record<string, Project>>,
  threads: Readonly<Record<string, Thread>>,
): string[] {
  const list = Object.values(threads).filter((thread) => thread.archivedAt === null);
  return Object.values(projects)
    .sort((a, b) => a.createdAt - b.createdAt)
    .flatMap((project) =>
      list
        .filter((thread) => thread.projectId === project.id)
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .map((thread) => thread.id),
    );
}
