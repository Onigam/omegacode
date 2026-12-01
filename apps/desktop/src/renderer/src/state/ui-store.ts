/**
 * State that belongs to the window, not the engine: which thread is on screen, panel sizes,
 * open dialogs, disclosure toggles. Layout preferences persist in localStorage, which never
 * leaves this Mac.
 */
import { create } from "zustand";
import type { AttentionFilter } from "./selectors/sidebar";

export type InspectorTab = "changes" | "terminal" | "plan";
export type SettingsSection = "general" | "providers" | "privacy" | "shortcuts" | "about";
export type ComposerMenu = "model" | "mode" | "effort" | "attach";

export type BootState =
  | { status: "loading" }
  | { status: "ready" }
  | { status: "failed"; message: string };

export interface UiNotice {
  id: number;
  message: string;
}

export interface Announcement {
  id: number;
  text: string;
  assertive: boolean;
}

export interface UiState {
  boot: BootState;
  activeThreadId: string | null;

  sidebarVisible: boolean;
  /** Set by the layout when the window is too narrow to dock the sidebar beside the thread. */
  sidebarConstrained: boolean;
  /** While constrained, ⌘B shows the sidebar over the thread instead. */
  sidebarOverlay: boolean;
  sidebarWidth: number;
  sidebarFilter: string;
  sidebarChip: AttentionFilter | null;
  collapsedProjects: Readonly<Record<string, boolean>>;
  /** Projects showing all their threads rather than the first six. */
  expandedProjects: Readonly<Record<string, boolean>>;

  inspectorOpen: boolean;
  inspectorTab: InspectorTab;
  inspectorWidth: number;
  diffView: "unified" | "split";

  dialog: "settings" | "palette" | null;
  settingsSection: SettingsSection;
  privacyOpen: boolean;
  /** Which composer picker is open; the header chips and shortcuts open them through this. */
  composerMenu: ComposerMenu | null;

  /** Manual open/closed choices for work groups and step rows, kept for the session. */
  disclosures: Readonly<Record<string, boolean>>;
  notices: readonly UiNotice[];
  announcement: Announcement | null;
}

const STORAGE_KEY = "omega.ui.v1";

type Persisted = Pick<
  UiState,
  | "activeThreadId"
  | "sidebarVisible"
  | "sidebarWidth"
  | "collapsedProjects"
  | "inspectorOpen"
  | "inspectorTab"
  | "inspectorWidth"
  | "diffView"
>;

const defaults: UiState = {
  boot: { status: "loading" },
  activeThreadId: null,
  sidebarVisible: true,
  sidebarConstrained: false,
  sidebarOverlay: false,
  sidebarWidth: 264,
  sidebarFilter: "",
  sidebarChip: null,
  collapsedProjects: {},
  expandedProjects: {},
  inspectorOpen: true,
  inspectorTab: "changes",
  inspectorWidth: 420,
  diffView: "unified",
  dialog: null,
  settingsSection: "general",
  privacyOpen: false,
  composerMenu: null,
  disclosures: {},
  notices: [],
  announcement: null,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Reads saved layout, field by field, so a damaged or outdated entry cannot break startup. */
function readPersisted(): Partial<Persisted> {
  try {
    const raw: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "null");
    if (!isRecord(raw)) return {};
    const saved: Partial<Persisted> = {};
    if (typeof raw.activeThreadId === "string") saved.activeThreadId = raw.activeThreadId;
    if (typeof raw.sidebarVisible === "boolean") saved.sidebarVisible = raw.sidebarVisible;
    if (typeof raw.sidebarWidth === "number") saved.sidebarWidth = raw.sidebarWidth;
    if (typeof raw.inspectorOpen === "boolean") saved.inspectorOpen = raw.inspectorOpen;
    if (typeof raw.inspectorWidth === "number") saved.inspectorWidth = raw.inspectorWidth;
    if (
      raw.inspectorTab === "changes" ||
      raw.inspectorTab === "terminal" ||
      raw.inspectorTab === "plan"
    ) {
      saved.inspectorTab = raw.inspectorTab;
    }
    if (raw.diffView === "unified" || raw.diffView === "split") saved.diffView = raw.diffView;
    if (isRecord(raw.collapsedProjects)) {
      const collapsed: Record<string, boolean> = {};
      for (const [id, value] of Object.entries(raw.collapsedProjects)) {
        if (value === true) collapsed[id] = true;
      }
      saved.collapsedProjects = collapsed;
    }
    return saved;
  } catch {
    return {};
  }
}

function persist(state: UiState): void {
  const saved: Persisted = {
    activeThreadId: state.activeThreadId,
    sidebarVisible: state.sidebarVisible,
    sidebarWidth: state.sidebarWidth,
    collapsedProjects: state.collapsedProjects,
    inspectorOpen: state.inspectorOpen,
    inspectorTab: state.inspectorTab,
    inspectorWidth: state.inspectorWidth,
    diffView: state.diffView,
  };
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
  } catch {
    // Storage can be unavailable (private mode, quota); layout then simply does not persist.
  }
}

export const useUiStore = create<UiState>(() => ({ ...defaults, ...readPersisted() }));

useUiStore.subscribe((state, previous) => {
  const changed =
    state.activeThreadId !== previous.activeThreadId ||
    state.sidebarVisible !== previous.sidebarVisible ||
    state.sidebarWidth !== previous.sidebarWidth ||
    state.collapsedProjects !== previous.collapsedProjects ||
    state.inspectorOpen !== previous.inspectorOpen ||
    state.inspectorTab !== previous.inspectorTab ||
    state.inspectorWidth !== previous.inspectorWidth ||
    state.diffView !== previous.diffView;
  if (changed) persist(state);
});

/** Test helper: back to first-launch state. */
export function resetUiStore(): void {
  useUiStore.setState(defaults, true);
}

let sequence = 0;

function nextId(): number {
  sequence += 1;
  return sequence;
}

export const ui = {
  set(partial: Partial<UiState>): void {
    useUiStore.setState(partial);
  },

  /** A small, non-blocking message for a failed action. At most three are kept. */
  notify(message: string): void {
    useUiStore.setState((state) => ({
      notices: [...state.notices.slice(-2), { id: nextId(), message }],
    }));
  },
  dismissNotice(id: number): void {
    useUiStore.setState((state) => ({
      notices: state.notices.filter((notice) => notice.id !== id),
    }));
  },

  /** Text for the screen-reader live region. */
  announce(text: string, assertive = false): void {
    useUiStore.setState({ announcement: { id: nextId(), text, assertive } });
  },

  setDisclosure(key: string, open: boolean): void {
    useUiStore.setState((state) => ({ disclosures: { ...state.disclosures, [key]: open } }));
  },

  toggleSidebar(): void {
    useUiStore.setState((state) =>
      state.sidebarConstrained
        ? { sidebarOverlay: !state.sidebarOverlay }
        : { sidebarVisible: !state.sidebarVisible },
    );
  },
  /** Makes the sidebar visible in whichever form the window allows. */
  showSidebar(): void {
    useUiStore.setState((state) =>
      state.sidebarConstrained ? { sidebarOverlay: true } : { sidebarVisible: true },
    );
  },

  /** Opens the inspector on a tab; pressing the open tab's shortcut closes the inspector. */
  toggleInspectorTab(tab: InspectorTab): void {
    useUiStore.setState((state) =>
      state.inspectorOpen && state.inspectorTab === tab
        ? { inspectorOpen: false }
        : { inspectorOpen: true, inspectorTab: tab },
    );
  },
  showInspectorTab(tab: InspectorTab): void {
    useUiStore.setState({ inspectorOpen: true, inspectorTab: tab });
  },

  openSettings(section?: SettingsSection): void {
    useUiStore.setState((state) => ({
      dialog: "settings",
      settingsSection: section ?? state.settingsSection,
      privacyOpen: false,
    }));
  },

  toggleProject(projectId: string): void {
    useUiStore.setState((state) => ({
      collapsedProjects: {
        ...state.collapsedProjects,
        [projectId]: !state.collapsedProjects[projectId],
      },
    }));
  },
};
