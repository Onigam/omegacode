/**
 * Turns the agent starts by itself (`turn.started` from the provider): they are real turns
 * of the thread, not activity under an idle one.
 */
import type { ToolDetail } from "@omegacode/contracts";
import { afterEach, describe, expect, test } from "vitest";
import { createTestThread, type TestThread } from "./testing/harness.ts";

const threads: TestThread[] = [];
afterEach(async () => {
  for (const thread of threads.splice(0)) await thread.cleanup();
});

const command: ToolDetail = {
  type: "command",
  command: "pnpm build",
  cwd: null,
  output: "",
  outputTruncated: false,
  exitCode: null,
};

/** A thread whose first turn is over: its session is open and idle. */
async function idleThread(): Promise<TestThread> {
  const t = await createTestThread();
  threads.push(t);
  await t.send("start a build in the background");
  t.provider.session().finish();
  await t.settle();
  return t;
}

describe("a turn the agent starts by itself", () => {
  test("runs as a turn of the thread: shown, with its items, and finished by its own result", async () => {
    const t = await idleThread();
    const session = t.provider.session();
    const before = t.types().length;

    session.emit({ type: "turn.started" });
    session.emit({ type: "text.done", key: "m", channel: "assistant", text: "The build failed." });

    let snapshot = await t.snapshot();
    expect(snapshot.thread.status).toBe("running");
    expect(snapshot.turns).toMatchObject([
      { status: "completed" },
      { status: "running", startedAt: t.time.now(), completedAt: null },
    ]);
    // No user message: nobody sent one.
    expect(snapshot.items.slice(1)).toMatchObject([
      { kind: "assistant_message", text: "The build failed.", turnId: snapshot.turns[1]?.id },
    ]);
    expect(t.types().slice(before)).toEqual(["turn.started", "item.added"]);

    session.finish();
    snapshot = await t.snapshot();
    expect(snapshot.thread.status).toBe("idle");
    expect(snapshot.turns.map((turn) => turn.status)).toEqual(["completed", "completed"]);
  });

  test("can be interrupted, and its approvals reach the user", async () => {
    const t = await idleThread();
    const session = t.provider.session();
    session.emit({ type: "turn.started" });
    session.emit({
      type: "request.opened",
      requestKey: "req-1",
      request: {
        kind: "approval",
        toolKey: null,
        toolName: "Bash",
        detail: command,
        reason: null,
        alwaysAllowScope: null,
      },
    });
    const pending = (await t.snapshot()).pendingRequests;
    expect(pending).toMatchObject([{ kind: "approval", toolName: "Bash" }]);
    expect(await t.status()).toBe("awaiting_input");
    const [request] = pending;
    if (!request) throw new Error("no request");
    await t.call["requests.respond"]({
      requestId: request.id,
      response: { kind: "approval", decision: "allow_once", feedback: null },
    });
    expect(session.responses).toHaveLength(1);

    await t.call["turns.interrupt"]({ threadId: t.threadId });
    expect(session.interrupts).toBe(1);
    const snapshot = await t.snapshot();
    expect(snapshot.turns.at(-1)).toMatchObject({ status: "interrupted" });
    expect(snapshot.thread.status).toBe("idle");
  });

  test("a message sent during it waits, becomes the next turn, and is finished by its own result", async () => {
    const t = await idleThread();
    const session = t.provider.session();
    session.emit({ type: "turn.started" });
    await t.send("what happened?");

    // Not handed to the agent yet, and not in the timeline: it is queued behind the turn.
    expect(session.turns.map((turn) => turn.text)).toEqual(["start a build in the background"]);
    expect((await t.snapshot()).turns).toHaveLength(2);

    session.finish();
    await t.settle();
    expect(session.turns.map((turn) => turn.text)).toEqual([
      "start a build in the background",
      "what happened?",
    ]);
    let snapshot = await t.snapshot();
    expect(snapshot.turns.map((turn) => turn.status)).toEqual([
      "completed",
      "completed",
      "running",
    ]);
    expect(snapshot.items.at(-1)).toMatchObject({
      kind: "user_message",
      text: "what happened?",
      turnId: snapshot.turns[2]?.id,
    });
    expect(snapshot.thread.status).toBe("running");

    session.finish();
    snapshot = await t.snapshot();
    expect(snapshot.turns.map((turn) => turn.status)).toEqual([
      "completed",
      "completed",
      "completed",
    ]);
    expect(snapshot.thread.status).toBe("idle");
  });

  test("two results in a row end one turn; a start during a running turn opens no second one", async () => {
    const t = await idleThread();
    const session = t.provider.session();
    session.emit({ type: "turn.started" });
    session.emit({ type: "turn.started" });
    expect((await t.snapshot()).turns).toHaveLength(2);
    session.finish();
    const events = t.events.length;
    session.finish({ status: "failed", error: "Stray.", cause: "provider_error" });
    expect(t.events).toHaveLength(events);
    expect((await t.snapshot()).thread.status).toBe("idle");

    await t.send("hello");
    session.emit({ type: "turn.started" });
    expect((await t.snapshot()).turns).toHaveLength(3);
  });

  test("marks the thread unread when it finishes off screen", async () => {
    const t = await idleThread();
    const other = await t.call["threads.create"]({
      projectId: (await t.snapshot()).thread.projectId,
    });
    await t.call["threads.open"]({ threadId: other.id });
    const session = t.provider.session();
    session.emit({ type: "turn.started" });
    session.finish();
    const listed = (await t.call["app.bootstrap"]({})).threads;
    expect(listed.find((thread) => thread.id === t.threadId)).toMatchObject({ unread: true });
  });
});

describe("a mode the session changed by itself", () => {
  test("is recorded on the thread and announced, so the UI shows the mode the agent is in", async () => {
    const t = await idleThread();
    const session = t.provider.session();
    await t.send("edit things");
    session.emit({ type: "session.mode", permissionMode: "accept_edits" });

    expect((await t.snapshot()).thread.permissionMode).toBe("accept_edits");
    expect(t.events.findLast((event) => event.type === "thread.upserted")).toMatchObject({
      thread: { id: t.threadId, permissionMode: "accept_edits" },
    });
    // The session already is in that mode: it is not asked to switch again…
    expect(session.configs).toEqual([]);
    // …and choosing the old mode is now a real change that reaches it.
    await t.call["threads.update"]({ threadId: t.threadId, permissionMode: "ask" });
    expect(session.configs).toEqual([{ model: null, effort: null, permissionMode: "ask" }]);
  });
});
