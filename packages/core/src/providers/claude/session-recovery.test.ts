import { afterEach, describe, expect, it, vi } from "vitest";
import { INTERRUPT_TIMEOUT_MS } from "./session.ts";
import { generatedUuid, openTestSession } from "./session-harness.ts";
import {
  blockStart,
  eventTypes,
  flush,
  init,
  messageStart,
  resultError,
  resultSuccess,
  SESSION_ID,
  textDelta,
} from "./test-fixtures.ts";

afterEach(() => {
  vi.useRealTimers();
});

describe("interrupt", () => {
  it("asks the CLI to stop and reports the turn as interrupted when it confirms", async () => {
    const { sdk, session, start, take } = openTestSession();
    await start();
    sdk.current.send(init(), messageStart("msg_1"), blockStart(0, "text"), textDelta(0, "1\n2\n"));
    await flush();
    take();

    const interrupted = session.interrupt();
    await flush();
    expect(sdk.current.calls).toEqual(["interrupt"]);
    sdk.current.send(
      resultError("error_during_execution", { terminal_reason: "aborted_streaming" }),
    );
    await interrupted;

    expect(take()).toEqual([
      { type: "text.done", key: "msg_1:text:0", channel: "assistant", text: "1\n2\n" },
      { type: "turn.finished", outcome: { status: "interrupted" }, usage: null },
    ]);
    expect(sdk.current.closed).toBe(false);

    await session.startTurn({ text: "still there?", attachments: [] });
    expect(sdk.queries).toHaveLength(1);
  });

  it("replaces the CLI when it does not confirm within the timeout, then resumes", async () => {
    vi.useFakeTimers();
    const { sdk, session, start, take } = openTestSession();
    await start();
    sdk.current.send(init());
    await flush();
    take();

    const interrupted = session.interrupt();
    await vi.advanceTimersByTimeAsync(INTERRUPT_TIMEOUT_MS - 1);
    expect(take()).toEqual([]);
    expect(sdk.current.closed).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    await interrupted;
    expect(take()).toEqual([
      { type: "turn.finished", outcome: { status: "interrupted" }, usage: null },
    ]);
    const first = sdk.current;
    expect(first.closed).toBe(true);

    await session.startTurn({ text: "next", attachments: [] });
    expect(sdk.queries).toHaveLength(2);
    expect(sdk.current.options).toMatchObject({ resume: SESSION_ID });
    expect(sdk.current.received.map((message) => message.message.content)).toEqual(["next"]);
    expect(take()).toEqual([]);
  });

  it("does nothing when no turn is running", async () => {
    const { sdk, session, completeTurn, take } = openTestSession();
    await completeTurn();
    take();
    await session.interrupt();
    expect(sdk.current.calls).toEqual([]);
    expect(take()).toEqual([]);
  });
});

describe("a conversation that can no longer be resumed", () => {
  const notFound = "No conversation found with session ID: stored-session";

  it("starts fresh once, replays the message and warns that context was lost", async () => {
    const { sdk, session, take } = openTestSession({ resumeCursor: "stored-session" });
    await session.startTurn({ text: "carry on", attachments: [] });
    const stale = sdk.current;
    stale.send(resultError("error_during_execution", { errors: [notFound] }));
    await flush();

    expect(stale.closed).toBe(true);
    expect(sdk.queries).toHaveLength(2);
    expect(sdk.current.options).toMatchObject({ sessionId: generatedUuid(2) });
    expect(sdk.current.options).not.toHaveProperty("resume");
    expect(sdk.current.received.map((message) => message.message.content)).toEqual(["carry on"]);
    expect(take()).toEqual([
      {
        type: "notice",
        level: "warning",
        code: "generic",
        text: expect.stringContaining("could not be restored"),
      },
    ]);

    sdk.current.send(init(generatedUuid(2)), resultSuccess());
    await flush();
    expect(take()).toEqual([
      { type: "session.cursor", cursor: generatedUuid(2) },
      expect.objectContaining({ type: "turn.finished" }),
    ]);
  });

  it("does the same when the CLI just exits with that complaint", async () => {
    const { sdk, session, take } = openTestSession({ resumeCursor: "stored-session" });
    await session.startTurn({ text: "carry on", attachments: [] });
    sdk.current.exit(new Error(`Claude Code process exited with code 1: ${notFound}`));
    await flush();
    expect(sdk.queries).toHaveLength(2);
    expect(eventTypes(take())).toEqual(["notice"]);
  });

  it("gives up after one attempt", async () => {
    const { sdk, session, take } = openTestSession({ resumeCursor: "stored-session" });
    await session.startTurn({ text: "carry on", attachments: [] });
    sdk.current.send(resultError("error_during_execution", { errors: [notFound] }));
    await flush();
    take();
    sdk.current.send(resultError("error_during_execution", { errors: [notFound] }));
    await flush();
    expect(sdk.queries).toHaveLength(2);
    expect(take()).toEqual([
      {
        type: "turn.finished",
        outcome: { status: "failed", cause: "provider_error", error: notFound },
        usage: null,
      },
    ]);
  });
});

describe("the CLI exiting on its own", () => {
  it("fails the running turn, then reports the session closed", async () => {
    const { sdk, start, take } = openTestSession();
    await start();
    sdk.current.send(init());
    await flush();
    take();
    sdk.current.exit(new Error("Claude Code process exited with code 137"));
    await flush();
    const error = "Claude Code stopped unexpectedly: Claude Code process exited with code 137";
    expect(take()).toEqual([
      {
        type: "turn.finished",
        outcome: { status: "failed", cause: "provider_error", error },
        usage: null,
      },
      { type: "session.closed", error },
    ]);
  });

  it("reports a quiet close while idle, and reopens with resume on the next turn", async () => {
    const { sdk, session, completeTurn, take } = openTestSession();
    await completeTurn();
    take();
    sdk.current.exit();
    await flush();
    expect(take()).toEqual([{ type: "session.closed", error: null }]);

    await session.startTurn({ text: "back again", attachments: [] });
    expect(sdk.queries).toHaveLength(2);
    expect(sdk.current.options).toMatchObject({ resume: SESSION_ID });
  });
});
