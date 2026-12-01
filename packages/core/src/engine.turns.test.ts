import type { TimelineItem } from "@omegacode/contracts";
import { afterEach, describe, expect, test } from "vitest";
import { createTestEngine, createTestThread, type TestThread } from "./testing/harness.ts";
import { INTERRUPT_GRACE_MS } from "./threads/thread-runtime.ts";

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

const kinds = (items: TimelineItem[]) => items.map((item) => item.kind);

describe("sending a message", () => {
  test("starts a turn: the thread runs, the user's message is in the timeline, the agent has it", async () => {
    const t = await setup();
    await t.send("Fix the login bug");

    expect(t.types()).toEqual(["turn.started", "item.added"]);
    const snapshot = await t.snapshot();
    expect(snapshot.thread.status).toBe("running");
    expect(snapshot.turns).toMatchObject([{ status: "running", completedAt: null }]);
    expect(snapshot.items).toMatchObject([
      { kind: "user_message", text: "Fix the login bug", turnId: snapshot.turns[0]?.id },
    ]);
    expect(t.provider.session().turns).toEqual([{ text: "Fix the login bug", attachments: [] }]);
  });

  test("opens the session with the thread's configuration and the agent environment", async () => {
    const t = await setup();
    await t.call["threads.update"]({ threadId: t.threadId, model: "m-1", effort: "low" });
    await t.send("hi");
    const { options } = t.provider.session();
    expect(options).toMatchObject({
      cwd: (await t.snapshot()).thread.cwd,
      binaryPath: null,
      resumeCursor: null,
      model: "m-1",
      effort: "low",
      permissionMode: "ask",
    });
    expect(options.env).toEqual({
      PATH: "/usr/bin:/bin",
      HOME: "/Users/tester",
      DISABLE_TELEMETRY: "1",
      DISABLE_ERROR_REPORTING: "1",
      DISABLE_BUG_COMMAND: "1",
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    });
  });

  test("the first message titles the thread; later ones and renamed threads keep their title", async () => {
    const t = await setup();
    await t.send("  Refactor   the auth module\nand add tests");
    expect((await t.snapshot()).thread.title).toBe("Refactor the auth module");
    t.provider.session().finish();
    await t.send("Something else entirely");
    expect((await t.snapshot()).thread.title).toBe("Refactor the auth module");

    const second = await t.call["threads.create"]({
      projectId: (await t.snapshot()).thread.projectId,
    });
    await t.call["threads.update"]({ threadId: second.id, title: "My name" });
    await t.call["turns.send"]({ threadId: second.id, text: "hello", attachments: [] });
    expect((await t.call["threads.open"]({ threadId: second.id })).thread.title).toBe("My name");
  });

  test("refuses an empty message, an archived thread and an unavailable provider", async () => {
    const t = await setup();
    const send = (text: string) =>
      t.call["turns.send"]({ threadId: t.threadId, text, attachments: [] });
    await expect(send("  \n")).rejects.toMatchObject({ code: "invalid_params" });

    t.provider.info = { ...t.provider.info, available: false, problem: "Install Claude Code." };
    await t.call["providers.refresh"]({});
    await expect(send("hi")).rejects.toMatchObject({
      code: "provider_unavailable",
      message: "Install Claude Code.",
    });

    await t.call["threads.update"]({ threadId: t.threadId, archived: true });
    await expect(send("hi")).rejects.toMatchObject({ code: "conflict" });
    expect(t.provider.sessions).toHaveLength(0);
    expect((await t.snapshot()).turns).toEqual([]);
  });

  test("a message sent while the first probe is still running waits for it", async () => {
    const t = createTestEngine();
    cleanups.push(() => t.cleanup());
    const project = await t.call["projects.add"]({ path: t.folder() });
    const thread = await t.call["threads.create"]({ projectId: project.id });
    // No `settle()` before this: the startup probe has not answered yet.
    await t.call["turns.send"]({ threadId: thread.id, text: "early", attachments: [] });
    await t.settle();
    expect(t.provider.session().turns).toHaveLength(1);
  });

  test("a turn that cannot start fails with a notice, and the message stays in the timeline", async () => {
    const t = await setup();
    await t.send("first");
    t.provider.session().finish();
    t.provider.session().failNextStart = new Error("spawn EACCES");
    await t.send("second");

    const snapshot = await t.snapshot();
    expect(snapshot.thread.status).toBe("error");
    expect(snapshot.turns[1]).toMatchObject({
      status: "failed",
      error: "The agent could not be started: spawn EACCES",
    });
    expect(snapshot.items.slice(-2)).toMatchObject([
      { kind: "user_message", text: "second" },
      { kind: "notice", level: "error", code: "provider_error" },
    ]);
  });
});

describe("the end of a turn", () => {
  test("a completed turn records its usage and returns the thread to idle", async () => {
    const t = await setup();
    await t.send("hi");
    const usage = {
      inputTokens: 10,
      outputTokens: 20,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      contextTokens: 30,
      contextWindow: 200000,
    };
    const session = t.provider.session();
    session.emit({ type: "usage", usage });
    session.finish();

    const snapshot = await t.snapshot();
    expect(snapshot.thread).toMatchObject({ status: "idle", unread: false });
    expect(snapshot.turns).toEqual([
      expect.objectContaining({
        status: "completed",
        usage,
        error: null,
        completedAt: t.time.now(),
      }),
    ]);
    expect(t.threadEvents(t.threadId).at(-1)).toEqual(
      expect.objectContaining({ type: "turn.finished", turn: snapshot.turns[0] }),
    );
  });

  test("a failed turn leaves an error notice with a code the UI can act on", async () => {
    const t = await setup();
    await t.send("hi");
    t.provider.session().finish({
      status: "failed",
      error: "Sign in to Claude Code to continue.",
      cause: "auth_required",
    });

    const snapshot = await t.snapshot();
    expect(snapshot.thread.status).toBe("error");
    expect(snapshot.turns[0]).toMatchObject({
      status: "failed",
      error: "Sign in to Claude Code to continue.",
    });
    expect(snapshot.items.at(-1)).toMatchObject({
      kind: "notice",
      level: "error",
      code: "auth_required",
      text: "Sign in to Claude Code to continue.",
      turnId: snapshot.turns[0]?.id,
    });
    // The notice is in the timeline before the turn is announced as finished.
    expect(t.types().slice(-2)).toEqual(["item.added", "turn.finished"]);

    // The next turn clears the error state.
    await t.send("again");
    expect(await t.status()).toBe("running");
  });

  test("a thread that finishes off screen becomes unread until it is opened", async () => {
    const t = await setup();
    const other = await t.call["threads.create"]({
      projectId: (await t.snapshot()).thread.projectId,
    });
    await t.send("hi");
    // The user looks at another thread while this one works.
    await t.call["threads.open"]({ threadId: other.id });
    t.provider.session().finish();

    const threads = (await t.call["app.bootstrap"]({})).threads;
    expect(threads.find((thread) => thread.id === t.threadId)?.unread).toBe(true);
    expect(t.events.at(-1)).toMatchObject({
      type: "thread.upserted",
      thread: { id: t.threadId, status: "idle", unread: true },
    });

    const opened = await t.call["threads.open"]({ threadId: t.threadId });
    expect(opened.thread.unread).toBe(false);
    expect(t.events.findLast((event) => event.type === "thread.upserted")).toMatchObject({
      thread: { id: t.threadId, unread: false },
    });
  });

  test("notices from the provider land in the timeline", async () => {
    const t = await setup();
    await t.send("hi");
    t.provider.session().emit({
      type: "notice",
      level: "info",
      code: "context_compacted",
      text: "Conversation compacted.",
    });
    expect((await t.snapshot()).items.at(-1)).toMatchObject({
      kind: "notice",
      code: "context_compacted",
      text: "Conversation compacted.",
    });
  });
});

describe("queue and interrupt", () => {
  test("a message sent while a turn runs becomes the next turn", async () => {
    const t = await setup();
    await t.send("first");
    await t.send("second");
    await t.send("third");
    const session = t.provider.session();
    expect(session.turns.map((turn) => turn.text)).toEqual(["first"]);
    expect(kinds((await t.snapshot()).items)).toEqual(["user_message"]);

    session.finish();
    await t.settle();
    expect(session.turns.map((turn) => turn.text)).toEqual(["first", "second"]);
    expect(await t.status()).toBe("running");

    session.finish();
    await t.settle();
    session.finish();
    await t.settle();

    const snapshot = await t.snapshot();
    expect(snapshot.thread.status).toBe("idle");
    expect(snapshot.turns.map((turn) => turn.status)).toEqual([
      "completed",
      "completed",
      "completed",
    ]);
    expect(snapshot.items).toMatchObject([
      { kind: "user_message", text: "first", turnId: snapshot.turns[0]?.id },
      { kind: "user_message", text: "second", turnId: snapshot.turns[1]?.id },
      { kind: "user_message", text: "third", turnId: snapshot.turns[2]?.id },
    ]);
    expect(t.provider.sessions).toHaveLength(1);
  });

  test("interrupt stops the turn and says so", async () => {
    const t = await setup();
    await t.send("long task");
    await t.call["turns.interrupt"]({ threadId: t.threadId });

    expect(t.provider.session().interrupts).toBe(1);
    const snapshot = await t.snapshot();
    expect(snapshot.thread.status).toBe("idle");
    expect(snapshot.turns).toMatchObject([{ status: "interrupted" }]);
    expect(snapshot.items.at(-1)).toMatchObject({
      kind: "notice",
      level: "info",
      code: "interrupted",
      text: "Interrupted.",
    });
  });

  test("interrupt discards queued messages and reports how many", async () => {
    const t = await setup();
    await t.send("first");
    await t.send("second");
    await t.send("third");
    await t.call["turns.interrupt"]({ threadId: t.threadId });
    await t.settle();

    const snapshot = await t.snapshot();
    expect(snapshot.turns).toHaveLength(1);
    expect(snapshot.items.at(-1)).toMatchObject({
      kind: "notice",
      text: "Interrupted. 2 queued messages were discarded.",
    });
    expect(t.provider.session().turns).toHaveLength(1);
  });

  test("an interrupt that overtakes the message waits until the agent has the turn", async () => {
    const t = await setup();
    let release = () => {};
    t.provider.startGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await t.send("slow start");
    const interrupting = t.call["turns.interrupt"]({ threadId: t.threadId });
    await t.settle();
    // Nothing to stop yet: asking now would be lost.
    expect(t.provider.session().interrupts).toBe(0);
    expect(await t.status()).toBe("running");

    release();
    await interrupting;
    expect(t.provider.session().turns).toHaveLength(1);
    expect(t.provider.session().interrupts).toBe(1);
    expect((await t.snapshot()).turns).toMatchObject([{ status: "interrupted" }]);
  });

  test("interrupting an idle thread does nothing", async () => {
    const t = await setup();
    const before = t.events.length;
    await t.call["turns.interrupt"]({ threadId: t.threadId });
    await t.send("hi");
    t.provider.session().finish();
    const after = t.events.length;
    await t.call["turns.interrupt"]({ threadId: t.threadId });
    expect(before).toBeLessThan(after);
    expect(t.events).toHaveLength(after);
    expect(t.provider.session().interrupts).toBe(0);
  });

  test("an agent that never acknowledges the interrupt does not leave the thread stuck", async () => {
    const t = await setup();
    t.provider.onInterrupt = "ignore";
    await t.send("hang");
    const hung = t.provider.session();
    await t.call["turns.interrupt"]({ threadId: t.threadId });
    expect(await t.status()).toBe("running");

    t.time.advance(INTERRUPT_GRACE_MS);
    await t.settle();
    expect((await t.snapshot()).turns).toMatchObject([{ status: "interrupted" }]);
    expect(await t.status()).toBe("idle");
    expect(hung.closed).toBe(true);
    // Whatever the abandoned session says later is ignored.
    hung.emit({ type: "text.delta", key: "late", channel: "assistant", delta: "too late" });
    expect(kinds((await t.snapshot()).items)).toEqual(["user_message", "notice"]);
  });
});
