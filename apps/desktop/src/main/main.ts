/**
 * Composes the shell around the engine and owns the app lifecycle. Loaded by index.ts, once
 * the network guard is in place.
 *
 * Deliberately absent: Electron's updater, its crash reporter, any analytics. The app makes
 * no network request of its own; see network-guard.ts, security.ts and privacy-switches.ts
 * for what enforces that at runtime, and `pnpm check:egress` for the early warning in the
 * source.
 */
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { join } from "node:path";
import type { EngineEvent } from "@omegacode/contracts";
import { createEngine, type Engine } from "@omegacode/core";
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeTheme,
  type OpenDialogOptions,
  protocol,
  screen,
  session,
  shell,
} from "electron";
import { createFatalHandler } from "./fatal.ts";
import { createFileLogger, LOG_FILE, type Logger, withPrefix } from "./logger.ts";
import { buildMenuTemplate, sendSettingsShortcut } from "./menu.ts";
import type { NetworkGuard } from "./network-guard.ts";
import { createOriginPolicy, type OriginPolicy } from "./origin-policy.ts";
import { applyPrivacySwitches } from "./privacy-switches.ts";
import {
  createEventFanout,
  createFailedDispatcher,
  createRpcDispatcher,
  registerRpc,
} from "./rpc.ts";
import {
  guardAllWebContents,
  hardenAllSessions,
  hardenResolver,
  hardenSession,
  registerAppScheme,
  serveRenderer,
} from "./security.ts";
import { type Env, loginShellCandidates, resolveShellEnv } from "./shell-env.ts";
import { fsProbe, runShell } from "./shell-probe.ts";
import { createQuitHandler } from "./shutdown.ts";
import { createMainWindow } from "./window.ts";
import { createWindowStateStore, type WindowStateStore } from "./window-state.ts";

const APP_NAME = "Omega Code";
/** Quitting waits this long for agents, terminals and the database to shut down. */
const DISPOSE_TIMEOUT_MS = 4000;

type EngineStart = { ok: true; engine: Engine } | { ok: false; reason: string };

export interface Boot {
  /** Already installed by the entry module; this module only gives it somewhere to report. */
  networkGuard: NetworkGuard;
  /** Directory of the built entry module (`out/main`); the renderer and preload sit beside it. */
  mainDir: string;
}

/**
 * Starts the app. Everything up to the first `await` is synchronous on purpose: Electron
 * emits `ready` as soon as the entry module has been evaluated, and switches and schemes
 * cannot be registered after it.
 */
export function start(boot: Boot): void {
  app.setName(APP_NAME);

  const policy = createOriginPolicy({
    isPackaged: app.isPackaged,
    devServerUrl: process.env.ELECTRON_RENDERER_URL,
  });
  applyPrivacySwitches(app.commandLine, policy);
  registerAppScheme(protocol);

  if (app.requestSingleInstanceLock()) {
    void run(boot, policy);
  } else {
    app.quit();
  }
}

// ── Composition ──────────────────────────────────────────────────────────────

function ownEnv(): Env {
  const defined = (entry: [string, string | undefined]): entry is [string, string] =>
    entry[1] !== undefined;
  return Object.fromEntries(Object.entries(process.env).filter(defined));
}

function accountShell(): string | undefined {
  try {
    return userInfo().shell ?? undefined;
  } catch {
    return undefined;
  }
}

function openWindowStateStore(dataDir: string, logger: Logger): WindowStateStore {
  const file = join(dataDir, "window-state.json");
  return createWindowStateStore(
    {
      readText() {
        try {
          return readFileSync(file, "utf8");
        } catch {
          return null;
        }
      },
      writeText(text) {
        mkdirSync(dataDir, { recursive: true });
        writeFileSync(file, text);
      },
    },
    (error) => logger.warn("could not save window state", error),
  );
}

async function pickFolder(): Promise<string | null> {
  const options: OpenDialogOptions = { properties: ["openDirectory", "createDirectory"] };
  const parent = BrowserWindow.getFocusedWindow();
  const result =
    parent === null
      ? await dialog.showOpenDialog(options)
      : await dialog.showOpenDialog(parent, options);
  return result.canceled ? null : (result.filePaths[0] ?? null);
}

async function startEngine(dataDir: string, logger: Logger): Promise<EngineStart> {
  try {
    const baseEnv = ownEnv();
    const shellEnv = await resolveShellEnv({
      baseEnv,
      homeDir: homedir(),
      shells: loginShellCandidates(baseEnv.SHELL, accountShell()),
      token: randomUUID().replaceAll("-", ""),
      run: runShell,
      fs: fsProbe,
    });
    // Names and values stay out of the log: the environment holds credentials.
    logger.info("shell environment resolved", {
      source: shellEnv.source,
      shell: shellEnv.shell,
      pathEntries: (shellEnv.env.PATH ?? "").split(":").length,
      failures: shellEnv.failures,
    });

    const engine = await createEngine({
      dataDir,
      appInfo: {
        name: APP_NAME,
        version: app.getVersion(),
        platform: process.platform,
        arch: process.arch,
        dataDir,
        electronVersion: process.versions.electron ?? null,
      },
      host: {
        pickFolder,
        async revealInFinder(path) {
          shell.showItemInFolder(path);
        },
      },
      env: shellEnv.env,
      log: withPrefix(logger, "engine"),
    });
    logger.info("engine started");
    return { ok: true, engine };
  } catch (error) {
    logger.error("engine failed to start", error);
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
}

async function run(boot: Boot, policy: OriginPolicy): Promise<void> {
  const dataDir = app.getPath("userData");
  const logDir = join(dataDir, "logs");
  const isDevelopment = !app.isPackaged;
  const logger = createFileLogger({
    dir: logDir,
    debug: isDevelopment,
    ...(isDevelopment ? { mirror: (line: string) => process.stdout.write(line) } : {}),
  });
  boot.networkGuard.reportTo((refusal) => logger.error("network attempt refused", refusal));

  let quitRequested = false;
  const onFatal = createFatalHandler({
    logger,
    logFile: join(logDir, LOG_FILE),
    isQuitting: () => quitRequested,
    showError: (title, detail) => dialog.showErrorBox(title, detail),
    quit: () => app.quit(),
  });
  process.on("uncaughtException", (error) => onFatal("uncaught exception", error));
  process.on("unhandledRejection", (reason) => onFatal("unhandled rejection", reason));
  logger.info("starting", {
    version: app.getVersion(),
    electron: process.versions.electron,
    packaged: app.isPackaged,
    devServer: policy.devServer !== null,
  });

  const windowState = openWindowStateStore(dataDir, logger);
  // Native surfaces (the sidebar material, menus, dialogs) follow this, and so does the
  // page's `prefers-color-scheme`. Set from the remembered value before any window exists.
  nativeTheme.themeSource = windowState.read().theme;

  hardenAllSessions(app, policy, logger);
  guardAllWebContents(app, { policy, shell, logger, now: () => performance.now() });

  // The engine starts in parallel with the window; RPC calls made before it is up wait.
  const engineStart = startEngine(dataDir, logger);
  registerRpc({
    ipcMain,
    dispatcher: engineStart.then((start) =>
      start.ok
        ? createRpcDispatcher(start.engine.handlers, { validateResults: isDevelopment, logger })
        : createFailedDispatcher(start.reason),
    ),
    policy,
    logger,
  });

  const sendToWindows = createEventFanout(() =>
    BrowserWindow.getAllWindows().map((window) => window.webContents),
  );
  const onEngineEvent = (event: EngineEvent): void => {
    if (event.type === "settings.changed" && event.settings.theme !== windowState.read().theme) {
      nativeTheme.themeSource = event.settings.theme;
      windowState.update({ theme: event.settings.theme });
    }
    sendToWindows(event);
  };
  void engineStart.then((start) => {
    if (start.ok) {
      start.engine.subscribe(onEngineEvent);
    }
  });

  const onBeforeQuit = createQuitHandler({
    async dispose() {
      const start = await engineStart;
      if (start.ok) {
        await start.engine.dispose();
      }
    },
    timeoutMs: DISPOSE_TIMEOUT_MS,
    // On a later tick, never from inside the `before-quit` dispatch: when disposal settles
    // at once, a nested quit is undone as the outer, cancelled one returns, and the app
    // would close its window but keep running.
    quit: () => setImmediate(() => app.quit()),
    log: logger,
  });
  app.on("before-quit", (event) => {
    quitRequested = true;
    onBeforeQuit(event);
  });

  // A Mac app stays in the Dock when its last window closes; agents keep running.
  // Without a listener Electron would quit instead.
  app.on("window-all-closed", () => {});

  await app.whenReady();

  hardenResolver(app);
  // Also reached through `session-created`; said outright because this is the session the
  // window uses, and the handlers simply replace themselves.
  hardenSession(session.defaultSession, policy, logger);
  if (policy.devServer === null) {
    serveRenderer(protocol, { root: join(boot.mainDir, "../renderer"), policy });
  }

  const openWindow = (): BrowserWindow =>
    createMainWindow({
      policy,
      preloadPath: join(boot.mainDir, "../preload/index.cjs"),
      state: windowState,
      workAreas: screen.getAllDisplays().map((display) => display.workArea),
      logger,
    });
  /** Brings the window to the front, creating it if needed. Null when it had to be created. */
  const focusWindow = (): BrowserWindow | null => {
    const [existing] = BrowserWindow.getAllWindows();
    if (existing === undefined) {
      openWindow();
      return null;
    }
    if (existing.isMinimized()) {
      existing.restore();
    }
    existing.show();
    existing.focus();
    return existing;
  };

  app.setAboutPanelOptions({ applicationName: APP_NAME, applicationVersion: app.getVersion() });
  Menu.setApplicationMenu(
    Menu.buildFromTemplate(
      buildMenuTemplate({
        appName: APP_NAME,
        isDevelopment,
        onSettings() {
          // A window that had to be created is still loading and cannot take the key yet.
          const window = focusWindow();
          if (window !== null) {
            sendSettingsShortcut(window.webContents);
          }
        },
      }),
    ),
  );

  app.on("second-instance", focusWindow);
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      openWindow();
    }
  });

  openWindow();
}
