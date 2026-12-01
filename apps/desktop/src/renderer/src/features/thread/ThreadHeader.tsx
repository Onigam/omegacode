import type { Thread } from "@omegacode/contracts";
import { GitBranch, PanelLeft, PanelRight } from "lucide-react";
import { IconButton } from "@/components/Button";
import { modeLabel } from "@/features/composer/modes";
import { Chip } from "@/features/composer/pickers/Chip";
import { modelChipLabel } from "@/features/composer/pickers/ModelPicker";
import { cn } from "@/lib/cn";
import { useGitStore } from "@/state/git-store";
import { useProject, useProvider } from "@/state/hooks";
import { ui, useUiStore } from "@/state/ui-store";

interface TitleBarProps {
  /** True when no sidebar is docked beside this bar: it must clear the traffic lights. */
  sidebarHidden: boolean;
  thread: Thread | null;
}

/**
 * The 44px title row of the thread column, a drag region. Left: title, project and branch.
 * Right: chips that mirror the composer's pickers and open them, then the inspector toggle.
 */
export function ThreadHeader({ sidebarHidden, thread }: TitleBarProps) {
  const project = useProject(thread?.projectId ?? null);
  const provider = useProvider(thread?.provider ?? null);
  const branch = useGitStore(
    (state) => (thread ? state.byThread[thread.id]?.status?.branch : null) ?? null,
  );
  const inspectorOpen = useUiStore((state) => state.inspectorOpen);

  return (
    <header
      className={cn(
        "@container drag flex h-titlebar shrink-0 items-center gap-2 border-b border-line-subtle pr-2",
        sidebarHidden ? "pl-traffic-lights" : "pl-4",
      )}
    >
      {sidebarHidden ? (
        <IconButton label="Show sidebar" shortcut="sidebar.toggle" onClick={ui.toggleSidebar}>
          <PanelLeft size={16} aria-hidden="true" />
        </IconButton>
      ) : null}
      {thread ? (
        <>
          <h1 className="min-w-12 shrink truncate text-base font-semibold text-fg">
            {thread.title}
          </h1>
          {/* Dropped in stages as the column narrows, so the title and the chips keep their room. */}
          <p className="hidden min-w-0 shrink-[4] items-center gap-1.5 overflow-hidden text-sm text-fg-muted @min-[420px]:flex">
            <span className="max-w-40 min-w-0 truncate">{project?.name}</span>
            {branch ? (
              <span className="hidden min-w-0 items-center gap-1.5 @min-[540px]:flex">
                <span aria-hidden="true">·</span>
                <GitBranch size={12} aria-hidden="true" className="shrink-0" />
                <span className="truncate">{branch}</span>
              </span>
            ) : null}
          </p>
          <span className="min-w-2 flex-1" />
          <Chip caret={false} onClick={() => ui.set({ composerMenu: "model" })}>
            {modelChipLabel(thread, provider)}
          </Chip>
          <Chip
            caret={false}
            tone={thread.permissionMode === "full_auto" ? "warning" : "default"}
            onClick={() => ui.set({ composerMenu: "mode" })}
          >
            {modeLabel(thread.permissionMode)}
          </Chip>
        </>
      ) : (
        <span className="flex-1" />
      )}
      {thread ? (
        <IconButton
          label={inspectorOpen ? "Hide inspector" : "Show inspector"}
          shortcut="inspector.toggle"
          aria-pressed={inspectorOpen}
          onClick={() => ui.set({ inspectorOpen: !inspectorOpen })}
        >
          <PanelRight size={16} aria-hidden="true" />
        </IconButton>
      ) : null}
    </header>
  );
}
