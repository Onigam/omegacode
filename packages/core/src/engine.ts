/**
 * Composition root. `createEngine` builds the real collaborators; `buildEngine` wires any
 * set of them, which is how the tests run the whole engine in memory.
 */
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { AppInfo } from "@omegacode/contracts";
import type { CreateEngine, Engine, EngineHost, EngineOptions } from "./api.ts";
import {
  type Clock,
  type IdGenerator,
  randomIds,
  systemClock,
  systemTimers,
  type Timers,
} from "./deps.ts";
import { createEventBus, errorMessage } from "./event-bus.ts";
import { createFileSearch } from "./files/file-search.ts";
import { createGitService } from "./git/git-service.ts";
import { createHandlers } from "./handlers/index.ts";
import { createIdFactory } from "./ids.ts";
import { type Logger, silentLogger } from "./logger.ts";
import { createNodeProcessRunner, type ProcessRunner } from "./process/process-runner.ts";
import { createClaudeAdapter } from "./providers/claude/index.ts";
import { createProviderRegistry, type ProviderSource } from "./providers/registry.ts";
import { openStore, type Store } from "./store/store.ts";
import { createNodePtyFactory } from "./terminal/node-pty-factory.ts";
import type { PtyFactory } from "./terminal/pty.ts";
import { createTerminalService } from "./terminal/terminal-service.ts";
import { recoverInterruptedWork } from "./threads/recovery.ts";
import { createThreadManager } from "./threads/thread-manager.ts";
import { createThreadWriter } from "./threads/thread-writer.ts";

export interface EngineDeps {
  appInfo: AppInfo;
  host: EngineHost;
  /** The host environment for child processes. */
  env: Record<string, string>;
  /** Closed by `dispose()`. */
  store: Store;
  clock: Clock;
  ids: IdGenerator;
  timers: Timers;
  processRunner: ProcessRunner;
  ptyFactory: PtyFactory;
  providers: readonly ProviderSource[];
  log: Logger;
}

export const DATABASE_FILE = "omega.db";

/**
 * How long `dispose()` waits for agent processes to stop before closing the database anyway.
 * The budgets nest: an adapter closes a session, killing what will not go, in less than this
 * (Claude: `CLOSE_BUDGET_MS`); and this is less than the shell waits for the engine when the
 * app quits (four seconds), so the database is closed properly on every ordinary quit.
 */
export const SESSION_CLOSE_TIMEOUT_MS = 3000;

export const DEFAULT_PROVIDERS: readonly ProviderSource[] = [
  { id: "claude", label: "Claude Code", create: createClaudeAdapter },
  { id: "codex", label: "Codex", unavailable: "Codex support is coming in a later version." },
];

export function buildEngine(deps: EngineDeps): Engine {
  const { store, clock, timers, log, env } = deps;
  const ids = createIdFactory(deps.ids);
  const bus = createEventBus(log);

  // Before anything can observe the store: whatever a previous run left mid-turn is settled.
  recoverInterruptedWork({ store, clock, ids, log });

  const providers = createProviderRegistry({
    sources: deps.providers,
    settings: store.settings,
    env,
    bus,
    timers,
    log,
  });
  const threads = createThreadWriter({ store, bus, clock });
  const runtimes = createThreadManager({
    store,
    bus,
    threads,
    providers,
    clock,
    timers,
    ids,
    log,
    env,
  });
  const git = createGitService({ runner: deps.processRunner, env, log });
  const files = createFileSearch({ listRepositoryFiles: git.listFiles, clock });
  const terminals = createTerminalService({
    ptyFactory: deps.ptyFactory,
    bus,
    timers,
    ids,
    env,
    log,
  });

  const handlers = createHandlers({
    appInfo: deps.appInfo,
    host: deps.host,
    env,
    store,
    bus,
    clock,
    ids,
    log,
    processRunner: deps.processRunner,
    providers,
    threads,
    runtimes,
    git,
    files,
    terminals,
  });

  // Not awaited: the UI paints from `app.bootstrap` at once and hears `providers.changed`.
  void providers.refresh();

  async function shutDown(): Promise<void> {
    providers.dispose();
    try {
      await Promise.all([runtimes.disposeAll(SESSION_CLOSE_TIMEOUT_MS), terminals.dispose()]);
    } catch (error) {
      log.error("engine did not shut down cleanly", { error: errorMessage(error) });
    } finally {
      store.close();
    }
  }

  let disposal: Promise<void> | null = null;
  return {
    handlers,
    subscribe: (listener) => bus.subscribe(listener),
    dispose() {
      disposal ??= shutDown();
      return disposal;
    },
  };
}

/** The real collaborators: a database file in `dataDir`, the system clock, real processes. */
export async function createEngineDeps(options: EngineOptions): Promise<EngineDeps> {
  const log = options.log ?? silentLogger;
  await mkdir(options.dataDir, { recursive: true });
  return {
    appInfo: options.appInfo,
    host: options.host,
    env: options.env,
    store: openStore({ path: join(options.dataDir, DATABASE_FILE), log }),
    clock: systemClock,
    ids: randomIds,
    timers: systemTimers,
    processRunner: createNodeProcessRunner(),
    ptyFactory: createNodePtyFactory(log),
    providers: DEFAULT_PROVIDERS,
    log,
  };
}

export const createEngine: CreateEngine = async (options) =>
  buildEngine(await createEngineDeps(options));
