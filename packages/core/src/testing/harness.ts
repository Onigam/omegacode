/**
 * Builds a whole engine in memory for behaviour tests: SQLite in `:memory:`, time that only
 * moves when told, predictable ids, a scripted provider, and fakes for processes and
 * terminals. Tests drive it through `engine.handlers` and `engine.subscribe` only.
 */
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AppInfo,
  EngineEvent,
  isThreadEvent,
  type Project,
  type RpcHandlers,
  type Thread,
  type ThreadEvent,
  type ThreadId,
  type ThreadSnapshot,
  type ThreadStatus,
} from "@omegacode/contracts";
import type { Engine } from "../api.ts";
import { buildEngine, type EngineDeps } from "../engine.ts";
import { silentLogger } from "../logger.ts";
import type { ProcessRunner } from "../process/process-runner.ts";
import { createFakeProvider, type FakeProvider } from "../providers/testing/fake-provider.ts";
import { openStore, type Store } from "../store/store.ts";
import { createFakePtyFactory, type FakePtyFactory } from "./fake-pty.ts";
import { createFakeTime, type FakeTime } from "./fake-time.ts";

export const TEST_APP_INFO: AppInfo = {
  name: "Omega Code",
  version: "0.0.0-test",
  platform: "darwin",
  arch: "arm64",
  dataDir: "/tmp/omega-test",
  electronVersion: null,
};

export interface FakeProcessRunner extends ProcessRunner {
  readonly launched: { command: string; args: string[]; env: Record<string, string> }[];
  /** Makes the next `launch` reject, as for a command that does not exist. */
  failNextLaunch: boolean;
}

/** No real processes: `git` answers "not a repository", launches are recorded. */
export function createFakeProcessRunner(): FakeProcessRunner {
  const runner: FakeProcessRunner = {
    launched: [],
    failNextLaunch: false,
    async run() {
      return { exitCode: 128, stdout: "", stderr: "", timedOut: false, truncated: false };
    },
    async launch(command, args, options) {
      if (runner.failNextLaunch) {
        runner.failNextLaunch = false;
        throw new Error("spawn ENOENT");
      }
      runner.launched.push({ command, args: [...args], env: options.env });
    },
  };
  return runner;
}

export interface TestEngine {
  readonly engine: Engine;
  readonly call: RpcHandlers;
  /** Every event emitted so far, each checked against the contract. */
  readonly events: EngineEvent[];
  readonly time: FakeTime;
  readonly provider: FakeProvider;
  readonly store: Store;
  readonly ptys: FakePtyFactory;
  readonly runner: FakeProcessRunner;
  readonly host: { picked: string | null; revealed: string[] };
  /** A real, empty folder to use as a project. Removed by `cleanup`. */
  folder(): string;
  /** Adds a project and creates a thread in it, with the providers already probed. */
  thread(): Promise<{ project: Project; thread: Thread }>;
  threadEvents(threadId: ThreadId): ThreadEvent[];
  /** Lets promise continuations run (probes, turn hand-off, queued turns). */
  settle(): Promise<void>;
  cleanup(): Promise<void>;
}

export function createTestEngine(overrides: Partial<EngineDeps> = {}): TestEngine {
  const time = createFakeTime();
  const provider = createFakeProvider();
  const store = overrides.store ?? openStore({ path: ":memory:", clock: time });
  const ptys = createFakePtyFactory();
  const runner = createFakeProcessRunner();
  const host: TestEngine["host"] = { picked: null, revealed: [] };
  const folders: string[] = [];
  let nextId = 0;

  const engine = buildEngine({
    appInfo: TEST_APP_INFO,
    host: {
      pickFolder: async () => host.picked,
      revealInFinder: async (path) => {
        host.revealed.push(path);
      },
    },
    env: { PATH: "/usr/bin:/bin", HOME: "/Users/tester", ELECTRON_RUN_AS_NODE: "1" },
    store,
    clock: time,
    timers: time,
    ids: {
      next: () => {
        nextId += 1;
        return `id-${nextId}`;
      },
    },
    processRunner: runner,
    ptyFactory: ptys,
    providers: [provider.source],
    log: silentLogger,
    ...overrides,
  });

  const events: EngineEvent[] = [];
  engine.subscribe((event) => {
    // Throws when the engine emits something the contract does not allow.
    EngineEvent.parse(event);
    events.push(event);
  });

  async function settle(): Promise<void> {
    for (let round = 0; round < 10; round += 1) await Promise.resolve();
  }

  function folder(): string {
    // macOS's temp dir is behind a symlink; the engine stores resolved paths.
    const path = realpathSync(mkdtempSync(join(tmpdir(), "omega-test-")));
    folders.push(path);
    return path;
  }

  return {
    engine,
    call: engine.handlers,
    events,
    time,
    provider,
    store,
    ptys,
    runner,
    host,
    folder,
    settle,
    async thread() {
      await settle();
      const project = await engine.handlers["projects.add"]({ path: folder() });
      const thread = await engine.handlers["threads.create"]({ projectId: project.id });
      return { project, thread };
    },
    threadEvents: (threadId) =>
      events.filter(isThreadEvent).filter((event) => event.threadId === threadId),
    async cleanup() {
      await engine.dispose();
      for (const path of folders) rmSync(path, { recursive: true, force: true });
    },
  };
}

export interface TestThread extends TestEngine {
  readonly threadId: ThreadId;
  /** Sends a message and lets the turn reach the provider. */
  send(text: string): Promise<void>;
  /** Opens the thread, as the UI does when it is selected. */
  snapshot(): Promise<ThreadSnapshot>;
  status(): Promise<ThreadStatus>;
  /** The types of the thread's events so far. */
  types(): string[];
}

/** An engine with one thread, already on screen. */
export async function createTestThread(overrides: Partial<EngineDeps> = {}): Promise<TestThread> {
  const t = createTestEngine(overrides);
  const { thread } = await t.thread();
  const threadId = thread.id;
  const snapshot = async () => t.call["threads.open"]({ threadId });
  await snapshot();
  return {
    ...t,
    threadId,
    snapshot,
    async send(text) {
      await t.call["turns.send"]({ threadId, text, attachments: [] });
      await t.settle();
    },
    status: async () => (await snapshot()).thread.status,
    types: () => t.threadEvents(threadId).map((event) => event.type),
  };
}
