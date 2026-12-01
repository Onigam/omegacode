import { describe, expect, it } from "vitest";
import { openTestSession } from "./session-harness.ts";
import { eventTypes, flush, init, resultSuccess, toolResult } from "./test-fixtures.ts";

describe("questions", () => {
  const input = {
    questions: [
      {
        question: "Which test runner?",
        header: "Runner",
        multiSelect: false,
        options: [
          { label: "vitest", description: "Fast" },
          { label: "jest", description: "" },
        ],
      },
      {
        question: "Which targets?",
        header: "",
        multiSelect: true,
        options: [{ label: "node" }, { label: "web" }],
      },
    ],
  };

  it("opens a question request and returns the answers keyed by question text", async () => {
    const { sdk, session, start, take } = openTestSession();
    await start();
    take();
    const answer = sdk.current.askPermission("AskUserQuestion", input, { toolUseID: "toolu_q" });
    await flush();
    expect(take().at(-1)).toEqual({
      type: "request.opened",
      requestKey: "control-toolu_q",
      request: {
        kind: "question",
        toolKey: null,
        questions: [
          {
            header: "Runner",
            question: "Which test runner?",
            multiSelect: false,
            options: [
              { label: "vitest", description: "Fast" },
              { label: "jest", description: null },
            ],
          },
          {
            header: null,
            question: "Which targets?",
            multiSelect: true,
            options: [
              { label: "node", description: null },
              { label: "web", description: null },
            ],
          },
        ],
      },
    });

    await session.respond("control-toolu_q", {
      kind: "question",
      answers: [["vitest"], ["node", "web"]],
    });
    await expect(answer).resolves.toEqual({
      behavior: "allow",
      toolUseID: "toolu_q",
      updatedInput: {
        ...input,
        answers: { "Which test runner?": "vitest", "Which targets?": "node, web" },
      },
    });
  });

  it("keeps the answer to a question whose text is the name of an inherited property", async () => {
    const { sdk, session, start } = openTestSession();
    await start();
    const odd = {
      questions: [{ question: "__proto__", multiSelect: false, options: [{ label: "yes" }] }],
    };
    const answer = sdk.current.askPermission("AskUserQuestion", odd, { toolUseID: "toolu_q" });
    await flush();
    await session.respond("control-toolu_q", { kind: "question", answers: [["yes"]] });
    // Through JSON, as it travels to the CLI.
    expect(JSON.stringify(await answer)).toContain('"answers":{"__proto__":"yes"}');
  });
});

describe("plans", () => {
  const plan = {
    plan: "1. Add README.md\n2. Mention it in the index",
    planFilePath: "/plans/p.md",
  };

  it("opens a plan request; approving allows the tool and carries the next mode with it", async () => {
    const { sdk, session, start, take } = openTestSession({ permissionMode: "plan" });
    await start();
    take();
    const answer = sdk.current.askPermission("ExitPlanMode", plan, { toolUseID: "toolu_p" });
    await flush();
    // The plan is kept in the conversation as text, and no raw tool row is shown for it.
    expect(take()).toEqual([
      { type: "text.done", key: "toolu_p:plan", channel: "assistant", text: plan.plan },
      {
        type: "request.opened",
        requestKey: "control-toolu_p",
        request: { kind: "plan", toolKey: null, plan: plan.plan },
      },
    ]);

    await session.respond("control-toolu_p", {
      kind: "plan",
      approved: true,
      continueIn: "accept_edits",
      feedback: null,
    });
    // No updatedInput: echoing the injected plan back would mark it as edited by the user.
    await expect(answer).resolves.toEqual({
      behavior: "allow",
      toolUseID: "toolu_p",
      decisionClassification: "user_temporary",
      updatedPermissions: [{ type: "setMode", mode: "acceptEdits", destination: "session" }],
    });

    // The session now considers accept_edits applied: confirming it sends nothing more.
    await session.configure({ model: null, effort: null, permissionMode: "accept_edits" });
    expect(sdk.current.calls).toEqual([]);
  });

  it("cannot enter full_auto live: approves, then restarts the CLI in that mode after the turn", async () => {
    const { sdk, session, start, take } = openTestSession({ permissionMode: "plan" });
    await start();
    sdk.current.send(init());
    await flush();
    const answer = sdk.current.askPermission("ExitPlanMode", plan, { toolUseID: "toolu_p" });
    await flush();
    await session.respond("control-toolu_p", {
      kind: "plan",
      approved: true,
      continueIn: "full_auto",
      feedback: null,
    });
    const result = await answer;
    expect(result).toMatchObject({ behavior: "allow" });
    expect(result).not.toHaveProperty("updatedPermissions");
    expect(sdk.current.closed).toBe(false);

    take();
    sdk.current.send(toolResult("toolu_p", "User has approved your plan."), resultSuccess());
    await flush();
    expect(eventTypes(take())).toEqual(["turn.finished"]);
    expect(sdk.current.closed).toBe(true);

    await session.startTurn({ text: "go on", attachments: [] });
    expect(sdk.queries).toHaveLength(2);
    expect(sdk.current.options).toMatchObject({
      permissionMode: "bypassPermissions",
      allowDangerouslySkipPermissions: true,
      resume: expect.any(String),
    });
  });

  it("rejecting keeps plan mode and tells the agent what to change", async () => {
    const { sdk, session, start } = openTestSession({ permissionMode: "plan" });
    await start();
    const answer = sdk.current.askPermission("ExitPlanMode", plan, { toolUseID: "toolu_p" });
    await flush();
    await session.respond("control-toolu_p", {
      kind: "plan",
      approved: false,
      continueIn: null,
      feedback: "Make it three steps",
    });
    await expect(answer).resolves.toEqual({
      behavior: "deny",
      message: "The user wants changes to the plan: Make it three steps",
      toolUseID: "toolu_p",
      decisionClassification: "user_reject",
    });
    await session.configure({ model: null, effort: null, permissionMode: "plan" });
    expect(sdk.current.calls).toEqual([]);
  });
});
