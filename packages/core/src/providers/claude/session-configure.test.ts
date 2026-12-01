import { describe, expect, it } from "vitest";
import { openTestSession } from "./session-harness.ts";
import { eventTypes, flush, init, resultSuccess, SESSION_ID } from "./test-fixtures.ts";

describe("configure", () => {
  it("only remembers the settings while no CLI is running", async () => {
    const { sdk, session } = openTestSession();
    await session.configure({ model: "opus", effort: "high", permissionMode: "accept_edits" });
    expect(sdk.queries).toHaveLength(0);

    await session.startTurn({ text: "hi", attachments: [] });
    expect(sdk.current.options).toMatchObject({
      model: "opus",
      effort: "high",
      permissionMode: "acceptEdits",
    });
  });

  it("changes model, effort and permission mode on the running CLI, and only what changed", async () => {
    const { sdk, session, completeTurn } = openTestSession();
    await completeTurn();

    await session.configure({ model: "sonnet", effort: "max", permissionMode: "accept_edits" });
    expect(sdk.current.calls).toEqual([
      "setPermissionMode:acceptEdits",
      "setModel:sonnet",
      "effort:max",
    ]);

    await session.configure({ model: "sonnet", effort: null, permissionMode: "accept_edits" });
    await session.configure({ model: null, effort: null, permissionMode: "accept_edits" });
    expect(sdk.current.calls.slice(3)).toEqual(["effort:(default)", "setModel:(default)"]);
    expect(sdk.current.closed).toBe(false);
  });

  it("applies live controls during a turn as well", async () => {
    const { sdk, session, start } = openTestSession();
    await start();
    await session.configure({ model: null, effort: null, permissionMode: "accept_edits" });
    expect(sdk.current.calls).toEqual(["setPermissionMode:acceptEdits"]);
  });

  it("restarts an idle CLI, resuming the conversation, when a change is refused", async () => {
    const { sdk, session, completeTurn, take } = openTestSession();
    await completeTurn();
    take();
    const first = sdk.current;
    first.refuse.add("effort");

    await session.configure({ model: null, effort: "low", permissionMode: "ask" });
    expect(first.closed).toBe(true);
    // Deliberate: not an event for the engine.
    expect(take()).toEqual([]);

    await session.startTurn({ text: "next", attachments: [] });
    expect(sdk.queries).toHaveLength(2);
    expect(sdk.current.options).toMatchObject({ effort: "low", resume: SESSION_ID });
  });

  it("restarts for full_auto, which the CLI only enters when started with it", async () => {
    const { sdk, session, completeTurn } = openTestSession();
    await completeTurn();
    await session.configure({ model: null, effort: null, permissionMode: "full_auto" });
    expect(sdk.current.calls).toEqual(["close"]);

    await session.startTurn({ text: "next", attachments: [] });
    sdk.current.send(init(), resultSuccess());
    await flush();
    // Started with leave to bypass, so it can also go back and forth live.
    await session.configure({ model: null, effort: null, permissionMode: "ask" });
    await session.configure({ model: null, effort: null, permissionMode: "full_auto" });
    expect(sdk.current.calls).toEqual([
      "setPermissionMode:default",
      "setPermissionMode:bypassPermissions",
    ]);
    expect(sdk.queries).toHaveLength(2);
  });

  it("never restarts mid-turn: the CLI is replaced at the turn boundary", async () => {
    const { sdk, session, start, take } = openTestSession();
    await start();
    sdk.current.send(init());
    await flush();
    take();
    const first = sdk.current;

    await session.configure({ model: null, effort: null, permissionMode: "full_auto" });
    expect(first.closed).toBe(false);

    first.send(resultSuccess());
    await flush();
    expect(eventTypes(take())).toEqual(["turn.finished"]);
    expect(first.closed).toBe(true);

    await session.startTurn({ text: "next", attachments: [] });
    expect(sdk.current.options).toMatchObject({
      permissionMode: "bypassPermissions",
      resume: SESSION_ID,
    });
  });
});
