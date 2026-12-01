import { DEFAULT_SETTINGS } from "@omegacode/contracts";
import { afterEach, describe, expect, test } from "vitest";
import { createTestEngine, createTestThread, type TestThread } from "./testing/harness.ts";
import { SESSION_IDLE_MS } from "./threads/thread-runtime.ts";

const threads: TestThread[] = [];
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const thread of threads.splice(0)) await thread.cleanup();
  for (const cleanup of cleanups.splice(0)) await cleanup();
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

  test("a session nobody has used for ten minutes is stopped, and resumes on the next message", async () => {
    const t = await setup();
    await t.send("first");
    const first = t.provider.session();
    first.emit({ type: "session.cursor", cursor: "cursor-1" });

    // A turn may take as long as it takes: only an idle session times out.
    t.time.advance(SESSION_IDLE_MS * 3);
    expect(first.closed).toBe(false);

    first.finish();
    t.time.advance(SESSION_IDLE_MS - 1);
    expect(first.closed).toBe(false);
    // Anything the agent says counts as use, and so does a message from the user.
    first.emit({ type: "notice", level: "info", code: "generic", text: "Background task done." });
    t.time.advance(SESSION_IDLE_MS - 1);
    expect(first.closed).toBe(false);
    t.time.advance(1);
    expect(first.closed).toBe(true);
    expect(await t.status()).toBe("idle");

    await t.send("second");
    expect(t.provider.sessions).toHaveLength(2);
    expect(t.provider.session().options.resumeCursor).toBe("cursor-1");
    expect((await t.snapshot()).turns.map((turn) => turn.status)).toEqual(["completed", "running"]);
  });

  test("a change to telemetry or to the binary path reaches open sessions: idle ones now, busy ones at the end of their turn", async () => {
    const t = await setup();
    const { projectId } = (await t.snapshot()).thread;
    const busy = await t.call["threads.create"]({ projectId });
    await t.send("first");
    const idleSession = t.provider.session();
    idleSession.emit({ type: "session.cursor", cursor: "idle-cursor" });
    idleSession.finish();
    await t.call["turns.send"]({ threadId: busy.id, text: "long job", attachments: [] });
    await t.settle();
    const busySession = t.provider.session();
    busySession.emit({ type: "session.cursor", cursor: "busy-cursor" });
    expect(idleSession.options.env).toHaveProperty("DISABLE_TELEMETRY", "1");

    await t.call["settings.update"]({ disableAgentTelemetry: false });
    expect(idleSession.closed).toBe(true);
    // Never mid-turn.
    expect(busySession.closed).toBe(false);
    expect((await t.call["threads.open"]({ threadId: busy.id })).thread.status).toBe("running");

    await t.call["turns.send"]({ threadId: busy.id, text: "and then", attachments: [] });
    busySession.finish();
    await t.settle();
    expect(busySession.closed).toBe(true);
    // The queued message runs in a new session, with the new environment, resumed.
    const reopened = t.provider.session();
    expect(reopened).not.toBe(busySession);
    expect(reopened.turns.map((turn) => turn.text)).toEqual(["and then"]);
    expect(reopened.options.resumeCursor).toBe("busy-cursor");
    expect(reopened.options.env).not.toHaveProperty("DISABLE_TELEMETRY");

    // The binary path likewise; a setting sessions do not depend on closes nothing.
    await t.send("again");
    const current = t.provider.session();
    expect(current.options.resumeCursor).toBe("idle-cursor");
    current.finish();
    await t.call["settings.update"]({ theme: "dark" });
    expect(current.closed).toBe(false);
    await t.call["settings.update"]({
      providers: {
        ...DEFAULT_SETTINGS.providers,
        claude: { binaryPath: "/opt/bin/claude", defaultModel: null },
      },
    });
    expect(current.closed).toBe(true);
    await t.send("once more");
    expect(t.provider.session().options.binaryPath).toBe("/opt/bin/claude");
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

/** Makes closing a session take until the returned function is called. */
function slowClose(t: TestThread): () => void {
  let release = () => {};
  t.provider.closeGate = new Promise<void>((resolve) => {
    release = resolve;
  });
  return release;
}

describe("stopping a session takes a while; the thread's fate is settled first", () => {
  test("a message sent while a removed thread's session is still closing is refused", async () => {
    const t = await setup();
    await t.send("hi");
    const release = slowClose(t);

    const removing = t.call["threads.remove"]({ threadId: t.threadId });
    await t.settle();
    // Gone for the UI at once, not seconds later.
    expect(t.events.at(-1)).toEqual({ type: "thread.removed", threadId: t.threadId });
    await expect(
      t.call["turns.send"]({ threadId: t.threadId, text: "too late", attachments: [] }),
    ).rejects.toMatchObject({ code: "not_found" });
    await expect(t.call["threads.open"]({ threadId: t.threadId })).rejects.toMatchObject({
      code: "not_found",
    });

    release();
    await removing;
    expect(t.provider.sessions).toHaveLength(1);
    expect(t.provider.session().turns).toHaveLength(1);
    expect(t.events.at(-1)).toEqual({ type: "thread.removed", threadId: t.threadId });
  });

  test("a message sent while an archived thread's session is still closing is refused", async () => {
    const t = await setup();
    await t.send("hi");
    const release = slowClose(t);

    const archiving = t.call["threads.update"]({ threadId: t.threadId, archived: true });
    await t.settle();
    expect(t.events.findLast((event) => event.type === "thread.upserted")).toMatchObject({
      thread: { id: t.threadId, status: "idle", archivedAt: t.time.now() },
    });
    await expect(
      t.call["turns.send"]({ threadId: t.threadId, text: "too late", attachments: [] }),
    ).rejects.toMatchObject({ code: "conflict" });

    release();
    expect(await archiving).toMatchObject({ status: "idle", archivedAt: t.time.now() });
    expect(t.provider.sessions).toHaveLength(1);
    expect((await t.snapshot()).turns).toMatchObject([{ status: "interrupted" }]);
  });

  test("a message sent while a removed project's sessions are still closing is refused", async () => {
    const t = await setup();
    const { projectId } = (await t.snapshot()).thread;
    await t.send("hi");
    const release = slowClose(t);

    const removing = t.call["projects.remove"]({ projectId });
    await t.settle();
    expect(t.events.slice(-2)).toEqual([
      { type: "thread.removed", threadId: t.threadId },
      { type: "project.removed", projectId },
    ]);
    await expect(
      t.call["turns.send"]({ threadId: t.threadId, text: "too late", attachments: [] }),
    ).rejects.toMatchObject({ code: "not_found" });
    await expect(t.call["threads.create"]({ projectId })).rejects.toMatchObject({
      code: "not_found",
    });

    release();
    await removing;
    expect(t.provider.sessions).toHaveLength(1);
  });

  test("a message that was waiting for the first probe is refused if the thread was archived meanwhile", async () => {
    const t = createTestEngine();
    cleanups.push(() => t.cleanup());
    const project = await t.call["projects.add"]({ path: t.folder() });
    const thread = await t.call["threads.create"]({ projectId: project.id });
    // No `settle()`: the start-up probe has not answered, so the send waits for it.
    const sending = t.call["turns.send"]({ threadId: thread.id, text: "early", attachments: [] });
    await t.call["threads.update"]({ threadId: thread.id, archived: true });
    await expect(sending).rejects.toMatchObject({ code: "conflict" });
    expect(t.provider.sessions).toHaveLength(0);
  });
});
