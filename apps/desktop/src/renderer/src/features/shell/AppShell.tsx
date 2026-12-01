import { useEffect, useState } from "react";
import { Inspector } from "@/features/inspector/Inspector";
import { CommandPalette } from "@/features/palette/CommandPalette";
import { SettingsDialog } from "@/features/settings/SettingsDialog";
import { Sidebar } from "@/features/sidebar/Sidebar";
import { ThreadView } from "@/features/thread/ThreadView";
import { ui, useUiStore } from "@/state/ui-store";
import { Notices } from "./Announcer";
import { GlobalShortcuts } from "./GlobalShortcuts";
import { ResizeHandle } from "./ResizeHandle";

// Mirrors of the layout tokens in tokens.css, needed as numbers by the resize logic.
const SIDEBAR_MIN = 220;
const SIDEBAR_MAX = 360;
const INSPECTOR_MIN = 340;
const INSPECTOR_MAX_RATIO = 0.6;
const THREAD_MIN = 440;

function useWindowWidth(): number {
  const [width, setWidth] = useState(() => window.innerWidth);
  useEffect(() => {
    const onResize = () => setWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  return width;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/**
 * The three-column window (docs/design.md §2). The thread column never drops below 440px:
 * the inspector is capped first, and if both panels still do not fit, the sidebar gives way
 * and ⌘B brings it back as an overlay.
 */
export function AppShell() {
  const windowWidth = useWindowWidth();
  const sidebarVisible = useUiStore((state) => state.sidebarVisible);
  const sidebarOverlay = useUiStore((state) => state.sidebarOverlay);
  const storedSidebar = useUiStore((state) => state.sidebarWidth);
  // The inspector describes a thread; with none on screen it has nothing to show.
  const inspectorOpen = useUiStore((state) => state.inspectorOpen && state.activeThreadId !== null);
  const storedInspector = useUiStore((state) => state.inspectorWidth);

  const sidebarWidth = clamp(storedSidebar, SIDEBAR_MIN, SIDEBAR_MAX);
  const inspectorMax = Math.max(
    INSPECTOR_MIN,
    Math.min(windowWidth * INSPECTOR_MAX_RATIO, windowWidth - THREAD_MIN),
  );
  const inspectorWidth = clamp(storedInspector, INSPECTOR_MIN, inspectorMax);
  const constrained = inspectorOpen && windowWidth - sidebarWidth - inspectorWidth < THREAD_MIN;
  const docked = sidebarVisible && !constrained;
  const overlay = constrained && sidebarOverlay;

  useEffect(() => {
    ui.set({ sidebarConstrained: constrained, ...(constrained ? {} : { sidebarOverlay: false }) });
  }, [constrained]);

  return (
    <div className="relative flex h-full w-full overflow-hidden text-base text-fg">
      <GlobalShortcuts />
      {docked ? (
        <>
          <Sidebar width={sidebarWidth} overlay={false} />
          <ResizeHandle
            label="Resize sidebar"
            panel="left"
            width={sidebarWidth}
            min={SIDEBAR_MIN}
            max={SIDEBAR_MAX}
            onResize={(width) => ui.set({ sidebarWidth: width })}
          />
        </>
      ) : null}
      {overlay ? (
        <>
          <button
            type="button"
            aria-label="Close sidebar"
            tabIndex={-1}
            className="absolute inset-0 z-(--z-panel) bg-scrim"
            onClick={() => ui.set({ sidebarOverlay: false })}
          />
          <Sidebar width={sidebarWidth} overlay />
        </>
      ) : null}
      <ThreadView sidebarHidden={!docked} />
      {inspectorOpen ? (
        <>
          <ResizeHandle
            label="Resize inspector"
            panel="right"
            width={inspectorWidth}
            min={INSPECTOR_MIN}
            max={inspectorMax}
            onResize={(width) => ui.set({ inspectorWidth: width })}
          />
          <Inspector width={inspectorWidth} />
        </>
      ) : null}
      <Notices />
      <CommandPalette />
      <SettingsDialog />
    </div>
  );
}
