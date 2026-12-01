import { symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_SETTINGS, ProjectId, RequestId, TerminalId, ThreadId } from "@omegacode/contracts";
import { afterEach, describe, expect, test } from "vitest";
import { CHECKING_PROBLEM } from "./providers/registry.ts";
import { READY_INFO } from "./providers/testing/fake-provider.ts";
import { createTestEngine, TEST_APP_INFO, type TestEngine } from "./testing/harness.ts";

const engines: TestEngine[] = [];
afterEach(async () => {
  for (const engine of engines.splice(0)) await engine.cleanup();
});

function setup(...args: Parameters<typeof createTestEngine>): TestEngine {
  const engine = createTestEngine(...args);
  engines.push(engine);
  return engine;
}

describe("bootstrap and providers", () => {
  test("an empty store bootstraps with defaults, before any probe has answered", async () => {
    const { call } = setup();
    expect(await call["app.bootstrap"]({})).toEqual({
      app: TEST_APP_INFO,
      settings: DEFAULT_SETTINGS,
      projects: [],
      threads: [],
      providers: [expect.objectContaining({ id: "claude", problem: CHECKING_PROBLEM })],
    });
  });

  test("the startup probe announces itself and shows up in the next bootstrap", async () => {
    const { call, events, settle } = setup();
    await settle();
    expect(events).toEqual([{ type: "providers.changed", providers: [READY_INFO] }]);
    expect((await call["app.bootstrap"]({})).providers).toEqual([READY_INFO]);
  });

  test("a provider whose adapter cannot even be built is a problem, not a crash", async () => {
    const { call, settle } = setup({
      providers: [
        {
          id: "claude",
          label: "Claude Code",
          create: () => {
            throw new Error("Claude adapter not implemented yet");
          },
        },
        { id: "codex", label: "Codex", unavailable: "Codex support is coming in a later version." },
      ],
    });
    await settle();
    expect((await call["app.bootstrap"]({})).providers).toMatchObject([
      { id: "claude", available: false, problem: "Claude adapter not implemented yet" },
      { id: "codex", available: false, problem: "Codex support is coming in a later version." },
    ]);
  });

  test("providers.refresh probes again and returns the new state", async () => {
    const { call, provider, settle } = setup();
    await settle();
    provider.info = { ...READY_INFO, auth: "signed_out" };
    expect(await call["providers.refresh"]({})).toEqual([{ ...READY_INFO, auth: "signed_out" }]);
    expect(provider.probes).toHaveLength(2);
  });
});

describe("settings", () => {
  test("update merges, persists and announces", async () => {
    const { call, events, store, settle } = setup();
    await settle();
    const updated = await call["settings.update"]({ theme: "dark", fontScale: 1 });
    expect(updated).toEqual({ ...DEFAULT_SETTINGS, theme: "dark", fontScale: 1 });
    expect(store.settings.get()).toEqual(updated);
    expect(events.at(-1)).toEqual({ type: "settings.changed", settings: updated });
    expect((await call["app.bootstrap"]({})).settings).toEqual(updated);
  });

  test("a result that is not a valid Settings is refused and nothing changes", async () => {
    const { call, store } = setup();
    await expect(call["settings.update"]({ fontScale: 5 })).rejects.toMatchObject({
      code: "invalid_params",
    });
    expect(store.settings.get()).toEqual(DEFAULT_SETTINGS);
  });

  test("changing a provider's binary path probes again with it", async () => {
    const { call, provider, settle } = setup();
    await settle();
    await call["settings.update"]({
      providers: {
        ...DEFAULT_SETTINGS.providers,
        claude: { binaryPath: "/opt/bin/claude", defaultModel: null },
      },
    });
    await settle();
    expect(provider.probes.map((probe) => probe.binaryPath)).toEqual([null, "/opt/bin/claude"]);
  });
});

describe("projects", () => {
  test("add names the project after its folder and announces it", async () => {
    const { call, events, folder, time } = setup();
    const path = folder();
    const project = await call["projects.add"]({ path: `${path}/` });
    expect(project).toEqual({
      id: expect.any(String),
      name: path.split("/").at(-1),
      path,
      createdAt: time.now(),
      lastOpenedAt: time.now(),
    });
    expect(events).toContainEqual({ type: "project.upserted", project });
    expect((await call["app.bootstrap"]({})).projects).toEqual([project]);
  });

  test("add refuses what is not a folder, and a folder that is already a project", async () => {
    const { call, folder } = setup();
    const path = folder();
    writeFileSync(join(path, "file.txt"), "");
    await expect(call["projects.add"]({ path: join(path, "missing") })).rejects.toMatchObject({
      code: "conflict",
    });
    await expect(call["projects.add"]({ path: join(path, "file.txt") })).rejects.toMatchObject({
      code: "conflict",
    });
    await call["projects.add"]({ path });
    await expect(call["projects.add"]({ path })).rejects.toMatchObject({ code: "conflict" });
  });

  test("rename changes the name only", async () => {
    const { call, thread } = setup();
    const { project } = await thread();
    const renamed = await call["projects.rename"]({ projectId: project.id, name: "Side quest" });
    expect(renamed).toEqual({ ...project, name: "Side quest", lastOpenedAt: expect.any(Number) });
  });

  test("remove takes the project's threads, turns and items with it and stops what was running", async () => {
    const t = setup();
    const { project, thread } = await t.thread();
    const other = await t.call["threads.create"]({ projectId: project.id });
    await t.call["turns.send"]({ threadId: thread.id, text: "hello", attachments: [] });
    await t.settle();
    t.provider.session().emit({ type: "text.delta", key: "m1", channel: "assistant", delta: "hi" });
    await t.call["terminal.open"]({ threadId: thread.id, cols: 80, rows: 24 });

    await t.call["projects.remove"]({ projectId: project.id });

    expect(t.provider.session().closed).toBe(true);
    expect(t.ptys.spawned[0]?.signals).toEqual(["SIGHUP"]);
    expect(t.events.slice(-3)).toEqual([
      { type: "thread.removed", threadId: thread.id },
      { type: "thread.removed", threadId: other.id },
      { type: "project.removed", projectId: project.id },
    ]);
    expect(await t.call["app.bootstrap"]({})).toMatchObject({ projects: [], threads: [] });
    expect(t.store.items.listByThread(thread.id)).toEqual([]);
    expect(t.store.turns.listByThread(thread.id)).toEqual([]);
    await expect(t.call["threads.open"]({ threadId: thread.id })).rejects.toMatchObject({
      code: "not_found",
    });
  });
});

describe("threads", () => {
  test("create uses the settings for whatever is left out", async () => {
    const { call, thread, time } = setup();
    await call["settings.update"]({
      defaultPermissionMode: "accept_edits",
      providers: {
        ...DEFAULT_SETTINGS.providers,
        claude: { binaryPath: null, defaultModel: "big-model" },
      },
    });
    const { project, thread: created } = await thread();
    expect(created).toEqual({
      id: expect.any(String),
      projectId: project.id,
      title: "New thread",
      provider: "claude",
      model: "big-model",
      effort: null,
      permissionMode: "accept_edits",
      status: "idle",
      unread: false,
      cwd: project.path,
      createdAt: time.now(),
      updatedAt: time.now(),
      archivedAt: null,
    });

    const explicit = await call["threads.create"]({
      projectId: project.id,
      model: null,
      effort: "high",
      permissionMode: "plan",
    });
    expect(explicit).toMatchObject({ model: null, effort: "high", permissionMode: "plan" });
  });

  test("bootstrap lists archived threads too", async () => {
    const { call, thread } = setup();
    const { thread: created } = await thread();
    const archived = await call["threads.update"]({ threadId: created.id, archived: true });
    expect(archived.archivedAt).not.toBeNull();
    expect((await call["app.bootstrap"]({})).threads).toEqual([archived]);
    const restored = await call["threads.update"]({ threadId: created.id, archived: false });
    expect(restored.archivedAt).toBeNull();
  });

  test("update renames and announces; an unchanged update announces nothing", async () => {
    const { call, thread, events } = setup();
    const { thread: created } = await thread();
    const renamed = await call["threads.update"]({ threadId: created.id, title: "Auth work" });
    expect(renamed.title).toBe("Auth work");
    expect(events.at(-1)).toEqual({ type: "thread.upserted", thread: renamed });
    const count = events.length;
    await call["threads.update"]({ threadId: created.id, title: "Auth work" });
    expect(events).toHaveLength(count);
  });

  test("remove deletes the thread and announces it", async () => {
    const { call, thread, events } = setup();
    const { thread: created } = await thread();
    await call["threads.remove"]({ threadId: created.id });
    expect(events.at(-1)).toEqual({ type: "thread.removed", threadId: created.id });
    expect((await call["app.bootstrap"]({})).threads).toEqual([]);
  });
});

describe("host and editor", () => {
  test("pickFolder goes to the host; revealInFinder too, for a path inside a project", async () => {
    const { call, host, thread } = setup();
    expect(await call["app.pickFolder"]({})).toBeNull();
    host.picked = "/Users/tester/code";
    expect(await call["app.pickFolder"]({})).toBe("/Users/tester/code");

    const { project } = await thread();
    writeFileSync(join(project.path, "a.ts"), "");
    await call["app.revealInFinder"]({ path: join(project.path, "a.ts") });
    await call["app.revealInFinder"]({ path: project.path });
    expect(host.revealed).toEqual([join(project.path, "a.ts"), project.path]);
  });

  test("openInEditor runs the configured editor as an argv, without the host-only variable", async () => {
    const { call, runner, thread } = setup();
    const { project } = await thread();
    const file = join(project.path, "a file.ts");
    writeFileSync(file, "");
    await call["app.openInEditor"]({ path: file, line: 4 });
    await call["settings.update"]({ editorCommand: "code" });
    await call["app.openInEditor"]({ path: file, line: 4 });
    expect(runner.launched.map(({ command, args }) => ({ command, args }))).toEqual([
      // No editor configured: opened as text, never dispatched on the file's type.
      { command: "/usr/bin/open", args: ["-t", file] },
      { command: "code", args: ["--goto", `${file}:4`] },
    ]);
    expect(runner.launched[0]?.env).toEqual({ PATH: "/usr/bin:/bin", HOME: "/Users/tester" });
  });

  test("openInEditor and revealInFinder refuse anything outside the projects", async () => {
    const { call, runner, host, thread, folder } = setup();
    const { project } = await thread();
    const outside = folder();
    writeFileSync(join(outside, "evil.command"), "#!/bin/sh\n");
    // A link inside the project is still a way out of it.
    symlinkSync(join(outside, "evil.command"), join(project.path, "notes.txt"));
    symlinkSync(outside, join(project.path, "vendor"));

    const refused = [
      join(outside, "evil.command"),
      join(project.path, "notes.txt"),
      join(project.path, "vendor", "evil.command"),
      join(project.path, "..", outside.split("/").at(-1) ?? "", "evil.command"),
      `${project.path}-sibling/a.ts`,
      join(project.path, "missing.ts"),
      "/Applications/Calculator.app",
    ];
    for (const path of refused) {
      await expect(call["app.openInEditor"]({ path }), path).rejects.toMatchObject({
        code: "invalid_params",
      });
      await expect(call["app.revealInFinder"]({ path }), path).rejects.toMatchObject({
        code: "invalid_params",
      });
    }
    expect(runner.launched).toEqual([]);
    expect(host.revealed).toEqual([]);
  });

  test("openInEditor reports an editor that cannot be started, and relative paths", async () => {
    const { call, runner, thread } = setup();
    const { project } = await thread();
    writeFileSync(join(project.path, "a.ts"), "");
    runner.failNextLaunch = true;
    await expect(
      call["app.openInEditor"]({ path: join(project.path, "a.ts") }),
    ).rejects.toMatchObject({ code: "conflict" });
    await expect(call["app.openInEditor"]({ path: "a.ts" })).rejects.toMatchObject({
      code: "invalid_params",
    });
  });
});

describe("unknown ids", () => {
  test("every handler that takes an id answers not_found for one it does not know", async () => {
    const { call } = setup();
    const projectId = ProjectId.parse("no-project");
    const threadId = ThreadId.parse("no-thread");
    const terminalId = TerminalId.parse("no-terminal");
    const requestId = RequestId.parse("no-request");
    const attempts: Record<string, () => unknown> = {
      "projects.rename": () => call["projects.rename"]({ projectId, name: "x" }),
      "projects.remove": () => call["projects.remove"]({ projectId }),
      "threads.create": () => call["threads.create"]({ projectId }),
      "threads.open": () => call["threads.open"]({ threadId }),
      "threads.update": () => call["threads.update"]({ threadId, title: "x" }),
      "threads.remove": () => call["threads.remove"]({ threadId }),
      "turns.send": () => call["turns.send"]({ threadId, text: "x", attachments: [] }),
      "turns.interrupt": () => call["turns.interrupt"]({ threadId }),
      "requests.respond": () =>
        call["requests.respond"]({
          requestId,
          response: { kind: "approval", decision: "deny", feedback: null },
        }),
      "git.status": () => call["git.status"]({ threadId }),
      "git.diff": () => call["git.diff"]({ threadId }),
      "files.search": () => call["files.search"]({ threadId, query: "x", limit: 5 }),
      "terminal.open": () => call["terminal.open"]({ threadId, cols: 80, rows: 24 }),
      "terminal.write": () => call["terminal.write"]({ terminalId, data: "x" }),
      "terminal.resize": () => call["terminal.resize"]({ terminalId, cols: 80, rows: 24 }),
      "terminal.close": () => call["terminal.close"]({ terminalId }),
    };
    for (const [method, attempt] of Object.entries(attempts)) {
      // `async` so that handlers that throw synchronously are caught the same way.
      await expect((async () => attempt())(), method).rejects.toMatchObject({
        name: "EngineError",
        code: "not_found",
      });
    }
  });
});

describe("workspace", () => {
  test("git and file search work on the thread's folder", async () => {
    const { call, thread } = setup();
    const { project, thread: created } = await thread();
    writeFileSync(join(project.path, "notes.md"), "");
    writeFileSync(join(project.path, "main.ts"), "");
    // The fake process runner answers like git outside a repository.
    expect(await call["git.status"]({ threadId: created.id })).toEqual({
      isRepository: false,
      branch: null,
      files: [],
    });
    expect(await call["git.diff"]({ threadId: created.id })).toBe("");
    expect(await call["files.search"]({ threadId: created.id, query: "note", limit: 5 })).toEqual([
      "notes.md",
    ]);
  });

  test("a terminal opens in the thread's folder and streams over the event channel", async () => {
    const { call, thread, ptys, events, time } = setup();
    const { project, thread: created } = await thread();
    const { terminalId } = await call["terminal.open"]({
      threadId: created.id,
      cols: 90,
      rows: 30,
    });
    expect(ptys.spawned[0]?.options).toMatchObject({ cwd: project.path, cols: 90, rows: 30 });
    expect(ptys.spawned[0]?.options.env).not.toHaveProperty("ELECTRON_RUN_AS_NODE");

    await call["terminal.write"]({ terminalId, data: "echo hi\r" });
    ptys.spawned[0]?.print("hi\r\n");
    time.advance(10);
    expect(events.at(-1)).toEqual({ type: "terminal.data", terminalId, data: "hi\r\n" });

    await call["threads.remove"]({ threadId: created.id });
    expect(ptys.spawned[0]?.signals).toEqual(["SIGHUP"]);
  });
});
