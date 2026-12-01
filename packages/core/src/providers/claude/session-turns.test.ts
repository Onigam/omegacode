/**
 * Whose turn a `result` ends. Claude Code runs turns of its own (a background task settles,
 * a scheduled prompt fires) on the same stream as the turns the user starts, so a result is
 * matched to a turn, never just taken as "the turn is over".
 */
import { describe, expect, it } from "vitest";
import { openTestSession } from "./session-harness.ts";
import {
  assistant,
  eventTypes,
  flush,
  init,
  messageStart,
  resultError,
  resultSuccess,
  textBlock,
  toolUse,
} from "./test-fixtures.ts";

const fromTask = { origin: { kind: "task-notification" } } as const;
const bashInput = { command: "pnpm test" };

/** A session whose first turn is over, so the CLI is up and idle. */
async function idleSession() {
  const harness = openTestSession();
  await harness.completeTurn();
  harness.take();
  return harness;
}

describe("a turn Claude Code starts by itself", () => {
  it("is announced, and finished by its own result", async () => {
    const { sdk, take } = await idleSession();
    sdk.current.send(
      messageStart("msg_bg"),
      assistant("msg_bg", [textBlock("The build finished.")]),
      { ...resultSuccess(), ...fromTask },
    );
    await flush();
    expect(eventTypes(take())).toEqual(["turn.started", "usage", "text.done", "turn.finished"]);
  });

  it("can open requests and be interrupted like any other turn", async () => {
    const { sdk, session, take } = await idleSession();
    sdk.current.send(assistant("msg_bg", [toolUse("toolu_bg", "Bash", bashInput)]));
    await flush();
    expect(eventTypes(take())).toEqual(["turn.started", "tool.started"]);

    const answer = sdk.current.askPermission("Bash", bashInput, { toolUseID: "toolu_bg" });
    await flush();
    expect(eventTypes(take())).toEqual(["request.opened"]);
    await session.respond("control-toolu_bg", {
      kind: "approval",
      decision: "allow_once",
      feedback: null,
    });
    await expect(answer).resolves.toMatchObject({ behavior: "allow" });

    const interrupted = session.interrupt();
    await flush();
    expect(sdk.current.calls).toEqual(["interrupt"]);
    sdk.current.send({
      ...resultError("error_during_execution", { terminal_reason: "aborted_tools" }),
      ...fromTask,
    });
    await interrupted;
    expect(take().at(-1)).toEqual({
      type: "turn.finished",
      outcome: { status: "interrupted" },
      usage: null,
    });
  });

  it("is failed when the CLI dies in the middle of it", async () => {
    const { sdk, take } = await idleSession();
    sdk.current.send(messageStart("msg_bg"));
    await flush();
    sdk.current.exit(new Error("Claude Code process exited with code 137"));
    await flush();
    expect(eventTypes(take())).toEqual([
      "turn.started",
      "usage",
      "turn.finished",
      "session.closed",
    ]);
  });

  it("is not opened by a sub-agent's frames, a replayed message or the CLI's own notices", async () => {
    const { sdk, take } = await idleSession();
    const seen = assistant("msg_seen", [textBlock("Once.")]);
    sdk.current.send(
      messageStart("msg_sub", {}, "toolu_agent"),
      assistant("msg_sub", [toolUse("toolu_inner", "Read", { file_path: "a.ts" })], {
        parent_tool_use_id: "toolu_agent",
      }),
      assistant("msg_note", [textBlock("No response requested.")], { model: "<synthetic>" }),
      { type: "system", subtype: "status", status: null },
    );
    await flush();
    expect(eventTypes(take())).not.toContain("turn.started");

    // A snapshot seen twice starts one turn, not two.
    sdk.current.send(seen, resultSuccess(), seen);
    await flush();
    expect(eventTypes(take()).filter((type) => type === "turn.started")).toHaveLength(1);
  });
});

describe("a result and the turn it ends", () => {
  it("every user message is stamped with its own uuid", async () => {
    const { sdk, completeTurn } = openTestSession();
    await completeTurn("first");
    await completeTurn("second");
    const uuids = sdk.current.received.map((message) => message.uuid);
    expect(uuids.every((uuid) => uuid !== undefined)).toBe(true);
    expect(new Set(uuids).size).toBe(2);
  });

  it("the result of an autonomous turn does not end the user's turn waiting behind it", async () => {
    // The CLI began work of its own just as the user sent: the message waits in its queue.
    const { sdk, session, take } = await idleSession();
    await session.startTurn({ text: "and now this", attachments: [] });
    await flush();
    sdk.current.send(assistant("msg_bg", [textBlock("The build finished.")]), {
      ...resultSuccess(),
      ...fromTask,
    });
    await flush();
    expect(eventTypes(take())).toEqual(["text.done"]);

    // The user's turn is still running: requests reach the user, and its own result ends it.
    const uuid = sdk.current.received.at(-1)?.uuid;
    sdk.current.send({
      ...assistant("msg_user", [toolUse("toolu_1", "Bash", bashInput)]),
      user_message_uuid: uuid,
    });
    void sdk.current.askPermission("Bash", bashInput, { toolUseID: "toolu_1" });
    await flush();
    expect(eventTypes(take())).toEqual(["tool.started", "request.opened"]);
    sdk.current.send(resultSuccess());
    await flush();
    expect(eventTypes(take())).toEqual(["request.withdrawn", "turn.finished"]);
  });

  it("a user message the CLI folded into an autonomous turn is finished by that turn's result", async () => {
    const { sdk, session, take } = await idleSession();
    await session.startTurn({ text: "and now this", attachments: [] });
    await flush();
    const uuid = sdk.current.received.at(-1)?.uuid;
    sdk.current.send(
      assistant("msg_bg", [textBlock("The build finished.")]),
      // The CLI names the messages a reply answers: ours was taken into the running turn.
      {
        ...assistant("msg_bg2", [textBlock("And about your message…")]),
        user_message_uuids: [uuid],
      },
      { ...resultSuccess(), ...fromTask },
    );
    await flush();
    expect(eventTypes(take())).toEqual(["text.done", "text.done", "turn.finished"]);
  });

  it("two results in a row end one turn: the second belongs to nobody", async () => {
    const { sdk, start, take } = openTestSession();
    await start();
    sdk.current.send(init(), resultSuccess(), { ...resultSuccess(), ...fromTask });
    await flush();
    const types = eventTypes(take());
    expect(types.filter((type) => type === "turn.finished")).toHaveLength(1);
    expect(types).not.toContain("turn.started");
  });

  it("a CLI that says nothing about origins cannot hide a turn: the late one shows as its own", async () => {
    // An older CLI: the autonomous turn's result looks like any other and ends the user's
    // turn early. What matters is that the user's message, which runs next, is not invisible.
    const { sdk, session, take } = await idleSession();
    await session.startTurn({ text: "and now this", attachments: [] });
    await flush();
    sdk.current.send(assistant("msg_bg", [textBlock("The build finished.")]), resultSuccess());
    await flush();
    expect(eventTypes(take())).toEqual(["text.done", "turn.finished"]);

    sdk.current.send(assistant("msg_user", [toolUse("toolu_1", "Bash", bashInput)]));
    await flush();
    const answer = sdk.current.askPermission("Bash", bashInput, { toolUseID: "toolu_1" });
    await flush();
    expect(eventTypes(take())).toEqual(["turn.started", "tool.started", "request.opened"]);
    sdk.current.send(resultSuccess());
    await flush();
    await expect(answer).resolves.toMatchObject({ behavior: "deny" });
    expect(eventTypes(take())).toEqual(["request.withdrawn", "turn.finished"]);
  });

  it("an interrupt ends the user's turn with the next result, whoever's it was", async () => {
    const { sdk, session, take } = await idleSession();
    await session.startTurn({ text: "and now this", attachments: [] });
    await flush();
    const interrupted = session.interrupt();
    sdk.current.send({
      ...resultError("error_during_execution", { terminal_reason: "aborted_streaming" }),
      ...fromTask,
    });
    await interrupted;
    expect(take()).toEqual([
      { type: "turn.finished", outcome: { status: "interrupted" }, usage: null },
    ]);
  });
});
