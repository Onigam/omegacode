import { PanelLeft, Search, Settings, SquarePen } from "lucide-react";
import { type KeyboardEvent, useMemo } from "react";
import { IconButton } from "@/components/Button";
import { PrivacyIndicator } from "@/features/privacy/PrivacyIndicator";
import { cn } from "@/lib/cn";
import { useNow } from "@/lib/use-now";
import { newThread } from "@/state/actions";
import { useEngineStore } from "@/state/engine-store";
import { buildSidebar } from "@/state/selectors/sidebar";
import { ui, useUiStore } from "@/state/ui-store";
import { AttentionStrip } from "./AttentionStrip";
import { ProjectGroup } from "./ProjectGroup";

/** ↑↓ move through the tree; →← open and close a project. */
function handleTreeKey(event: KeyboardEvent<HTMLDivElement>): void {
  const target = event.target;
  if (!(target instanceof HTMLElement) || target.getAttribute("role") !== "treeitem") return;
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="treeitem"]')];
  const index = items.indexOf(target);
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    items[index + (event.key === "ArrowDown" ? 1 : -1)]?.focus();
    return;
  }
  const expanded = target.getAttribute("aria-expanded");
  if (
    (event.key === "ArrowRight" && expanded === "false") ||
    (event.key === "ArrowLeft" && expanded === "true")
  ) {
    event.preventDefault();
    target.click();
  }
}

function FilterField() {
  const filter = useUiStore((state) => state.sidebarFilter);
  return (
    <label className="mx-2 flex h-control shrink-0 items-center gap-1.5 rounded-sm bg-hover px-2 focus-within:outline-2 focus-within:outline-focus">
      <Search size={14} aria-hidden="true" className="shrink-0 text-fg-muted" />
      <input
        data-sidebar-filter=""
        value={filter}
        onChange={(event) => ui.set({ sidebarFilter: event.target.value })}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || filter === "") return;
          // Esc clears the filter first; a second Esc falls through to "focus composer".
          event.preventDefault();
          event.stopPropagation();
          ui.set({ sidebarFilter: "" });
        }}
        aria-label="Filter threads"
        placeholder="Filter threads"
        className="no-drag min-w-0 flex-1 bg-transparent text-base text-fg outline-none placeholder:text-fg-muted focus-visible:outline-none"
      />
    </label>
  );
}

interface SidebarProps {
  width: number;
  /** Drawn over the thread instead of beside it, when the window is too narrow for both. */
  overlay: boolean;
}

/** Projects and threads, with each thread's state readable at a glance (docs/design.md §3). */
export function Sidebar({ width, overlay }: SidebarProps) {
  const projects = useEngineStore((state) => state.projects);
  const threads = useEngineStore((state) => state.threads);
  const activeThreadId = useUiStore((state) => state.activeThreadId);
  const filter = useUiStore((state) => state.sidebarFilter);
  const chip = useUiStore((state) => state.sidebarChip);
  const collapsedProjects = useUiStore((state) => state.collapsedProjects);
  const expandedProjects = useUiStore((state) => state.expandedProjects);
  const now = useNow(60_000);

  const model = useMemo(
    () =>
      buildSidebar({
        projects,
        threads,
        activeThreadId,
        filter,
        chip,
        collapsedProjects,
        expandedProjects,
        now,
      }),
    [projects, threads, activeThreadId, filter, chip, collapsedProjects, expandedProjects, now],
  );
  const activeVisible =
    activeThreadId !== null && model.visibleThreadIds.some((id) => id === activeThreadId);
  const tabStopId = activeVisible ? activeThreadId : (model.groups[0]?.project.id ?? null);
  const filtering = filter.trim() !== "" || chip !== null;

  return (
    <aside
      data-focus-region="sidebar"
      aria-label="Threads"
      style={{ width }}
      className={cn(
        "flex h-full shrink-0 flex-col border-r border-line",
        overlay
          ? "absolute inset-y-0 left-0 z-(--z-panel) bg-surface-sidebar-solid shadow-dialog"
          : "bg-surface-sidebar",
      )}
    >
      <div className="drag flex h-titlebar shrink-0 items-center justify-end gap-0.5 pr-2 pl-traffic-lights">
        <IconButton label="New thread" shortcut="thread.new" onClick={() => void newThread()}>
          <SquarePen size={16} aria-hidden="true" />
        </IconButton>
        <IconButton label="Hide sidebar" shortcut="sidebar.toggle" onClick={ui.toggleSidebar}>
          <PanelLeft size={16} aria-hidden="true" />
        </IconButton>
      </div>
      <FilterField />
      <div className="mt-1">
        <AttentionStrip counts={model.counts} compact={width < 250} />
      </div>
      <div
        role="tree"
        aria-label="Projects and threads"
        onKeyDown={handleTreeKey}
        className="mt-1 min-h-0 flex-1 overflow-y-auto px-2 pb-2"
      >
        {model.groups.map((group) => (
          <ProjectGroup
            key={group.project.id}
            group={group}
            activeThreadId={activeThreadId}
            tabStopId={tabStopId}
          />
        ))}
        {model.groups.length === 0 ? (
          <p className="px-2 py-1.5 text-sm text-fg-muted">
            {filtering ? "No matches." : "No projects yet."}
          </p>
        ) : null}
      </div>
      <footer className="flex h-9 shrink-0 items-center justify-between gap-1 border-t border-line-subtle px-2">
        <PrivacyIndicator roomy={width >= 300} />
        <IconButton
          label="Settings"
          shortcut="settings.open"
          tooltipSide="top"
          onClick={() => ui.openSettings()}
        >
          <Settings size={16} aria-hidden="true" />
        </IconButton>
      </footer>
    </aside>
  );
}
