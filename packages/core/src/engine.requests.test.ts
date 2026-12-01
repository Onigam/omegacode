import type {
  PendingRequest,
  PermissionMode,
  RequestResponse,
  ToolDetail,
} from "@omegacode/contracts";
import { afterEach, describe, expect, test } from "vitest";
import type { ProviderRequest } from "./providers/port.ts";
import { createTestEngine, type TestEngine } from "./testing/harness.ts";

const engines: TestEngine[] = [];
afterEach(async () => {
  for (const engine of engines.splice(0)) await engine.cleanup();
});

const command: ToolDetail = {
  type: "command",
  command: "rm -rf build",
  cwd: null,
  output: "",
  outputTruncated: false,
  exitCode: null,
};

const approval: ProviderRequest = {
  kind: "approval",
  toolKey: "tool-1",
  toolName: "Bash",
  detail: command,
  reason: "Clean the build folder",
  alwaysAllowScope: "all `rm` commands",
};

/** An engine with a thread whose turn is running. */
async function setup() {
  const t = createTestEngine();
  engines.push(t);
  const { thread } = await t.thread();
  const threadId = thread.id;
  await t.call["threads.open"]({ threadId });
  await t.call["turns.send"]({ threadId, text: "clean up", attachments: [] });
  await t.settle();
  const snapshot = () => t.call["threads.open"]({ threadId });
  const pending = async (): Promise<PendingRequest> => {
    const [request] = (await snapshot()).pendingRequests;
    if (!request) throw new Error("No pending request");
    return request;
  };
  return { ...t, threadId, session: t.provider.session(), snapshot, pending };
}

describe("requests", () => {
  test("an approval request blocks the thread on the user and points at its tool call", async () => {
    const t = await setup();
    t.session.emit({
      type: "tool.started",
      key: "tool-1",
      toolName: "Bash",
      detail: command,
      parentKey: null,
    });
    t.session.emit({ type: "request.opened", requestKey: "req-1", request: approval });

    const snapshot = await t.snapshot();
    expect(snapshot.thread.status).toBe("awaiting_input");
    expect(snapshot.pendingRequests).toEqual([
      {
        kind: "approval",
        id: expect.any(String),
        threadId: t.threadId,
        turnId: snapshot.turns[0]?.id,
        itemId: snapshot.items.at(-1)?.id,
        toolName: "Bash",
        detail: command,
        reason: "Clean the build folder",
        alwaysAllowScope: "all `rm` commands",
        createdAt: t.time.now(),
      },
    ]);
    expect(t.threadEvents(t.threadId).at(-1)).toEqual(
      expect.objectContaining({ type: "request.opened", request: snapshot.pendingRequests[0] }),
    );
  });

  test("answering hands the response to the agent and the thread runs again", async () => {
    const t = await setup();
    t.session.emit({ type: "request.opened", requestKey: "req-1", request: approval });
    const request = await t.pending();
    const response: RequestResponse = { kind: "approval", decision: "allow_once", feedback: null };

    await t.call["requests.respond"]({ requestId: request.id, response });

    expect(t.session.responses).toEqual([{ requestKey: "req-1", response }]);
    expect(t.threadEvents(t.threadId).at(-1)).toMatchObject({
      type: "request.closed",
      requestId: request.id,
      outcome: "answered",
    });
    const snapshot = await t.snapshot();
    expect(snapshot.pendingRequests).toEqual([]);
    expect(snapshot.thread.status).toBe("running");
    // Answered once: the request is gone.
    await expect(
      t.call["requests.respond"]({ requestId: request.id, response }),
    ).rejects.toMatchObject({ code: "not_found" });
  });

  test("the thread stays blocked until every open request is answered", async () => {
    const t = await setup();
    t.session.emit({ type: "request.opened", requestKey: "req-1", request: approval });
    t.session.emit({
      type: "request.opened",
      requestKey: "req-2",
      request: { ...approval, toolKey: null },
    });
    // A repeated announcement of the same request is not a second request.
    t.session.emit({ type: "request.opened", requestKey: "req-2", request: approval });
    const [first, second] = (await t.snapshot()).pendingRequests;
    if (!first || !second) throw new Error("Expected two requests");
    expect((await t.snapshot()).pendingRequests).toHaveLength(2);
    expect(second.itemId).toBeNull();

    const response: RequestResponse = { kind: "approval", decision: "deny", feedback: "No." };
    await t.call["requests.respond"]({ requestId: first.id, response });
    expect((await t.snapshot()).thread.status).toBe("awaiting_input");
    await t.call["requests.respond"]({ requestId: second.id, response });
    expect((await t.snapshot()).thread.status).toBe("running");
  });

  test("a response of the wrong kind is refused and the request stays open", async () => {
    const t = await setup();
    t.session.emit({ type: "request.opened", requestKey: "req-1", request: approval });
    const request = await t.pending();
    await expect(
      t.call["requests.respond"]({
        requestId: request.id,
        response: { kind: "question", answers: [["yes"]] },
      }),
    ).rejects.toMatchObject({ code: "invalid_params" });
    expect(t.session.responses).toEqual([]);
    expect((await t.snapshot()).pendingRequests).toHaveLength(1);
  });

  test("if the agent cannot take the answer, the request stays open to try again", async () => {
    const t = await setup();
    t.session.emit({ type: "request.opened", requestKey: "req-1", request: approval });
    const request = await t.pending();
    const response: RequestResponse = { kind: "approval", decision: "allow_once", feedback: null };
    t.session.failNextRespond = new Error("pipe closed");
    await expect(t.call["requests.respond"]({ requestId: request.id, response })).rejects.toThrow(
      "pipe closed",
    );
    expect((await t.snapshot()).thread.status).toBe("awaiting_input");
    await t.call["requests.respond"]({ requestId: request.id, response });
    expect((await t.snapshot()).pendingRequests).toEqual([]);
  });

  test("a request still open when the turn ends is cancelled", async () => {
    const t = await setup();
    t.session.emit({ type: "request.opened", requestKey: "req-1", request: approval });
    const request = await t.pending();
    t.session.finish({ status: "interrupted" });

    const closed = t.threadEvents(t.threadId).filter((event) => event.type === "request.closed");
    expect(closed).toMatchObject([{ requestId: request.id, outcome: "cancelled" }]);
    const snapshot = await t.snapshot();
    expect(snapshot.pendingRequests).toEqual([]);
    expect(snapshot.thread.status).toBe("idle");
    // The cancellation comes before the turn is announced as finished.
    const types = t.threadEvents(t.threadId).map((event) => event.type);
    expect(types.indexOf("request.closed")).toBeLessThan(types.indexOf("turn.finished"));
  });

  test("a request the agent withdraws is cancelled and the thread runs again", async () => {
    const t = await setup();
    t.session.emit({ type: "request.opened", requestKey: "req-1", request: approval });
    const request = await t.pending();
    t.session.emit({ type: "request.withdrawn", requestKey: "req-1" });
    expect(t.threadEvents(t.threadId).at(-1)).toMatchObject({
      type: "request.closed",
      requestId: request.id,
      outcome: "cancelled",
    });
    expect((await t.snapshot()).thread.status).toBe("running");
  });

  test("a question request carries its questions and gets its answers", async () => {
    const t = await setup();
    const questions = [
      {
        header: "Database",
        question: "Which database?",
        options: [
          { label: "SQLite", description: "Local file" },
          { label: "Postgres", description: null },
        ],
        multiSelect: false,
      },
    ];
    t.session.emit({
      type: "request.opened",
      requestKey: "q-1",
      request: { kind: "question", toolKey: null, questions },
    });
    const request = await t.pending();
    expect(request).toMatchObject({ kind: "question", questions, itemId: null });
    const response: RequestResponse = { kind: "question", answers: [["SQLite"]] };
    await t.call["requests.respond"]({ requestId: request.id, response });
    expect(t.session.responses).toEqual([{ requestKey: "q-1", response }]);
  });

  test("approving a plan to continue in another mode updates the thread's mode", async () => {
    const t = await setup();
    t.session.emit({
      type: "request.opened",
      requestKey: "plan-1",
      request: { kind: "plan", toolKey: null, plan: "1. Do it\n2. Test it" },
    });
    const request = await t.pending();
    expect(request).toMatchObject({ kind: "plan", plan: "1. Do it\n2. Test it" });
    await t.call["requests.respond"]({
      requestId: request.id,
      response: { kind: "plan", approved: true, continueIn: "accept_edits", feedback: null },
    });
    expect((await t.snapshot()).thread).toMatchObject({
      permissionMode: "accept_edits",
      status: "running",
    });
  });

  test("an approved plan with no mode chosen leaves plan mode for asking; a rejected one stays", async () => {
    const t = await setup();
    await t.call["threads.update"]({ threadId: t.threadId, permissionMode: "plan" });
    const plan: ProviderRequest = { kind: "plan", toolKey: null, plan: "Ship it" };

    t.session.emit({ type: "request.opened", requestKey: "plan-1", request: plan });
    await t.call["requests.respond"]({
      requestId: (await t.pending()).id,
      response: { kind: "plan", approved: false, continueIn: null, feedback: "Smaller steps." },
    });
    expect((await t.snapshot()).thread.permissionMode).toBe("plan");

    t.session.emit({ type: "request.opened", requestKey: "plan-2", request: plan });
    await t.call["requests.respond"]({
      requestId: (await t.pending()).id,
      response: { kind: "plan", approved: true, continueIn: null, feedback: null },
    });
    expect((await t.snapshot()).thread.permissionMode).toBe("ask");
  });

  test("the adapter is always told the mode an approved plan continues in: the engine decides it", async () => {
    const t = await setup();
    const plan: ProviderRequest = { kind: "plan", toolKey: null, plan: "Ship it" };
    const approve = async (continueIn: PermissionMode | null) => {
      await t.call["requests.respond"]({
        requestId: (await t.pending()).id,
        response: { kind: "plan", approved: true, continueIn, feedback: null },
      });
      return t.session.responses.at(-1)?.response;
    };

    // In plan mode, with nothing chosen: back to asking.
    await t.call["threads.update"]({ threadId: t.threadId, permissionMode: "plan" });
    t.session.emit({ type: "request.opened", requestKey: "plan-1", request: plan });
    expect(await approve(null)).toMatchObject({ approved: true, continueIn: "ask" });

    // Not in plan mode (the agent planned on its own): the thread's mode is kept.
    await t.call["threads.update"]({ threadId: t.threadId, permissionMode: "accept_edits" });
    t.session.emit({ type: "request.opened", requestKey: "plan-2", request: plan });
    expect(await approve(null)).toMatchObject({ approved: true, continueIn: "accept_edits" });
    expect((await t.snapshot()).thread.permissionMode).toBe("accept_edits");

    // A choice is passed on as it is.
    t.session.emit({ type: "request.opened", requestKey: "plan-3", request: plan });
    expect(await approve("full_auto")).toMatchObject({ approved: true, continueIn: "full_auto" });
    expect((await t.snapshot()).thread.permissionMode).toBe("full_auto");
  });

  test("a request announced outside a turn is ignored", async () => {
    const t = await setup();
    t.session.finish();
    t.session.emit({ type: "request.opened", requestKey: "req-1", request: approval });
    const snapshot = await t.snapshot();
    expect(snapshot.pendingRequests).toEqual([]);
    expect(snapshot.thread.status).toBe("idle");
  });
});
