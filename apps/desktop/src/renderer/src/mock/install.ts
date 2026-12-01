/**
 * Installs the mock engine as `window.omega`. Loaded only through a dynamic import when the
 * real bridge is absent (browser development, tests, screenshots), so none of this — nor the
 * sample data — is on the startup path of the packaged app.
 */
import type { ThemePreference } from "@omegacode/contracts";
import { composer } from "@/state/composer-store";
import { useEngineStore } from "@/state/engine-store";
import { type SettingsSection, ui } from "@/state/ui-store";
import { MockEngine, type MockOptions } from "./engine";
import { defaultReply } from "./scenarios/conversations";
import { buildScenario, isScenarioName, type Scenario, type ScenarioName } from "./scenarios/index";

export interface MockHarness {
  engine: MockEngine;
  scenario: Scenario;
  /** A surface to open once the app has booted (`?open=`), for screenshots. */
  open: "settings" | "palette" | "privacy" | "model" | "mode" | "attach" | "sidebar" | null;
  /** `?inspector=changes|terminal|plan|closed` */
  inspector: "changes" | "terminal" | "plan" | "closed" | null;
  /** `?section=` picks the Settings section when `open=settings`. */
  settingsSection: string | null;
  /** `?expand=1` opens every work group, to review step rows. */
  expandAll: boolean;
  /** `?at=top` scrolls the timeline to its start instead of its end. */
  atTop: boolean;
  /** `?iw=720` sets the inspector width; `?view=split` the diff layout. */
  inspectorWidth: number | null;
  splitView: boolean;
  /** `?draft=…` puts text in the composer. */
  draft: string | null;
}

function themeOf(value: string | null): ThemePreference | null {
  return value === "light" || value === "dark" || value === "system" ? value : null;
}

function oneOf<T extends string>(value: string | null, allowed: readonly T[]): T | null {
  return allowed.find((candidate) => candidate === value) ?? null;
}

export function installMock(
  name: ScenarioName,
  options: MockOptions & { theme?: ThemePreference | null } = {},
): MockHarness {
  const scenario = buildScenario(name);
  const seed = options.theme
    ? { ...scenario.seed, settings: { ...scenario.seed.settings, theme: options.theme } }
    : scenario.seed;
  const engine = new MockEngine(seed, { defaultReply, ...options });
  window.omega = engine.bridge;
  return {
    engine,
    scenario,
    open: null,
    inspector: null,
    settingsSection: null,
    expandAll: false,
    atTop: false,
    inspectorWidth: null,
    splitView: false,
    draft: null,
  };
}

/** Reads the scenario and the screenshot switches from the page URL. */
export function installMockFromUrl(search: string): MockHarness {
  const params = new URLSearchParams(search);
  const requested = params.get("scenario");
  const theme = themeOf(params.get("theme"));
  // Before the first paint, so a screenshot never catches the page between two themes.
  if (theme) document.documentElement.dataset.theme = theme;
  // `?still=1` draws everything in its final state, for screenshots.
  if (params.get("still") === "1") document.documentElement.dataset.still = "";
  const harness = installMock(isScenarioName(requested) ? requested : "idle", { theme });
  // `?thread=<id>` shows another of the scenario's threads first.
  const thread = params.get("thread");
  if (thread) harness.scenario.activeThread = thread;
  return {
    ...harness,
    open: oneOf(params.get("open"), [
      "settings",
      "palette",
      "privacy",
      "model",
      "mode",
      "attach",
      "sidebar",
    ] as const),
    inspector: oneOf(params.get("inspector"), ["changes", "terminal", "plan", "closed"] as const),
    settingsSection: params.get("section"),
    expandAll: params.get("expand") === "1",
    atTop: params.get("at") === "top",
    inspectorWidth: params.has("iw") ? Number(params.get("iw")) : null,
    splitView: params.get("view") === "split",
    draft: params.get("draft"),
  };
}

const SECTIONS: readonly SettingsSection[] = [
  "general",
  "providers",
  "privacy",
  "shortcuts",
  "about",
];

/** Puts the UI into the state the scenario and the URL switches describe, after boot. */
export function applyHarness(harness: MockHarness): void {
  const { scenario } = harness;
  const activeProject =
    scenario.activeThread === null
      ? null
      : useEngineStore.getState().threads[scenario.activeThread]?.projectId;
  ui.set({
    collapsedProjects: Object.fromEntries(
      scenario.collapsedProjects.filter((id) => id !== activeProject).map((id) => [id, true]),
    ),
  });
  if (scenario.queuedMessage !== null && scenario.activeThread !== null) {
    composer.enqueue(scenario.activeThread, { text: scenario.queuedMessage, attachments: [] });
  }
  if (harness.draft !== null && scenario.activeThread !== null) {
    composer.setText(scenario.activeThread, harness.draft);
  }
  if (harness.inspectorWidth !== null) ui.set({ inspectorWidth: harness.inspectorWidth });
  if (harness.splitView) ui.set({ diffView: "split" });
  if (harness.inspector === "closed") ui.set({ inspectorOpen: false });
  else if (harness.inspector !== null) ui.showInspectorTab(harness.inspector);
  if (harness.expandAll) {
    const groups: Record<string, boolean> = {};
    for (const cache of Object.values(useEngineStore.getState().caches)) {
      for (const item of cache.items) {
        if (item.kind === "user_message" && item.turnId)
          groups[`group:${item.turnId}:${item.id}`] = true;
      }
    }
    ui.set({ disclosures: groups });
  }
  if (harness.atTop) {
    // After the expanded groups have rendered.
    setTimeout(
      () => document.querySelector('[data-focus-region="timeline"]')?.scrollTo({ top: 0 }),
      100,
    );
  }
  if (harness.open === "palette") ui.set({ dialog: "palette" });
  else if (harness.open === "privacy") ui.set({ privacyOpen: true });
  else if (harness.open === "settings") {
    ui.openSettings(SECTIONS.find((section) => section === harness.settingsSection) ?? "general");
  } else if (harness.open === "sidebar") ui.set({ sidebarOverlay: true });
  else if (harness.open !== null) ui.set({ composerMenu: harness.open });
}
