/** Mounts the whole app against a mock engine, the way `dev:ui` does, for component tests. */
import { act, render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach } from "vitest";
import { App } from "@/App";
import { MockEngine, type MockSeed, type SeedThread } from "@/mock/engine";
import { defaultReply } from "@/mock/scenarios/conversations";
import { buildScenario, type Scenario, type ScenarioName } from "@/mock/scenarios/index";
import { claudeReady, codexUnavailable } from "@/mock/scenarios/providers";
import { startApp, stopApp } from "@/state/actions";
import { resetComposerStore } from "@/state/composer-store";
import { useEngineStore } from "@/state/engine-store";
import { resetGitStore } from "@/state/git-store";
import { initialEngineState } from "@/state/reducers";
import { resetUiStore } from "@/state/ui-store";

let active: MockEngine | null = null;

afterEach(() => {
  stopApp();
  active?.dispose();
  active = null;
  delete window.omega;
});

function resetStores(): void {
  window.localStorage.clear();
  useEngineStore.setState(initialEngineState, true);
  resetUiStore();
  resetComposerStore();
  resetGitStore();
}

/** A workspace with one project and the given threads. */
export function seedWith(threads: SeedThread[], overrides: Partial<MockSeed> = {}): MockSeed {
  return {
    providers: [claudeReady, codexUnavailable],
    projects: [
      {
        id: "p1",
        name: "api",
        path: "/Users/you/dev/api",
        git: { branch: "main", files: [] },
        files: ["src/auth/session.ts", "src/auth/tokens.ts", "README.md"],
        threads,
      },
    ],
    ...overrides,
  };
}

interface RenderOptions {
  activeThreadId?: string | null;
  /** Runs after the engine exists and before the app boots (e.g. to force an RPC failure). */
  prepare?: (engine: MockEngine) => void;
}

export async function renderApp(seed: MockSeed | ScenarioName, options: RenderOptions = {}) {
  resetStores();
  let scenario: Scenario | null = null;
  let mockSeed: MockSeed;
  if (typeof seed === "string") {
    scenario = buildScenario(seed);
    mockSeed = scenario.seed;
  } else {
    mockSeed = seed;
  }
  const engine = new MockEngine(mockSeed, { defaultReply });
  active = engine;
  window.omega = engine.bridge;
  options.prepare?.(engine);

  const user = userEvent.setup();
  const view = render(<App />);
  await act(async () => {
    await startApp({ activeThreadId: options.activeThreadId ?? scenario?.activeThread ?? null });
  });

  const callsTo = (method: string) =>
    engine.calls.filter((call) => call.method === method).map((call) => call.params);
  return { engine, user, view, callsTo };
}

/** Lets pending RPC promises and the React updates they cause settle. */
export async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}
