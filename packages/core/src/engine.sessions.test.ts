import { afterEach, describe, expect, test } from "vitest";
import { createTestThread, type TestThread } from "./testing/harness.ts";

const threads: TestThread[] = [];
afterEach(async () => {
  for (const thread of threads.splice(0)) await thread.cleanup();
});

async function setup(): Promise<TestThread> {
  const thread = await createTestThread();
  threads.push(thread);
  return thread;
}

describe("sessions", () => {
  test("after the session closes, the next message opens a new one from the stored cursor", async () => {
    const t = await setup();
    await t.send("first");
    const first = t.provider.session();
    first.emit({ type: "session.cursor", cursor: "cursor-1" });
    first.emit({ type: "session.cursor", cursor: "cursor-2" });
    first.finish();
    first.emit({ type: "session.closed", error: null });
    expect(first.closed).toBe(true);

    await t.send("second");
    expect(t.provider.sessions).toHaveLength(2);
    expect(t.provider.session().options.resumeCursor).toBe("cursor-2");
    expect(t.provider.session().turns).toEqual([{ text: "second", attachments: [] }]);
  });

  test("a session that dies mid-turn fails the turn", async () => {
    const t = await setup();
    await t.send("first");
    const session = t.provider.session();
    session.emit({ type: "text.delta", key: "m", channel: "assistant", delta: "Partial" });
    session.emit({ type: "session.closed", error: "The agent process exited (code 137)." });

    const snapshot = await t.snapshot();
    expect(snapshot.thread.status).toBe("error");
    expect(snapshot.turns).toMatchObject([
      { status: "failed", error: "The agent process exited (code 137)." },
    ]);
    expect(snapshot.items.slice(1)).toMatchObject([
      { kind: "assistant_message", text: "Partial", streaming: false },
      { kind: "notice", level: "error", code: "provider_error" },
    ]);
  });

  test("a failed turn followed by the session closing: the queued message goes to a new session", async () => {
    const t = await setup();
    await t.send("first");
    await t.send("second");
    const first = t.provider.session();
    // Both events arrive in the same tick, as they do when a process dies.
    first.finish({ status: "failed", error: "Crashed.", cause: "provider_error" });
    first.emit({ type: "session.closed", error: "Crashed." });
    await t.settle();

    expect(t.provider.sessions).toHaveLength(2);
    expect(first.turns.map((turn) => turn.text)).toEqual(["first"]);
    expect(t.provider.session().turns.map((turn) => turn.text)).toEqual(["second"]);
    expect((await t.snapshot()).turns.map((turn) => turn.status)).toEqual(["failed", "running"]);
  });

  test("changing model, effort or mode reconfigures the live session", async () => {
    const t = await setup();
    await t.call["threads.update"]({ threadId: t.threadId, permissionMode: "plan" });
    await t.send("hi");
    const session = t.provider.session();
    expect(session.configs).toEqual([]);

    await t.call["threads.update"]({ threadId: t.threadId, model: "m-2", effort: "max" });
    await t.call["threads.update"]({ threadId: t.threadId, title: "Only a rename" });
    expect(session.configs).toEqual([{ model: "m-2", effort: "max", permissionMode: "plan" }]);
  });

  test("archiving ends the turn and closes the session; the thread can be resumed later", async () => {
    const t = await setup();
    await t.send("hi");
    const session = t.provider.session();
    session.emit({ type: "session.cursor", cursor: "c-1" });
    const seqBefore = (await t.snapshot()).seq;

    const archived = await t.call["threads.update"]({ threadId: t.threadId, archived: true });
    expect(archived).toMatchObject({ status: "idle", archivedAt: t.time.now() });
    expect(session.closed).toBe(true);
    expect((await t.snapshot()).turns).toMatchObject([{ status: "interrupted" }]);

    await t.call["threads.update"]({ threadId: t.threadId, archived: false });
    await t.send("back again");
    expect(t.provider.session().options.resumeCursor).toBe("c-1");
    // The sequence carries on: a UI holding the old snapshot is not sent backwards.
    expect((await t.snapshot()).seq).toBeGreaterThan(seqBefore);
  });

  test("removing a thread mid-turn closes its session", async () => {
    const t = await setup();
    await t.send("hi");
    const session = t.provider.session();
    await t.call["threads.remove"]({ threadId: t.threadId });
    expect(session.closed).toBe(true);
    // Late events from the closed session go nowhere.
    session.emit({ type: "text.delta", key: "m", channel: "assistant", delta: "ghost" });
    expect(t.events.at(-1)).toEqual({ type: "thread.removed", threadId: t.threadId });
  });
});
