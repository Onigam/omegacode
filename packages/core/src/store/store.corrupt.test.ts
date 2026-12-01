/**
 * Rows the current build cannot read (hand-edited, written by a newer build, damaged) must
 * degrade one row at a time: never a thread that cannot be opened, never an app that cannot
 * start.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  DEFAULT_SETTINGS,
  ItemId,
  type Project,
  ProjectId,
  type Thread,
  ThreadId,
  type TimelineItem,
  type Turn,
  TurnId,
} from "@omegacode/contracts";
import { afterEach, describe, expect, test } from "vitest";
import type { Logger } from "../logger.ts";
import { createTestEngine } from "../testing/harness.ts";
import { openStore, type Store } from "./store.ts";

const closers: (() => void)[] = [];
const folders: string[] = [];
afterEach(() => {
  for (const close of closers.splice(0)) close();
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

interface Warning {
  message: string;
  fields: Record<string, unknown> | undefined;
}

/** A store on disk, a second connection to damage its rows with, and the warnings logged. */
function setup(): { store: Store; raw: DatabaseSync; warnings: Warning[]; path: string } {
  const folder = mkdtempSync(join(tmpdir(), "omega-corrupt-"));
  folders.push(folder);
  const path = join(folder, "test.db");
  const warnings: Warning[] = [];
  const log: Logger = {
    debug() {},
    info() {},
    warn: (message, fields) => warnings.push({ message, fields }),
    error() {},
  };
  const store = openStore({ path, log });
  const raw = new DatabaseSync(path);
  closers.push(
    () => store.close(),
    () => raw.close(),
  );
  return { store, raw, warnings, path };
}

const project: Project = {
  id: ProjectId.parse("p1"),
  name: "demo",
  path: "/tmp/demo",
  createdAt: 1,
  lastOpenedAt: 1,
};
const thread: Thread = {
  id: ThreadId.parse("t1"),
  projectId: project.id,
  title: "New thread",
  provider: "claude",
  model: null,
  effort: null,
  permissionMode: "ask",
  status: "idle",
  unread: false,
  cwd: "/tmp/demo",
  createdAt: 2,
  updatedAt: 3,
  archivedAt: null,
};
const turn: Turn = {
  id: TurnId.parse("u1"),
  threadId: thread.id,
  status: "completed",
  startedAt: 4,
  completedAt: 5,
  usage: null,
  error: null,
};

function message(store: Store, id: string, text: string): TimelineItem {
  const item: TimelineItem = {
    id: ItemId.parse(id),
    threadId: thread.id,
    turnId: turn.id,
    position: store.threads.takePosition(thread.id),
    createdAt: 5,
    kind: "assistant_message",
    text,
    streaming: false,
  };
  store.items.insert(item);
  return item;
}

function seed(store: Store): TimelineItem[] {
  store.projects.insert(project);
  store.threads.insert(thread);
  store.turns.insert(turn);
  return [message(store, "i1", "one"), message(store, "i2", "two"), message(store, "i3", "three")];
}

describe("unreadable rows", () => {
  test("an item that fails validation is shown as a notice in its place; the rest are intact", () => {
    const { store, raw, warnings } = setup();
    const [first, second, third] = seed(store);
    // A tool call whose detail is not a ToolDetail, and a payload that is not JSON at all.
    raw
      .prepare("UPDATE items SET payload_json = ? WHERE id = 'i2'")
      .run(JSON.stringify({ ...second, kind: "tool_call", detail: { a: 1 } }));
    raw.prepare("UPDATE items SET payload_json = '{not json' WHERE id = 'i3'").run();

    const placeholder = {
      threadId: thread.id,
      turnId: turn.id,
      kind: "notice",
      level: "warning",
      code: "generic",
      text: "This step could not be displayed.",
    };
    expect(store.items.listByThread(thread.id)).toEqual([
      first,
      { ...placeholder, id: "i2", position: second?.position, createdAt: 5 },
      { ...placeholder, id: "i3", position: third?.position, createdAt: 0 },
    ]);
    expect(warnings.map((warning) => warning.fields?.id)).toEqual(["i2", "i3"]);
    // Nothing is rewritten: a later build may be able to read the row.
    expect(store.items.get(ItemId.parse("i2"))).toBeNull();
    expect(store.items.listUnsettled(thread.id)).toEqual([]);
    expect(raw.prepare("SELECT payload_json FROM items WHERE id = 'i3'").get()).toEqual({
      payload_json: "{not json",
    });
  });

  test("an unreadable thread, project or turn row is skipped and logged, not thrown", () => {
    const { store, raw, warnings } = setup();
    seed(store);
    store.projects.insert({ ...project, id: ProjectId.parse("p2"), path: "/tmp/other" });
    store.threads.insert({ ...thread, id: ThreadId.parse("t2") });
    store.turns.insert({ ...turn, id: TurnId.parse("u2") });
    raw.prepare("UPDATE threads SET permission_mode = 'yolo' WHERE id = 't1'").run();
    raw.prepare("UPDATE projects SET created_at = -5 WHERE id = 'p2'").run();
    raw.prepare("UPDATE turns SET status = 'exploded' WHERE id = 'u2'").run();
    raw.prepare("UPDATE turns SET usage_json = '{broken' WHERE id = 'u1'").run();

    expect(store.threads.list().map((entry) => entry.id)).toEqual(["t2"]);
    expect(store.threads.listByProject(project.id).map((entry) => entry.id)).toEqual(["t2"]);
    expect(store.threads.get(thread.id)).toBeNull();
    expect(store.projects.list().map((entry) => entry.id)).toEqual(["p1"]);
    expect(store.projects.get(ProjectId.parse("p2"))).toBeNull();
    // A turn whose usage cannot be read keeps everything else.
    expect(store.turns.listByThread(thread.id)).toEqual([turn]);
    expect(store.turns.get(TurnId.parse("u2"))).toBeNull();
    expect(warnings.map((warning) => warning.fields?.id)).toEqual(
      expect.arrayContaining(["t1", "p2", "u2"]),
    );
  });

  test("the app starts and the other threads open with damaged rows in the database", async () => {
    const { store, raw, path } = setup();
    const items = seed(store);
    // The thread was mid-turn when the app died, so start-up recovery goes through its items.
    store.threads.update({ ...thread, status: "running" });
    store.turns.update({ ...turn, status: "running", completedAt: null });
    store.threads.insert({ ...thread, id: ThreadId.parse("t2"), status: "running" });
    raw.prepare("UPDATE items SET payload_json = '{\"kind\":\"hologram\"}' WHERE id = 'i2'").run();
    raw.prepare("UPDATE items SET payload_json = '{not json' WHERE id = 'i3'").run();
    raw.prepare("UPDATE threads SET provider = 'gemini' WHERE id = 't2'").run();
    raw.prepare("INSERT INTO settings (id, json) VALUES (1, '[1, 2]')").run();
    store.close();

    const t = createTestEngine({ store: openStore({ path }) });
    closers.push(() => void t.cleanup());
    const bootstrap = await t.call["app.bootstrap"]({});
    expect(bootstrap.settings).toEqual(DEFAULT_SETTINGS);
    expect(bootstrap.threads).toMatchObject([{ id: "t1", status: "idle" }]);
    const snapshot = await t.call["threads.open"]({ threadId: thread.id });
    expect(snapshot.turns).toMatchObject([{ status: "interrupted" }]);
    expect(snapshot.items.slice(0, 3).map((item) => item.kind)).toEqual([
      "assistant_message",
      "notice",
      "notice",
    ]);
    expect(snapshot.items[0]).toEqual(items[0]);
  });
});

describe("stored settings", () => {
  function stored(raw: DatabaseSync, value: unknown): void {
    raw
      .prepare(
        "INSERT INTO settings (id, json) VALUES (1, ?) ON CONFLICT (id) DO UPDATE SET json = excluded.json",
      )
      .run(JSON.stringify(value));
  }

  test("an invalid field falls back to its default without resetting the others", () => {
    const { store, raw, warnings } = setup();
    stored(raw, {
      theme: "neon",
      fontScale: 1,
      defaultPermissionMode: "accept_edits",
      editorCommand: "zed",
      disableAgentTelemetry: "yes",
      providers: { claude: { binaryPath: "/opt/claude", defaultModel: 7 }, codex: "broken" },
      somethingFromTheFuture: true,
    });
    expect(store.settings.get()).toEqual({
      ...DEFAULT_SETTINGS,
      fontScale: 1,
      defaultPermissionMode: "accept_edits",
      editorCommand: "zed",
      providers: {
        claude: { binaryPath: "/opt/claude", defaultModel: null },
        codex: { binaryPath: null, defaultModel: null },
      },
    });
    expect(warnings.map((warning) => warning.fields?.field)).toEqual(
      expect.arrayContaining(["theme", "disableAgentTelemetry", "providers.claude.defaultModel"]),
    );
  });

  test("settings written before a provider existed keep everything and gain its defaults", () => {
    const { store, raw } = setup();
    stored(raw, {
      ...DEFAULT_SETTINGS,
      theme: "dark",
      providers: { claude: { binaryPath: "/opt/claude", defaultModel: "opus" } },
    });
    expect(store.settings.get()).toEqual({
      ...DEFAULT_SETTINGS,
      theme: "dark",
      providers: {
        claude: { binaryPath: "/opt/claude", defaultModel: "opus" },
        codex: { binaryPath: null, defaultModel: null },
      },
    });
  });
});
