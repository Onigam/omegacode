/**
 * The reviewer's scenario, end to end (engine over the real Claude adapter): Claude Code
 * starts a turn by itself under an idle thread, and the user sends a message while it runs.
 * Each result must end the turn it belongs to, and no work may run outside a turn.
 */
import type { ThreadId } from "@omegacode/contracts";
import { afterEach, describe, expect, test } from "vitest";
import {
  assistant,
  init,
  resultSuccess,
  textBlock,
  toolUse,
} from "./providers/claude/test-fixtures.ts";
import { type ClaudeTestEngine, createClaudeTestEngine } from "./testing/claude-harness.ts";

const engines: ClaudeTestEngine[] = [];
afterEach(async () => {
  for (const engine of engines.splice(0)) await engine.t.cleanup();
});

const fromTask = { origin: { kind: "task-notification" } } as const;
const bashInput = { command: "pnpm test" };

async function idleThread(): Promise<ClaudeTestEngine & { threadId: ThreadId }> {
  const harness = createClaudeTestEngine();
  engines.push(harness);
  const { t, sdk } = harness;
  const { thread } = await t.thread();
  await t.call["threads.open"]({ threadId: thread.id });
  await t.call["turns.send"]({ threadId: thread.id, text: "build it", attachments: [] });
  await t.settle();
  sdk.current.send(init(), resultSuccess());
  await t.settle();
  return { ...harness, threadId: thread.id };
}

describe("a user message sent while Claude Code runs a turn of its own", () => {
  test("waits for that turn, then runs as the next one and is ended by its own result", async () => {
    const { t, sdk, threadId } = await idleThread();
    const open = () => t.call["threads.open"]({ threadId });
    const texts = () => sdk.current.received.map((message) => message.message.content);

    // A background task settles: the CLI starts working by itself.
    sdk.current.send(assistant("msg_bg", [textBlock("The build failed. Looking into it.")]));
    await t.settle();
    let snapshot = await open();
    expect(snapshot.thread.status).toBe("running");
    expect(snapshot.turns.map((turn) => turn.status)).toEqual(["completed", "running"]);

    // The user sends. The message is held: the agent is given one turn at a time.
    await t.call["turns.send"]({ threadId, text: "run the tests too", attachments: [] });
    await t.settle();
    expect(texts()).toEqual(["build it"]);

    // The autonomous turn's result ends the autonomous turn, and only then is the message sent.
    sdk.current.send({ ...resultSuccess(), ...fromTask });
    await t.settle();
    expect(texts()).toEqual(["build it", "run the tests too"]);
    snapshot = await open();
    expect(snapshot.turns.map((turn) => turn.status)).toEqual([
      "completed",
      "completed",
      "running",
    ]);
    expect(snapshot.thread.status).toBe("running");
    expect(snapshot.items.at(-1)).toMatchObject({
      kind: "user_message",
      text: "run the tests too",
      turnId: snapshot.turns[2]?.id,
    });

    // While the user's message runs the thread is not "idle": approvals reach the user…
    sdk.current.send(assistant("msg_user", [toolUse("toolu_1", "Bash", bashInput)]));
    await t.settle();
    const answer = sdk.current.askPermission("Bash", bashInput, { toolUseID: "toolu_1" });
    await t.settle();
    snapshot = await open();
    expect(snapshot.thread.status).toBe("awaiting_input");
    const [request] = snapshot.pendingRequests;
    if (!request) throw new Error("The approval never reached the user");
    await t.call["requests.respond"]({
      requestId: request.id,
      response: { kind: "approval", decision: "allow_once", feedback: null },
    });
    await expect(answer).resolves.toMatchObject({ behavior: "allow" });

    // …and its own result ends it.
    sdk.current.send(resultSuccess());
    await t.settle();
    snapshot = await open();
    expect(snapshot.turns.map((turn) => turn.status)).toEqual([
      "completed",
      "completed",
      "completed",
    ]);
    expect(snapshot.thread.status).toBe("idle");
  });

  test("an autonomous turn under an idle thread can be interrupted", async () => {
    const { t, sdk, threadId } = await idleThread();
    sdk.current.send(assistant("msg_bg", [toolUse("toolu_bg", "Bash", bashInput)]));
    await t.settle();
    const interrupting = t.call["turns.interrupt"]({ threadId });
    await t.settle();
    expect(sdk.current.calls).toEqual(["interrupt"]);
    sdk.current.send({
      type: "result",
      subtype: "error_during_execution",
      is_error: true,
      terminal_reason: "aborted_tools",
      ...fromTask,
    });
    await interrupting;
    const snapshot = await t.call["threads.open"]({ threadId });
    expect(snapshot.turns.at(-1)).toMatchObject({ status: "interrupted" });
    expect(snapshot.thread.status).toBe("idle");
  });
});
