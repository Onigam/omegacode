import type { EngineEvent, ThreadSnapshot } from "@omegacode/contracts";
import { afterEach, describe, expect, test } from "vitest";
import type { FakeSession } from "./providers/testing/fake-provider.ts";
import { createTestEngine, type TestEngine } from "./testing/harness.ts";
import { applyEvent } from "./testing/replay.ts";

const engines: TestEngine[] = [];
afterEach(async () => {
  for (const engine of engines.splice(0)) await engine.cleanup();
});

const commandDetail = {
  type: "command",
  command: "pnpm test",
  cwd: null,
  output: "",
  outputTruncated: false,
  exitCode: null,
} as const;

/**
 * A scripted conversation touching every kind of provider event. Each step is a point where
 * a UI could open the thread, so the invariant is checked after every one of them.
 */
function script(t: TestEngine, threadId: ThreadSnapshot["thread"]["id"]) {
  const session = (): FakeSession => t.provider.session();
  const send = (text: string) => t.call["turns.send"]({ threadId, text, attachments: [] });
  return [
    () => send("Please fix the tests"),
    () => session().emit({ type: "session.cursor", cursor: "c-1" }),
    () => session().emit({ type: "text.delta", key: "r1", channel: "reasoning", delta: "Let me " }),
    () => session().emit({ type: "text.delta", key: "r1", channel: "reasoning", delta: "look." }),
    () => t.time.advance(20),
    () =>
      session().emit({ type: "text.done", key: "r1", channel: "reasoning", text: "Let me look." }),
    () =>
      session().emit({ type: "text.delta", key: "a1", channel: "assistant", delta: "Running " }),
    () => t.time.advance(60),
    () =>
      session().emit({ type: "text.delta", key: "a1", channel: "assistant", delta: "the tests" }),
    () =>
      session().emit({
        type: "tool.started",
        key: "t1",
        toolName: "Bash",
        detail: commandDetail,
        parentKey: null,
      }),
    () => session().emit({ type: "tool.output", key: "t1", delta: "FAIL a.test.ts\n" }),
    () => session().emit({ type: "tool.output", key: "t1", delta: "1 failed\n" }),
    () => send("Also update the changelog"),
    () =>
      session().emit({
        type: "request.opened",
        requestKey: "q1",
        request: {
          kind: "approval",
          toolKey: "t1",
          toolName: "Bash",
          detail: commandDetail,
          reason: null,
          alwaysAllowScope: null,
        },
      }),
    async () => {
      const [request] = (await t.call["threads.open"]({ threadId })).pendingRequests;
      if (!request) throw new Error("No request to answer");
      await t.call["requests.respond"]({
        requestId: request.id,
        response: { kind: "approval", decision: "allow_once", feedback: null },
      });
    },
    () => session().emit({ type: "tool.output", key: "t1", delta: "x".repeat(300_000) }),
    () =>
      session().emit({
        type: "tool.updated",
        key: "t1",
        status: "failed",
        error: "exit 1",
        detail: { ...commandDetail, exitCode: 1 },
      }),
    () =>
      session().emit({
        type: "tool.started",
        key: "t2",
        toolName: "Edit",
        detail: {
          type: "file_edit",
          path: "a.ts",
          diff: "",
          additions: 0,
          deletions: 0,
          created: false,
        },
        parentKey: null,
      }),
    () =>
      session().emit({
        type: "tool.updated",
        key: "t2",
        detail: {
          type: "file_edit",
          path: "a.ts",
          diff: "-a\n+b",
          additions: 1,
          deletions: 1,
          created: false,
        },
      }),
    // A short command: its settling patch leaves the output to the deltas already sent.
    () =>
      session().emit({
        type: "tool.started",
        key: "t3",
        toolName: "Bash",
        detail: commandDetail,
        parentKey: null,
      }),
    () => session().emit({ type: "tool.output", key: "t3", delta: "ok\n" }),
    () =>
      session().emit({
        type: "tool.updated",
        key: "t3",
        status: "completed",
        detail: { ...commandDetail, exitCode: 0 },
      }),
    () =>
      session().emit({
        type: "notice",
        level: "info",
        code: "context_compacted",
        text: "Compacted.",
      }),
    () =>
      session().emit({
        type: "text.done",
        key: "a1",
        channel: "assistant",
        text: "Running the tests.",
      }),
    () =>
      session().emit({ type: "text.delta", key: "a2", channel: "assistant", delta: "Unfinished" }),
    () =>
      session().emit({
        type: "request.opened",
        requestKey: "q2",
        request: { kind: "plan", toolKey: null, plan: "Ship it" },
      }),
    // The turn ends with a tool call running, text streaming and a request open.
    () => session().finish({ status: "failed", error: "Rate limited.", cause: "rate_limited" }),
    // The queued message has started by now; interrupt it.
    () => session().emit({ type: "text.delta", key: "a3", channel: "assistant", delta: "On it" }),
    () => t.call["turns.interrupt"]({ threadId }),
    () => session().emit({ type: "session.closed", error: null }),
    () => send("One more thing"),
    () =>
      session().emit({ type: "text.done", key: "a1", channel: "assistant", text: "New session." }),
    () => session().finish(),
    // A turn the agent starts by itself, and a mode it switched to on its own.
    () => session().emit({ type: "turn.started" }),
    () => session().emit({ type: "session.mode", permissionMode: "accept_edits" }),
    () =>
      session().emit({ type: "text.done", key: "a4", channel: "assistant", text: "By the way." }),
    () => session().finish(),
  ];
}

describe("snapshot and events agree", () => {
  test("a snapshot taken at any point equals the first snapshot plus the events since", async () => {
    const t = createTestEngine();
    engines.push(t);
    const { thread } = await t.thread();

    let cache = await t.call["threads.open"]({ threadId: thread.id });
    let applied = t.events.length;
    const catchUp = () => {
      for (const event of t.events.slice(applied)) cache = applyEvent(cache, event);
      applied = t.events.length;
    };

    const steps = script(t, thread.id);
    for (const [index, step] of steps.entries()) {
      await step();
      await t.settle();
      // Opening the thread releases buffered deltas as events, then returns the snapshot.
      const fresh = await t.call["threads.open"]({ threadId: thread.id });
      catchUp();
      expect(cache, `after step ${index + 1} of ${steps.length}`).toEqual(fresh);
    }

    // The script really did exercise the interesting states.
    expect(cache.turns.map((turn) => turn.status)).toEqual([
      "failed",
      "interrupted",
      "completed",
      "completed",
    ]);
    expect(cache.thread.permissionMode).toBe("accept_edits");
    expect(new Set(cache.items.map((item) => item.kind))).toEqual(
      new Set(["user_message", "assistant_message", "reasoning", "tool_call", "notice"]),
    );
    expect(cache.seq).toBeGreaterThan(30);
  });

  test("replaying every event from the very first snapshot rebuilds the final one", async () => {
    const t = createTestEngine();
    engines.push(t);
    const { thread } = await t.thread();
    const first = await t.call["threads.open"]({ threadId: thread.id });
    const from = t.events.length;

    for (const step of script(t, thread.id)) {
      await step();
      await t.settle();
      t.time.advance(7);
    }
    t.time.advance(100);

    const last = await t.call["threads.open"]({ threadId: thread.id });
    const replayed = t.events
      .slice(from)
      .reduce((cache: ThreadSnapshot, event: EngineEvent) => applyEvent(cache, event), first);
    expect(replayed).toEqual(last);
  });
});
