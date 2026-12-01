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

  it("treats always-allow as allow-once when it was not offered: no rule is installed", async () => {
    // Nothing suggested, and a standing rule forbidden: in both cases the request said
    // `alwaysAllowScope: null`, so an `allow_always` answer has nothing it may stand for.
    const cases = [
      {},
      {
        suppressAlwaysAllowRule: true,
        suggestions: [
          {
            type: "addRules",
            rules: [{ toolName: "Bash" }],
            behavior: "allow",
            destination: "session",
          },
        ],
      },
      // Suggestions that would not widen anything the request describes.
      {
        suggestions: [
          {
            type: "addRules",
            rules: [{ toolName: "Bash" }],
            behavior: "deny",
            destination: "session",
          },
        ],
      },
    ] satisfies { suppressAlwaysAllowRule?: boolean; suggestions?: PermissionUpdate[] }[];
    for (const context of cases) {
      const { sdk, session, take } = await withRunningTurn();
      const answer = sdk.current.askPermission("Bash", bashInput, {
        toolUseID: "toolu_1",
        ...context,
      });
      await flush();
      expect(take()[0]).toMatchObject({ request: { alwaysAllowScope: null } });
      await session.respond("control-toolu_1", {
        kind: "approval",
        decision: "allow_always",
        feedback: null,
      });
      await expect(answer).resolves.toEqual({
        behavior: "allow",
        updatedInput: bashInput,
        toolUseID: "toolu_1",
        decisionClassification: "user_temporary",
      });
    }
  });

  it("applies exactly what the request described: nothing the CLI suggested besides", async () => {
    const { sdk, session, take } = await withRunningTurn();
    const allowRule: PermissionUpdate = {
      type: "addRules",
      rules: [{ toolName: "Bash", ruleContent: "pnpm test:*" }],
      behavior: "allow",
      destination: "projectSettings",
    };
    const answer = sdk.current.askPermission("Bash", bashInput, {
      toolUseID: "toolu_1",
      suggestions: [
        allowRule,
        {
          type: "removeRules",
          rules: [{ toolName: "Bash" }],
          behavior: "deny",
          destination: "session",
        },
        { type: "setMode", mode: "bypassPermissions", destination: "session" },
      ],
    });
    await flush();
    expect(take()[0]).toMatchObject({
      request: { alwaysAllowScope: "`pnpm test:*` commands in this session" },
    });
    await session.respond("control-toolu_1", {
      kind: "approval",
      decision: "allow_always",
      feedback: null,
    });
    await expect(answer).resolves.toMatchObject({
      updatedPermissions: [{ ...allowRule, destination: "session" }],
    });
    // No mode changed, so there is nothing to tell the engine.
    expect(take()).toEqual([]);
  });

  it("an always-allow that switches the mode says so, and the session knows its new mode", async () => {
    const { sdk, session, take } = await withRunningTurn();
    const editInput = { file_path: "/work/project/a.ts", old_string: "a", new_string: "b" };
    const answer = sdk.current.askPermission("Edit", editInput, {
      toolUseID: "toolu_1",
      suggestions: [{ type: "setMode", mode: "acceptEdits", destination: "session" }],
    });
    await flush();
    expect(take().at(-1)).toMatchObject({
      request: { alwaysAllowScope: "all edits in this session" },
    });

    await session.respond("control-toolu_1", {
      kind: "approval",
      decision: "allow_always",
      feedback: null,
    });
    await expect(answer).resolves.toMatchObject({
      updatedPermissions: [{ type: "setMode", mode: "acceptEdits", destination: "session" }],
    });
    expect(take()).toEqual([{ type: "session.mode", permissionMode: "accept_edits" }]);

    // The CLI is in acceptEdits now: asking for it changes nothing, going back to ask does.
    await session.configure({ model: null, effort: null, permissionMode: "accept_edits" });
    expect(sdk.current.calls).toEqual([]);
    await session.configure({ model: null, effort: null, permissionMode: "ask" });
    expect(sdk.current.calls).toEqual(["setPermissionMode:default"]);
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

  it("refuses, without asking, a call made while no turn is running", async () => {
    const { sdk, completeTurn, take } = openTestSession();
    await completeTurn();
    take();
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
