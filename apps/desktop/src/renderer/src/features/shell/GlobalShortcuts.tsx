import { useEffect } from "react";
import { cycleFocusRegion, focusComposer } from "@/lib/focus";
import { dispatchShortcut, matchingComboIndex } from "@/lib/keyboard";
import { useShortcut } from "@/lib/use-shortcut";
import { newThread, openFolder, openThread } from "@/state/actions";
import { useEngineStore } from "@/state/engine-store";
import { allThreadIdsInOrder, buildSidebar, nextAttentionThread } from "@/state/selectors/sidebar";
import { ui, useUiStore } from "@/state/ui-store";

/** Thread ids as the sidebar lists them right now, for the navigation shortcuts. */
function visibleThreadIds(): string[] {
  const engine = useEngineStore.getState();
  const state = useUiStore.getState();
  return buildSidebar({
    projects: engine.projects,
    threads: engine.threads,
    activeThreadId: state.activeThreadId,
    filter: state.sidebarFilter,
    chip: state.sidebarChip,
    collapsedProjects: state.collapsedProjects,
    expandedProjects: state.expandedProjects,
    now: Date.now(),
  }).visibleThreadIds;
}

function stepThread(step: 1 | -1): void {
  const ids = visibleThreadIds();
  const index = ids.indexOf(useUiStore.getState().activeThreadId ?? "");
  const next = ids[index < 0 ? 0 : index + step];
  if (next) void openThread(next);
}

/**
 * Installs the one window-level key listener and binds the shortcuts that belong to no
 * particular component. Renders nothing.
 */
export function GlobalShortcuts() {
  useEffect(() => {
    // Bubble phase: a focused control that handles a key itself calls preventDefault first.
    const onKeyDown = (event: KeyboardEvent) => {
      dispatchShortcut(event, useUiStore.getState().dialog !== null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useShortcut("palette.open", () => {
    ui.set({
      dialog: useUiStore.getState().dialog === "palette" ? null : "palette",
      privacyOpen: false,
    });
  });
  // Opens, never toggles: the app menu's Settings… item arrives here as the same key press.
  useShortcut("settings.open", () => ui.openSettings());
  useShortcut("focus.next", () => cycleFocusRegion(1));
  useShortcut("focus.previous", () => cycleFocusRegion(-1));
  useShortcut("focus.escape", () => {
    const state = useUiStore.getState();
    if (state.sidebarOverlay) ui.set({ sidebarOverlay: false });
    focusComposer();
  });

  useShortcut("thread.new", () => void newThread());
  useShortcut("project.open", () => void openFolder());
  useShortcut("thread.goto", (event) => {
    const id = visibleThreadIds()[matchingComboIndex(event, "thread.goto")];
    if (id) void openThread(id);
  });
  useShortcut("thread.previous", () => stepThread(-1));
  useShortcut("thread.next", () => stepThread(1));
  useShortcut("thread.nextAttention", () => {
    const engine = useEngineStore.getState();
    const next = nextAttentionThread(
      engine.threads,
      allThreadIdsInOrder(engine.projects, engine.threads),
      useUiStore.getState().activeThreadId,
    );
    if (next) void openThread(next);
  });
  useShortcut("sidebar.filter", () => {
    ui.showSidebar();
    // After the sidebar has rendered, in case it was hidden.
    requestAnimationFrame(() =>
      document.querySelector<HTMLElement>("[data-sidebar-filter]")?.focus(),
    );
  });

  useShortcut("sidebar.toggle", ui.toggleSidebar);
  useShortcut("inspector.toggle", () =>
    ui.set({ inspectorOpen: !useUiStore.getState().inspectorOpen }),
  );
  useShortcut("inspector.changes", () => ui.toggleInspectorTab("changes"));
  useShortcut("inspector.terminal", () => ui.toggleInspectorTab("terminal"));
  useShortcut("inspector.plan", () => ui.toggleInspectorTab("plan"));
  useShortcut("composer.focus", focusComposer);
  // ⌘↵ belongs to approvals. With nothing to approve it must still do nothing at all —
  // not send, not add a line — so it is always claimed here; the approval bar's own
  // binding takes precedence while a request is showing.
  useShortcut("approval.allowOnce", () => true);

  return null;
}
