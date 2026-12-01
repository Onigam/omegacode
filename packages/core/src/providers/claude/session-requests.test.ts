import { describe, expect, it } from "vitest";
import type { PermissionUpdate } from "./sdk.ts";
import { openTestSession } from "./session-harness.ts";
import {
  assistant,
  eventTypes,
  flush,
  init,
  resultSuccess,
  toolResult,
  toolUse,
} from "./test-fixtures.ts";

const bashInput = { command: "pnpm test", description: "Run the tests" };

/** A session with a turn running and a Bash call announced, ready to be asked about. */
async function withRunningTurn(options: Parameters<typeof openTestSession>[0] = {}) {
  const harness = openTestSession(options);
  await harness.start();
  harness.sdk.current.send(init(), assistant("msg_1", [toolUse("toolu_1", "Bash", bashInput)]));
  await flush();
  harness.take();
  return harness;
}

describe("approvals", () => {
  it("opens an approval request and allows the call once", async () => {
    const { sdk, session, take } = await withRunningTurn();
    const answer = sdk.current.askPermission("Bash", bashInput, {
      toolUseID: "toolu_1",
      decisionReason: "This command requires approval",
    });
    await flush();
    expect(take()).toEqual([
      {
        type: "request.opened",
        requestKey: "control-toolu_1",
        request: {
          kind: "approval",
          toolKey: "toolu_1",
          toolName: "Bash",
          detail: {
            type: "command",
            command: "pnpm test",
            cwd: null,
            output: "",
            outputTruncated: false,
            exitCode: null,
          },
          reason: "This command requires approval",
          alwaysAllowScope: null,
        },
      },
    ]);

    await session.respond("control-toolu_1", {
      kind: "approval",
      decision: "allow_once",
      feedback: null,
    });
    await expect(answer).resolves.toEqual({
      behavior: "allow",
      updatedInput: bashInput,
      toolUseID: "toolu_1",
      decisionClassification: "user_temporary",
    });
  });

  it("announces the tool call itself when the request arrives before its message", async () => {
    const { sdk, start, take } = openTestSession();
    await start();
    take();
    void sdk.current.askPermission("Bash", bashInput, { toolUseID: "toolu_early" });
    await flush();
    sdk.current.send(assistant("msg_1", [toolUse("toolu_early", "Bash", bashInput)]));
    await flush();
    expect(eventTypes(take())).toEqual(["tool.started", "request.opened"]);
  });

  it("allows always for this session only, using the CLI's suggestions", async () => {
    const { sdk, session, take } = await withRunningTurn();
    const suggestions: PermissionUpdate[] = [
      {
        type: "addRules",
        rules: [{ toolName: "Bash", ruleContent: "pnpm test:*" }],
        behavior: "allow",
        destination: "localSettings",
      },
    ];
    const answer = sdk.current.askPermission("Bash", bashInput, {
      toolUseID: "toolu_1",
      suggestions,
    });
    await flush();
    const [opened] = take();
    expect(opened).toMatchObject({
      request: { alwaysAllowScope: "`pnpm test:*` commands in this session" },
    });

    await session.respond("control-toolu_1", {
      kind: "approval",
      decision: "allow_always",
      feedback: null,
    });
    await expect(answer).resolves.toEqual({
      behavior: "allow",
      updatedInput: bashInput,
      toolUseID: "toolu_1",
      decisionClassification: "user_permanent",
      updatedPermissions: [
        {
          type: "addRules",
          rules: [{ toolName: "Bash", ruleContent: "pnpm test:*" }],
          behavior: "allow",
          destination: "session",
        },
      ],
    });
  });

  it("falls back to a session rule for the tool when the CLI suggested nothing", async () => {
    const { sdk, session } = await withRunningTurn();
    const answer = sdk.current.askPermission("Bash", bashInput, { toolUseID: "toolu_1" });
    await flush();
    await session.respond("control-toolu_1", {
      kind: "approval",
      decision: "allow_always",
      feedback: null,
    });
    await expect(answer).resolves.toMatchObject({
      behavior: "allow",
      updatedPermissions: [
        {
          type: "addRules",
          rules: [{ toolName: "Bash" }],
          behavior: "allow",
          destination: "session",
        },
      ],
    });
  });

  it("does not offer always-allow when the CLI forbids a standing rule", async () => {
    const { sdk, take } = await withRunningTurn();
    void sdk.current.askPermission("Bash", bashInput, {
      toolUseID: "toolu_1",
      suppressAlwaysAllowRule: true,
      suggestions: [{ type: "setMode", mode: "acceptEdits", destination: "session" }],
      blockedPath: "/etc/hosts",
    });
    await flush();
    expect(take()[0]).toMatchObject({
      request: { alwaysAllowScope: null, reason: "Needs access to /etc/hosts" },
    });
  });

  it("denies with the user's feedback, without interrupting, and marks the call denied", async () => {
    const { sdk, session, take } = await withRunningTurn();
    const answer = sdk.current.askPermission("Bash", bashInput, { toolUseID: "toolu_1" });
    await flush();
    take();
    await session.respond("control-toolu_1", {
      kind: "approval",
      decision: "deny",
      feedback: "Use vitest directly",
    });
    await expect(answer).resolves.toEqual({
      behavior: "deny",
      message: "Use vitest directly",
      toolUseID: "toolu_1",
      decisionClassification: "user_reject",
    });

    sdk.current.send(toolResult("toolu_1", "Use vitest directly", { isError: true }));
    await flush();
    expect(take()).toEqual([
      { type: "tool.updated", key: "toolu_1", status: "denied", error: "Use vitest directly" },
    ]);
  });

  it("denies with a default message when no feedback was given", async () => {
    const { sdk, session } = await withRunningTurn();
    const answer = sdk.current.askPermission("Bash", bashInput, { toolUseID: "toolu_1" });
    await flush();
    await session.respond("control-toolu_1", {
      kind: "approval",
      decision: "deny",
      feedback: "  ",
    });
    await expect(answer).resolves.toMatchObject({
      behavior: "deny",
      message: "The user denied this action.",
    });
  });

  it("withdraws the request when the CLI stops waiting for it", async () => {
    const { sdk, session, take } = await withRunningTurn();
    const abort = new AbortController();
    const answer = sdk.current.askPermission("Bash", bashInput, {
      toolUseID: "toolu_1",
      signal: abort.signal,
    });
    await flush();
    take();

    abort.abort();
    await expect(answer).resolves.toMatchObject({ behavior: "deny" });
    expect(take()).toEqual([{ type: "request.withdrawn", requestKey: "control-toolu_1" }]);
    await expect(
      session.respond("control-toolu_1", {
        kind: "approval",
        decision: "allow_once",
        feedback: null,
      }),
    ).rejects.toThrow(/No pending request/);
  });

  it("refuses, without asking, a call made while no turn of ours is running", async () => {
    const { sdk, completeTurn, take } = openTestSession();
    await completeTurn();
    take();
    // Claude Code can start work by itself, for instance when a background task ends.
    const answer = sdk.current.askPermission("Bash", bashInput, { toolUseID: "toolu_bg" });
    await expect(answer).resolves.toMatchObject({ behavior: "deny" });
    expect(take()).toEqual([]);
  });

  it("rejects a response for an unknown key or of the wrong kind", async () => {
    const { sdk, session } = await withRunningTurn();
    void sdk.current.askPermission("Bash", bashInput, { toolUseID: "toolu_1" });
    await flush();
    await expect(
      session.respond("nope", { kind: "approval", decision: "allow_once", feedback: null }),
    ).rejects.toThrow('No pending request with key "nope".');
    await expect(
      session.respond("control-toolu_1", { kind: "question", answers: [] }),
    ).rejects.toThrow(/cannot take a question response/);
    // The mismatched answer left the request open.
    await expect(
      session.respond("control-toolu_1", {
        kind: "approval",
        decision: "allow_once",
        feedback: null,
      }),
    ).resolves.toBeUndefined();
  });

  it("withdraws pending requests on interrupt, on close, and when the turn ends", async () => {
    for (const end of ["interrupt", "close", "result"] as const) {
      const { sdk, session, take } = await withRunningTurn();
      const answer = sdk.current.askPermission("Bash", bashInput, { toolUseID: "toolu_1" });
      await flush();
      take();
      if (end === "interrupt") void session.interrupt();
      else if (end === "close") void session.close();
      else sdk.current.send(resultSuccess());
      await flush();
      await expect(answer).resolves.toMatchObject({ behavior: "deny" });
      expect(take()[0]).toEqual({ type: "request.withdrawn", requestKey: "control-toolu_1" });
    }
  });
});
