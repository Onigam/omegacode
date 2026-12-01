import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
import { openStore, type Store } from "./store.ts";

const stores: Store[] = [];
const folders: string[] = [];
afterEach(() => {
  for (const store of stores.splice(0)) store.close();
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function memoryStore(): Store {
  const store = openStore({ path: ":memory:" });
  stores.push(store);
  return store;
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
  effort: "high",
  permissionMode: "ask",
  status: "idle",
  unread: true,
  cwd: "/tmp/demo",
  createdAt: 2,
  updatedAt: 3,
  archivedAt: null,
};
const turn: Turn = {
  id: TurnId.parse("u1"),
  threadId: thread.id,
  status: "running",
  startedAt: 4,
  completedAt: null,
  usage: null,
  error: null,
};

function seed(store: Store): TimelineItem {
  store.projects.insert(project);
  store.threads.insert(thread);
  store.turns.insert(turn);
  const item: TimelineItem = {
    id: ItemId.parse("i1"),
    threadId: thread.id,
    turnId: turn.id,
    position: store.threads.takePosition(thread.id),
    createdAt: 5,
    kind: "assistant_message",
    text: "hi",
    streaming: true,
  };
  store.items.insert(item);
  return item;
}

describe("store", () => {
  test("round-trips every kind of row through its schema", () => {
    const store = memoryStore();
    const item = seed(store);
    expect(store.projects.list()).toEqual([project]);
    expect(store.projects.findByPath("/tmp/demo")).toEqual(project);
    expect(store.threads.get(thread.id)).toEqual(thread);
    expect(store.turns.listByThread(thread.id)).toEqual([turn]);
    expect(store.items.listByThread(thread.id)).toEqual([item]);
    expect(store.items.get(item.id)).toEqual(item);
  });

  test("unknown ids read as null", () => {
    const store = memoryStore();
    expect(store.projects.get(ProjectId.parse("nope"))).toBeNull();
    expect(store.threads.get(ThreadId.parse("nope"))).toBeNull();
    expect(store.turns.get(TurnId.parse("nope"))).toBeNull();
    expect(store.items.get(ItemId.parse("nope"))).toBeNull();
  });

  test("positions are handed out in order and never reused", () => {
    const store = memoryStore();
    store.projects.insert(project);
    store.threads.insert(thread);
    expect([1, 2, 3].map(() => store.threads.takePosition(thread.id))).toEqual([0, 1, 2]);
    expect(() => store.threads.takePosition(ThreadId.parse("nope"))).toThrow();
  });

  test("updating a thread leaves its engine-private columns alone", () => {
    const store = memoryStore();
    store.projects.insert(project);
    store.threads.insert(thread);
    store.threads.setResumeCursor(thread.id, "cursor-1");
    store.threads.takePosition(thread.id);
    store.threads.update({ ...thread, title: "Renamed", unread: false });
    expect(store.threads.get(thread.id)?.title).toBe("Renamed");
    expect(store.threads.getResumeCursor(thread.id)).toBe("cursor-1");
    expect(store.threads.takePosition(thread.id)).toBe(1);
  });

  test("finds unsettled items and work in progress", () => {
    const store = memoryStore();
    const item = seed(store);
    store.threads.update({ ...thread, status: "running" });
    expect(store.items.listUnsettled(thread.id)).toEqual([item]);
    expect(store.turns.listRunning()).toEqual([turn]);
    expect(store.threads.listInProgress().map((t) => t.id)).toEqual([thread.id]);
    store.items.update({ ...item, kind: "assistant_message", text: "hi", streaming: false });
    expect(store.items.listUnsettled(thread.id)).toEqual([]);
  });

  test("removing a project removes its threads, turns and items", () => {
    const store = memoryStore();
    const item = seed(store);
    store.projects.remove(project.id);
    expect(store.threads.get(thread.id)).toBeNull();
    expect(store.turns.get(turn.id)).toBeNull();
    expect(store.items.get(item.id)).toBeNull();
  });

  test("a transaction that throws leaves nothing behind", () => {
    const store = memoryStore();
    expect(() =>
      store.transaction(() => {
        store.projects.insert(project);
        throw new Error("boom");
      }),
    ).toThrow("boom");
    expect(store.projects.list()).toEqual([]);
  });

  test("settings start as the defaults and survive reopening the file", () => {
    const folder = mkdtempSync(join(tmpdir(), "omega-store-"));
    folders.push(folder);
    const path = join(folder, "test.db");
    const first = openStore({ path });
    expect(first.settings.get()).toEqual(DEFAULT_SETTINGS);
    first.settings.set({ ...DEFAULT_SETTINGS, theme: "dark", editorCommand: "zed" });
    first.close();
    first.close();

    const second = openStore({ path });
    stores.push(second);
    expect(second.settings.get()).toMatchObject({ theme: "dark", editorCommand: "zed" });
  });
});
