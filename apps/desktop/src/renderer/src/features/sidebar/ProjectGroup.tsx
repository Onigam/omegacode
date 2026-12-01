import { ChevronRight, Ellipsis, Plus } from "lucide-react";
import { useState } from "react";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/components/Menu";
import { StatusGlyph } from "@/components/StatusGlyph";
import { cn } from "@/lib/cn";
import { newThread, removeProject, revealInFinder } from "@/state/actions";
import type { SidebarProjectGroup } from "@/state/selectors/sidebar";
import { ui, useUiStore } from "@/state/ui-store";
import { ThreadRow } from "./ThreadRow";

const ROW_ACTION =
  "hidden size-5 shrink-0 items-center justify-center rounded-xs text-fg-muted hover:bg-hover hover:text-fg group-focus-within:flex group-hover:flex aria-expanded:flex";

interface ProjectGroupProps {
  group: SidebarProjectGroup;
  activeThreadId: string | null;
  /** The id of the tree item that holds the tab stop. */
  tabStopId: string | null;
}

/** A project (one local folder) and its threads. */
export function ProjectGroup({ group, activeThreadId, tabStopId }: ProjectGroupProps) {
  const { project, collapsed } = group;
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  const showingAll = useUiStore((state) => state.expandedProjects[project.id] === true);

  return (
    <div className="mb-1">
      <div
        role="treeitem"
        aria-level={1}
        aria-expanded={!collapsed}
        aria-selected={false}
        aria-label={project.name}
        tabIndex={tabStopId === project.id ? 0 : -1}
        data-project-id={project.id}
        onClick={() => ui.toggleProject(project.id)}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget) return;
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            ui.toggleProject(project.id);
          }
        }}
        className="focus-inset group flex h-row items-center gap-1 rounded-sm pr-1 pl-1 text-sm hover:bg-hover"
      >
        <ChevronRight
          size={12}
          aria-hidden="true"
          className={cn("shrink-0 text-fg-muted", !collapsed && "rotate-90")}
        />
        <span className="min-w-0 flex-1 truncate font-medium text-fg-muted" title={project.path}>
          {project.name}
        </span>
        {collapsed ? (
          <span className="group-focus-within:hidden group-hover:hidden">
            <StatusGlyph glyph={group.urgentGlyph} />
          </span>
        ) : null}
        <button
          type="button"
          aria-label={`New thread in ${project.name}`}
          onClick={(event) => {
            event.stopPropagation();
            void newThread(project.id);
          }}
          className={ROW_ACTION}
        >
          <Plus size={14} aria-hidden="true" />
        </button>
        <Menu onOpenChange={(open) => !open && setConfirmingRemove(false)}>
          <MenuTrigger asChild>
            <button
              type="button"
              aria-label={`Actions for ${project.name}`}
              onClick={(event) => event.stopPropagation()}
              className={ROW_ACTION}
            >
              <Ellipsis size={14} aria-hidden="true" />
            </button>
          </MenuTrigger>
          <MenuContent align="start" onClick={(event) => event.stopPropagation()}>
            <MenuItem onSelect={() => void revealInFinder(project.path)}>Reveal in Finder</MenuItem>
            <MenuItem
              danger
              onSelect={(event) => {
                if (confirmingRemove) {
                  void removeProject(project.id);
                  return;
                }
                event.preventDefault();
                setConfirmingRemove(true);
              }}
            >
              {confirmingRemove ? "Remove project and its threads" : "Remove"}
            </MenuItem>
          </MenuContent>
        </Menu>
      </div>
      {collapsed ? null : (
        // biome-ignore lint/a11y/useSemanticElements: the ARIA tree pattern needs role="group"; a fieldset would add form semantics.
        <div role="group">
          {group.rows.map((row) => (
            <ThreadRow
              key={row.thread.id}
              row={row}
              active={row.thread.id === activeThreadId}
              tabStop={tabStopId === row.thread.id}
            />
          ))}
          {group.rows.length === 0 ? (
            <p className="flex h-row items-center pl-7.5 text-sm text-fg-muted">No threads yet</p>
          ) : null}
          {group.hiddenCount > 0 || showingAll ? (
            <button
              type="button"
              onClick={() =>
                useUiStore.setState((state) => ({
                  expandedProjects: { ...state.expandedProjects, [project.id]: !showingAll },
                }))
              }
              className="focus-inset flex h-row w-full items-center rounded-sm pl-7.5 text-left text-sm text-fg-muted hover:bg-hover hover:text-fg"
            >
              {showingAll ? "Show fewer" : `Show ${group.hiddenCount} more`}
            </button>
          ) : null}
        </div>
      )}
    </div>
  );
}
