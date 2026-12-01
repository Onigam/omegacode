/**
 * The main window: created hidden, shown when the first frame is ready, bounds remembered.
 */
import { BrowserWindow, type Rectangle } from "electron";
import type { Logger } from "./logger.ts";
import { isHeldCloseShortcut } from "./menu.ts";
import { type OriginPolicy, rendererUrl } from "./origin-policy.ts";
import { resolveInitialBounds, type WindowSize, type WindowStateStore } from "./window-state.ts";

/** From docs/design.md, section "Window". */
const WINDOW_SIZE: WindowSize = { width: 1280, height: 800, minWidth: 960, minHeight: 600 };

export interface MainWindowOptions {
  policy: OriginPolicy;
  /** Absolute path of the built preload script. */
  preloadPath: string;
  state: WindowStateStore;
  /** Work areas of the connected displays, for validating the saved position. */
  workAreas: readonly Rectangle[];
  logger: Logger;
}

export function createMainWindow(options: MainWindowOptions): BrowserWindow {
  const { logger, state } = options;
  const bounds = resolveInitialBounds(state.read().bounds, options.workAreas, WINDOW_SIZE);

  const window = new BrowserWindow({
    ...bounds,
    minWidth: WINDOW_SIZE.minWidth,
    minHeight: WINDOW_SIZE.minHeight,
    title: "Omega Code",
    titleBarStyle: "hiddenInset",
    trafficLightPosition: { x: 16, y: 16 },
    // The sidebar is translucent over this material. A fully transparent background colour
    // lets it show through; an opaque one would paint over it. There is no white flash to
    // avoid: until the page paints, the window shows the material, which already follows
    // the light or dark appearance.
    vibrancy: "sidebar",
    backgroundColor: "#00000000",
    show: false,
    webPreferences: {
      preload: options.preloadPath,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false,
      webviewTag: false,
    },
  });

  window.once("ready-to-show", () => {
    window.show();
    logger.info("window shown");
  });

  const saveBounds = (): void => {
    // Full screen and minimised are states, not places: remember where the window lives.
    if (!window.isDestroyed() && !window.isFullScreen() && !window.isMinimized()) {
      state.update({ bounds: window.getNormalBounds() });
    }
  };
  window.on("resized", saveBounds);
  window.on("moved", saveBounds);
  window.on("close", saveBounds);

  const contents = window.webContents;
  contents.on("did-fail-load", (_event, code, description, _url, isMainFrame) => {
    if (isMainFrame) {
      logger.error("window failed to load", { code, description });
      // Never leave the app running with no visible window.
      if (!window.isDestroyed() && !window.isVisible()) {
        window.show();
      }
    }
  });
  contents.on("render-process-gone", (_event, details) => {
    logger.error("renderer process gone", { reason: details.reason, exitCode: details.exitCode });
  });
  window.on("unresponsive", () => logger.warn("window unresponsive"));
  contents.on("before-input-event", (event, input) => {
    if (isHeldCloseShortcut(input)) {
      event.preventDefault();
    }
  });

  window.loadURL(rendererUrl(options.policy)).catch((error: unknown) => {
    logger.error("window load rejected", error);
  });
  logger.info("window created", { restoredPosition: bounds.x !== undefined });

  return window;
}
