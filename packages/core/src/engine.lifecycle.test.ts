import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import {
  buildEngine,
  createEngineDeps,
  DATABASE_FILE,
  DEFAULT_PROVIDERS,
  SESSION_CLOSE_TIMEOUT_MS,
} from "./engine.ts";
import { createFakeProvider } from "./providers/testing/fake-provider.ts";
import { openStore } from "./store/store.ts";
import { createTestEngine, TEST_APP_INFO, type TestEngine } from "./testing/harness.ts";

const engines: TestEngine[] = [];
const folders: string[] = [];
afterEach(async () => {
  for (const engine of engines.splice(0)) await engine.cleanup();
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function setup(...args: Parameters<typeof createTestEngine>): TestEngine {
  const engine = createTestEngine(...args);
  engines.push(engine);
  return engine;
}

function tempFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), "omega-lifecycle-"));
  folders.push(folder);
  return folder;
}

describe("restart recovery", () => {
  test("work cut off by a crash is settled when the next engine starts on the same database", async () => {
    const path = join(tempFolder(), "omega.db");

    // First run: a turn is in full flight, with a request open, when the process dies.
    const first = createTestEngine({ store: openStore({ path }) });
    const { thread } = await first.thread();
    await first.call["turns.send"]({ threadId: thread.id, text: "do it", attachments: [] });
    await first.settle();
    const session = first.provider.session();
    session.emit({ type: "session.cursor", cursor: "cursor-9" });
    session.emit({ type: "text.delta", key: "m", channel: "assistant", delta: "Half a sent" });
    session.emit({
      type: "tool.started",
      key: "tool",
      toolName: "Bash",
      detail: {
        type: "command",
        command: "sleep 100",
        cwd: null,
        output: "",
        outputTruncated: false,
        exitCode: null,
      },
      parentKey: null,
    });
    session.emit({ type: "tool.output", key: "tool", delta: "partial output" });
    session.emit({
      type: "request.opened",
      requestKey: "r",
      request: { kind: "plan", toolKey: null, plan: "A plan" },
    });
    // Taking a snapshot writes the streamed text through, as the periodic flush would have.
    const before = await first.call["threads.open"]({ threadId: thread.id });
    expect(before.thread.status).toBe("awaiting_input");
    // The crash: no dispose. Only the file handle is released so the next run can open it.
    first.store.close();

    // Second run.
    const second = setup({ store: openStore({ path }) });
    await second.settle();
    const bootstrap = await second.call["app.bootstrap"]({});
    expect(bootstrap.threads).toMatchObject([{ id: thread.id, status: "idle" }]);

    const after = await second.call["threads.open"]({ threadId: thread.id });
    expect(after.seq).toBe(0);
    expect(after.pendingRequests).toEqual([]);
    expect(after.turns).toMatchObject([
      { id: before.turns[0]?.id, status: "interrupted", completedAt: second.time.now() },
    ]);
    expect(after.items).toMatchObject([
      { kind: "user_message", text: "do it" },
      { kind: "assistant_message", text: "Half a sent", streaming: false },
      {
        kind: "tool_call",
        status: "failed",
        error: "Interrupted",
        completedAt: second.time.now(),
        detail: { output: "partial output" },
      },
      // The turn says why it stops where it does.
      {
        kind: "notice",
        level: "info",
        code: "interrupted",
        text: "This turn was interrupted when the app closed.",
        turnId: before.turns[0]?.id,
        createdAt: second.time.now(),
      },
    ]);
    // Said once: a third start finds nothing left to recover.
    expect(after.items.map((item) => item.position)).toEqual([0, 1, 2, 3]);

    // The conversation picks up where the provider left it.
    await second.call["turns.send"]({ threadId: thread.id, text: "carry on", attachments: [] });
    await second.settle();
    expect(second.provider.session().options.resumeCursor).toBe("cursor-9");
    const resumed = await second.call["threads.open"]({ threadId: thread.id });
    expect(resumed.items.map((item) => item.position)).toEqual([0, 1, 2, 3, 4]);
    expect(resumed.thread.title).toBe("do it");
  });

  test("a clean store needs no recovery and settled work is left alone", async () => {
    const path = join(tempFolder(), "omega.db");
    const first = createTestEngine({ store: openStore({ path }) });
    const { thread } = await first.thread();
    await first.call["turns.send"]({ threadId: thread.id, text: "hi", attachments: [] });
    await first.settle();
    first.provider.session().finish({ status: "failed", error: "Nope.", cause: "provider_error" });
    const before = await first.call["threads.open"]({ threadId: thread.id });
    await first.cleanup();

    const second = setup({ store: openStore({ path }) });
    const after = await second.call["threads.open"]({ threadId: thread.id });
    // A thread in `error` stays in `error`: nothing was running.
    expect(after).toEqual({ ...before, seq: 0 });
  });
});

describe("dispose", () => {
  test("ends running turns, closes sessions and terminals, and can be called twice", async () => {
    const path = join(tempFolder(), "omega.db");
    const t = createTestEngine({ store: openStore({ path }) });
    const { thread } = await t.thread();
    await t.call["turns.send"]({ threadId: thread.id, text: "hi", attachments: [] });
    await t.settle();
    await t.call["terminal.open"]({ threadId: thread.id, cols: 80, rows: 24 });
    const session = t.provider.session();

    await Promise.all([t.engine.dispose(), t.engine.dispose()]);
    await t.engine.dispose();

    expect(session.closed).toBe(true);
    expect(t.ptys.spawned[0]?.signals).toEqual(["SIGHUP"]);
    // The database is closed…
    expect(() => t.store.projects.list()).toThrow();
    // …and what it holds is already settled: the next start has nothing to recover.
    const reopened = openStore({ path });
    expect(reopened.turns.listRunning()).toEqual([]);
    expect(reopened.threads.listInProgress()).toEqual([]);
    expect(reopened.turns.listByThread(thread.id)).toMatchObject([{ status: "interrupted" }]);
    reopened.close();
    await t.cleanup();
  });

  test("a session that will not close holds up shutdown no longer than the engine's bound", async () => {
    const fake = createFakeProvider();
    const t = setup({
      providers: [
        {
          id: "claude",
          label: "Claude Code",
          create: () => ({
            ...fake.adapter,
            openSession: (options) => ({
              ...fake.adapter.openSession(options),
              close: () => new Promise<void>(() => {}),
            }),
          }),
        },
      ],
    });
    const { thread } = await t.thread();
    await t.call["turns.send"]({ threadId: thread.id, text: "hi", attachments: [] });
    await t.settle();

    let disposed = false;
    const disposing = t.engine.dispose().then(() => {
      disposed = true;
    });
    await t.settle();
    t.time.advance(SESSION_CLOSE_TIMEOUT_MS - 1);
    await t.settle();
    expect(disposed).toBe(false);
    t.time.advance(1);
    await disposing;
    expect(disposed).toBe(true);
    // The shell gives the engine four seconds on quit; this must fit well inside.
    expect(SESSION_CLOSE_TIMEOUT_MS).toBeLessThanOrEqual(3000);
  });
});

describe("createEngine", () => {
  const options = (dataDir: string) => ({
    dataDir,
    appInfo: { ...TEST_APP_INFO, dataDir },
    host: { pickFolder: async () => null, revealInFinder: async () => {} },
    env: { PATH: process.env.PATH ?? "/usr/bin:/bin" },
  });

  test("the real collaborators create the data folder and keep the database on disk", async () => {
    const dataDir = join(tempFolder(), "nested", "Omega Code");
    // Real store, clock, ids and timers; only the provider is a fake, so that no agent
    // binary is started by a unit test.
    const fake = createFakeProvider();
    const engine = buildEngine({
      ...(await createEngineDeps(options(dataDir))),
      providers: [fake.source],
    });
    try {
      const bootstrap = await engine.handlers["app.bootstrap"]({});
      expect(bootstrap.app.dataDir).toBe(dataDir);
      const project = await engine.handlers["projects.add"]({ path: dataDir });
      const thread = await engine.handlers["threads.create"]({ projectId: project.id });
      expect(thread.id).toMatch(/^[0-9a-f-]{36}$/);
      expect(thread.id).not.toBe(project.id);
    } finally {
      await engine.dispose();
    }
    const reopened = openStore({ path: join(dataDir, DATABASE_FILE) });
    expect(reopened.projects.list()).toHaveLength(1);
    expect(reopened.threads.list()).toHaveLength(1);
    reopened.close();
  });

  test("ships Claude Code, and Codex as not yet available", () => {
    expect(DEFAULT_PROVIDERS.map((source) => source.id)).toEqual(["claude", "codex"]);
    expect(DEFAULT_PROVIDERS[1]).toEqual({
      id: "codex",
      label: "Codex",
      unavailable: "Codex support is coming in a later version.",
    });
  });
});
