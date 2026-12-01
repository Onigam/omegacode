import { describe, expect, it } from "vitest";
import { FAKE_BINARY, generatedUuid, openTestSession } from "./session-harness.ts";
import {
  assistant,
  blockStart,
  blockStop,
  eventTypes,
  flush,
  init,
  messageStart,
  resultSuccess,
  textBlock,
  textDelta,
  toolResult,
  toolUse,
} from "./test-fixtures.ts";

describe("starting", () => {
  it("starts the CLI lazily, on the first turn, with the user's own settings in force", async () => {
    const { sdk, session, events } = openTestSession();
    expect(sdk.queries).toHaveLength(0);

    await session.startTurn({ text: "hello", attachments: [] });
    await flush();

    expect(sdk.queries).toHaveLength(1);
    const { canUseTool, spawnClaudeCodeProcess, ...options } = sdk.current.options;
    expect(options).toEqual({
      cwd: "/work/project",
      pathToClaudeCodeExecutable: FAKE_BINARY,
      env: { PATH: "/usr/bin", HOME: "/home/test" },
      permissionMode: "default",
      includePartialMessages: true,
      systemPrompt: { type: "preset", preset: "claude_code" },
      tools: { type: "preset", preset: "claude_code" },
      settingSources: ["user", "project", "local"],
      thinking: { type: "adaptive", display: "summarized" },
      sessionId: generatedUuid(1),
    });
    expect(canUseTool).toBeTypeOf("function");
    expect(spawnClaudeCodeProcess).toBeTypeOf("function");
    expect(sdk.current.received).toEqual([
      {
        type: "user",
        parent_tool_use_id: null,
        uuid: generatedUuid(2),
        message: { role: "user", content: "hello" },
      },
    ]);
    // Nothing to resume yet: the CLI has not confirmed that the conversation exists.
    expect(events).toEqual([]);
  });

  it("announces a new conversation's cursor only when the CLI's init confirms it", async () => {
    const { sdk, start, take } = openTestSession();
    await start();
    expect(take()).toEqual([]);
    sdk.current.send(init(generatedUuid(1)));
    await flush();
    expect(take()).toEqual([{ type: "session.cursor", cursor: generatedUuid(1) }]);
  });

  it("a first turn that dies before init leaves nothing to resume: the next start is a new conversation", async () => {
    const { sdk, session, start, take } = openTestSession();
    await start();
    sdk.current.exit(new Error("Claude Code process exited with code 1"));
    await flush();
    expect(eventTypes(take())).toEqual(["turn.finished", "session.closed"]);

    await session.startTurn({ text: "again", attachments: [] });
    expect(sdk.queries).toHaveLength(2);
    expect(sdk.current.options).not.toHaveProperty("resume");
    expect(sdk.current.options).toHaveProperty("sessionId");
    // And so no "the earlier conversation could not be restored" warning either.
    expect(take()).toEqual([]);
  });

  it("resumes a stored conversation and announces its cursor from init", async () => {
    const { sdk, session, take } = openTestSession({ resumeCursor: "stored-session" });
    await session.startTurn({ text: "hi", attachments: [] });
    expect(sdk.current.options).toMatchObject({ resume: "stored-session" });
    expect(sdk.current.options).not.toHaveProperty("sessionId");
    expect(take()).toEqual([]);

    sdk.current.send(init("stored-session"), init("stored-session"));
    await flush();
    expect(take()).toEqual([{ type: "session.cursor", cursor: "stored-session" }]);

    sdk.current.send(init("forked-session"));
    await flush();
    expect(take()).toEqual([{ type: "session.cursor", cursor: "forked-session" }]);
  });

  it.each([
    ["ask", "default"],
    ["accept_edits", "acceptEdits"],
    ["plan", "plan"],
  ] as const)(
    "maps permission mode %s to %s without the skip-permissions switch",
    async (mode, sdkMode) => {
      const { sdk, session } = openTestSession({ permissionMode: mode });
      await session.startTurn({ text: "hi", attachments: [] });
      expect(sdk.current.options.permissionMode).toBe(sdkMode);
      expect(sdk.current.options).not.toHaveProperty("allowDangerouslySkipPermissions");
    },
  );

  it("allows skipping permissions only in full_auto, and passes model and effort when set", async () => {
    const { sdk, session } = openTestSession({
      permissionMode: "full_auto",
      model: "opus",
      effort: "max",
    });
    await session.startTurn({ text: "hi", attachments: [] });
    expect(sdk.current.options).toMatchObject({
      permissionMode: "bypassPermissions",
      allowDangerouslySkipPermissions: true,
      model: "opus",
      effort: "max",
    });
  });

  it("does not send the model list's `default` entry as a model id", async () => {
    const { sdk, session } = openTestSession({ model: "default" });
    await session.startTurn({ text: "hi", attachments: [] });
    expect(sdk.current.options).not.toHaveProperty("model");
  });

  it("rejects the turn when Claude Code cannot be found", async () => {
    const { sdk, session } = openTestSession({}, { resolveBinary: () => Promise.resolve(null) });
    await expect(session.startTurn({ text: "hi", attachments: [] })).rejects.toThrow(/not found/);
    expect(sdk.queries).toHaveLength(0);
  });

  it("rejects a second turn while one is running", async () => {
    const { session, start } = openTestSession();
    await start();
    await expect(session.startTurn({ text: "again", attachments: [] })).rejects.toThrow(
      /already running/,
    );
  });
});

describe("attachments", () => {
  it("sends what it can and tells the user what was left out", async () => {
    const { sdk, session, take } = openTestSession(
      {},
      {
        files: {
          size: (filePath) =>
            filePath === "/shots/ok.png"
              ? Promise.resolve(10)
              : Promise.reject(new Error("ENOENT")),
          read: () => Promise.resolve(Buffer.from("png")),
        },
      },
    );
    await session.startTurn({
      text: "compare these",
      attachments: [
        { kind: "image", path: "/shots/ok.png", name: "ok.png", mediaType: "image/png" },
        { kind: "image", path: "/shots/gone.png", name: "gone.png", mediaType: "image/png" },
        { kind: "file", path: "/work/project/spec.md", name: "spec.md", mediaType: null },
      ],
    });
    await flush();
    expect(sdk.current.received[0]?.message.content).toEqual([
      {
        type: "image",
        source: {
          type: "base64",
          media_type: "image/png",
          data: Buffer.from("png").toString("base64"),
        },
      },
      { type: "text", text: "compare these\n\nAttached file: /work/project/spec.md" },
    ]);
    expect(take()).toEqual([
      {
        type: "notice",
        level: "warning",
        code: "generic",
        text: 'Skipped "gone.png": the file could not be read.',
      },
    ]);
  });
});

describe("a turn", () => {
  it("maps the CLI's messages to events and finishes with usage", async () => {
    const { sdk, start, take } = openTestSession();
    await start("list files");
    take();

    sdk.current.send(
      init(),
      messageStart("msg_1", { input_tokens: 4, output_tokens: 1 }),
      blockStart(0, "text"),
      textDelta(0, "Looking"),
      blockStop(0),
      assistant("msg_1", [textBlock("Looking")]),
      assistant("msg_1", [toolUse("toolu_1", "Read", { file_path: "/work/project/a.ts" })]),
      toolResult("toolu_1", "contents"),
      { type: "tool_progress", tool_use_id: "toolu_1" },
      { type: "system", subtype: "something_new" },
      resultSuccess(),
    );
    await flush();

    const events = take();
    expect(eventTypes(events)).toEqual([
      "session.cursor",
      "usage",
      "text.delta",
      "text.done",
      "tool.started",
      "tool.updated",
      "turn.finished",
    ]);
    expect(events.at(-1)).toEqual({
      type: "turn.finished",
      outcome: { status: "completed" },
      usage: {
        inputTokens: 10,
        outputTokens: 5,
        cacheReadTokens: 100,
        cacheWriteTokens: 20,
        contextTokens: 5,
        contextWindow: 200_000,
      },
    });
  });

  it("keeps one CLI across turns", async () => {
    const { sdk, completeTurn } = openTestSession();
    await completeTurn("first");
    await completeTurn("second");
    expect(sdk.queries).toHaveLength(1);
    expect(sdk.current.received.map((message) => message.message.content)).toEqual([
      "first",
      "second",
    ]);
  });

  it("fails with auth_required when the CLI reports a failed sign-in", async () => {
    const { sdk, start, take } = openTestSession();
    await start();
    take();
    sdk.current.send(
      assistant("msg_s", [textBlock("Invalid API key · Please run /login")], {
        model: "<synthetic>",
        error: "authentication_failed",
      }),
      resultSuccess({ is_error: true, result: "Invalid API key · Please run /login" }),
    );
    await flush();
    expect(take()).toEqual([
      {
        type: "turn.finished",
        outcome: {
          status: "failed",
          cause: "auth_required",
          error: "Invalid API key · Please run /login",
        },
        usage: expect.any(Object),
      },
    ]);
  });
});

describe("close", () => {
  it("is idempotent, stops the CLI and silences everything afterwards", async () => {
    const { sdk, session, start, events } = openTestSession();
    await start();
    sdk.current.send(init());
    await flush();
    const before = events.length;

    await Promise.all([session.close(), session.close()]);
    await session.close();
    expect(sdk.current.calls.filter((call) => call === "close")).toHaveLength(1);

    sdk.current.send(assistant("msg_1", [textBlock("too late")]), resultSuccess());
    sdk.current.exit(new Error("killed"));
    await flush();
    expect(events).toHaveLength(before);

    await expect(session.startTurn({ text: "x", attachments: [] })).rejects.toThrow(/closed/);
    await expect(
      session.respond("any", { kind: "approval", decision: "deny", feedback: null }),
    ).rejects.toThrow(/closed/);
    await session.interrupt();
    await session.configure({ model: "opus", effort: null, permissionMode: "ask" });
    expect(events).toHaveLength(before);
  });

  it("tells a running turn to stop before closing, so the CLI does not work on while it shuts down", async () => {
    const { sdk, session, start } = openTestSession();
    await start();
    sdk.current.send(init());
    await flush();
    await session.close();
    expect(sdk.current.calls).toEqual(["interrupt", "close"]);

    // Nothing to stop when idle.
    const idle = openTestSession();
    await idle.completeTurn();
    await idle.session.close();
    expect(idle.sdk.current.calls).toEqual(["close"]);
  });

  it("releases an interrupt that was still waiting", async () => {
    const { session, start } = openTestSession();
    await start();
    const interrupted = session.interrupt();
    await session.close();
    await expect(interrupted).resolves.toBeUndefined();
  });

  it("can close a session that never started", async () => {
    const { sdk, session, events } = openTestSession();
    await session.close();
    expect(sdk.queries).toHaveLength(0);
    expect(events).toEqual([]);
  });
});
