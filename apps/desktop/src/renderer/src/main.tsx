import "./styles/app.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { applyStoredAppearance } from "./lib/appearance";
import { focusComposer } from "./lib/focus";
import { type BootHints, startApp } from "./state/actions";

async function main(): Promise<void> {
  const container = document.getElementById("root");
  if (!container) throw new Error("index.html has no #root element.");

  // Electron's preload script defines `window.omega` before any page script runs.
  const inElectron = window.omega !== undefined;
  document.documentElement.dataset.shell = inElectron ? "electron" : "browser";
  applyStoredAppearance();

  let hints: BootHints = {};
  let afterBoot: (() => void) | null = null;
  if (!inElectron) {
    // Browser development, tests and screenshots: a dynamic import keeps the mock engine and
    // its sample data off the packaged app's startup path.
    const mock = await import("./mock/install");
    const harness = mock.installMockFromUrl(window.location.search);
    hints = { activeThreadId: harness.scenario.activeThread };
    afterBoot = () => mock.applyHarness(harness);
  }

  createRoot(container).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
  await startApp(hints);
  afterBoot?.();
  // Ready to type, like any chat window; later thread switches leave focus where it is.
  requestAnimationFrame(focusComposer);
}

void main();
