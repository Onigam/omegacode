import { describe, expect, it } from "vitest";
import { ofType, useMapper } from "./mapper-harness.ts";
import {
  apiRetry,
  assistant,
  blockStart,
  blockStop,
  compactBoundary,
  eventTypes,
  init,
  MODEL,
  messageDelta,
  messageStart,
  resultSuccess,
  SESSION_ID,
  status,
  textBlock,
  textDelta,
  thinkingBlock,
  thinkingDelta,
  toolUse,
} from "./test-fixtures.ts";

const harness = useMapper();

describe("assistant text", () => {
  it("streams deltas, then finishes each key exactly once without repeating text", () => {
    const events = harness.run(
      messageStart("msg_1"),
      blockStart(0, "text"),
      textDelta(0, "Hello"),
      textDelta(0, ", world"),
      blockStop(0),
      assistant("msg_1", [textBlock("Hello, world")]),
    );
    const text = events.filter((event) => event.type !== "usage");
    expect(text).toEqual([
      { type: "text.delta", key: "msg_1:text:0", channel: "assistant", delta: "Hello" },
      { type: "text.delta", key: "msg_1:text:0", channel: "assistant", delta: ", world" },
      { type: "text.done", key: "msg_1:text:0", channel: "assistant", text: "Hello, world" },
    ]);
  });

  it("finishes from the snapshot when the stream's end never arrived", () => {
    const events = harness.run(
      messageStart("msg_1"),
      blockStart(0, "text"),
      textDelta(0, "Hel"),
      assistant("msg_1", [textBlock("Hello")]),
      blockStop(0),
    );
    expect(ofType(events, "text.done")).toEqual([
      { type: "text.done", key: "msg_1:text:0", channel: "assistant", text: "Hello" },
    ]);
  });

  it("emits a single done for a message that was never streamed", () => {
    expect(harness.run(assistant("msg_9", [textBlock("Short answer")]))).toEqual([
      { type: "text.done", key: "msg_9:text:0", channel: "assistant", text: "Short answer" },
    ]);
  });

  it("corrects the text under the same key when the snapshot differs from the stream", () => {
    const events = harness.run(
      messageStart("msg_1"),
      blockStart(0, "text"),
      textDelta(0, "Part"),
      blockStop(0),
      assistant("msg_1", [textBlock("Partial no more")]),
    );
    expect(ofType(events, "text.done").map((event) => [event.key, event.text])).toEqual([
      ["msg_1:text:0", "Part"],
      ["msg_1:text:0", "Partial no more"],
    ]);
  });

  it("pairs the n-th streamed block with the n-th snapshot of the same message", () => {
    // The API indexes blocks 0..2; each snapshot message carries one block at position 0.
    const events = harness.run(
      messageStart("msg_1"),
      blockStart(0, "text"),
      textDelta(0, "First"),
      blockStop(0),
      assistant("msg_1", [textBlock("First")]),
      assistant("msg_1", [toolUse("toolu_1", "Read", { file_path: "/a" })]),
      blockStart(2, "text"),
      textDelta(2, "Second"),
      blockStop(2),
      assistant("msg_1", [textBlock("Second")]),
    );
    expect(ofType(events, "text.done").map((event) => [event.key, event.text])).toEqual([
      ["msg_1:text:0", "First"],
      ["msg_1:text:1", "Second"],
    ]);
  });

  it("ignores a replayed snapshot", () => {
    const snapshot = assistant("msg_1", [
      textBlock("Once"),
      toolUse("toolu_1", "Bash", { command: "ls" }),
    ]);
    expect(eventTypes(harness.run(snapshot, snapshot))).toEqual(["text.done", "tool.started"]);
  });
});

describe("reasoning", () => {
  it("streams thinking on the reasoning channel under its own key", () => {
    const events = harness.run(
      messageStart("msg_1"),
      blockStart(0, "thinking"),
      thinkingDelta(0, "Let me "),
      thinkingDelta(0, "think."),
      blockStop(0),
      assistant("msg_1", [thinkingBlock("Let me think.")]),
      blockStart(1, "text"),
      textDelta(1, "Answer"),
      blockStop(1),
      assistant("msg_1", [textBlock("Answer")]),
    );
    expect(events.filter((event) => event.type !== "usage")).toEqual([
      { type: "text.delta", key: "msg_1:thinking:0", channel: "reasoning", delta: "Let me " },
      { type: "text.delta", key: "msg_1:thinking:0", channel: "reasoning", delta: "think." },
      { type: "text.done", key: "msg_1:thinking:0", channel: "reasoning", text: "Let me think." },
      { type: "text.delta", key: "msg_1:text:0", channel: "assistant", delta: "Answer" },
      { type: "text.done", key: "msg_1:text:0", channel: "assistant", text: "Answer" },
    ]);
  });

  it("emits nothing for thinking whose text is withheld", () => {
    const events = harness.run(
      messageStart("msg_1"),
      blockStart(0, "thinking"),
      blockStop(0),
      assistant("msg_1", [thinkingBlock("")]),
    );
    expect(events.filter((event) => event.type !== "usage")).toEqual([]);
  });
});

describe("usage", () => {
  it("reports the context size of the latest request, and the window once it is known", () => {
    const first = harness.run(
      messageStart("msg_1", {
        input_tokens: 10,
        cache_read_input_tokens: 1000,
        cache_creation_input_tokens: 200,
        output_tokens: 1,
      }),
      messageDelta({ output_tokens: 50 }),
    );
    expect(ofType(first, "usage").map((event) => event.usage)).toEqual([
      {
        inputTokens: 10,
        outputTokens: 1,
        cacheReadTokens: 1000,
        cacheWriteTokens: 200,
        contextTokens: 1211,
        contextWindow: null,
      },
      {
        inputTokens: 10,
        outputTokens: 50,
        cacheReadTokens: 1000,
        cacheWriteTokens: 200,
        contextTokens: 1260,
        contextWindow: null,
      },
    ]);

    const result = harness.mapper.map(
      resultSuccess({
        usage: {
          input_tokens: 30,
          output_tokens: 90,
          cache_read_input_tokens: 2000,
          cache_creation_input_tokens: 200,
        },
      }),
    ).result;
    expect(result && harness.mapper.turnUsage(result)).toEqual({
      inputTokens: 30,
      outputTokens: 90,
      cacheReadTokens: 2000,
      cacheWriteTokens: 200,
      contextTokens: 1260,
      contextWindow: 200_000,
    });

    const next = harness.run(messageStart("msg_2", { input_tokens: 5, output_tokens: 1 }));
    expect(ofType(next, "usage")[0]?.usage.contextWindow).toBe(200_000);
  });
});

describe("system messages", () => {
  it("hands the session id of init to the session", () => {
    expect(harness.mapper.map(init())).toEqual({
      events: [],
      sessionId: SESSION_ID,
      result: null,
      working: false,
      answering: [],
    });
  });

  it("announces a compaction once, whichever signal comes first", () => {
    const both = harness.run(status({ status: "compacting" }), compactBoundary());
    expect(both).toEqual([
      { type: "notice", level: "info", code: "context_compacted", text: expect.any(String) },
    ]);
    expect(eventTypes(harness.run(compactBoundary()))).toEqual(["notice"]);
    expect(
      eventTypes(harness.run(status({ status: "compacting" }), status({ status: "compacting" }))),
    ).toEqual(["notice"]);
  });

  it("warns when a compaction fails", () => {
    const events = harness.run(status({ compact_result: "failed", compact_error: "too large" }));
    expect(events).toEqual([
      {
        type: "notice",
        level: "warning",
        code: "generic",
        text: "The conversation could not be compacted: too large",
      },
    ]);
  });

  it("coalesces API retries into one notice per streak", () => {
    const streak = harness.run(
      apiRetry(529, "overloaded"),
      apiRetry(529, "overloaded"),
      apiRetry(529, "overloaded"),
    );
    expect(streak).toEqual([
      { type: "notice", level: "warning", code: "rate_limited", text: expect.any(String) },
    ]);
    harness.run(messageStart("msg_1"));
    const later = harness.run(apiRetry(500, "server_error"));
    expect(later).toEqual([
      { type: "notice", level: "warning", code: "provider_error", text: expect.any(String) },
    ]);
  });

  it("ignores unknown subtypes and message types, logging only their names, once", () => {
    const events = harness.run(
      { type: "system", subtype: "brand_new_thing", secret: "do not log me" },
      { type: "system", subtype: "brand_new_thing", secret: "do not log me" },
      { type: "hologram", payload: "do not log me either" },
      { type: "tool_progress", tool_use_id: "toolu_1", elapsed_time_seconds: 3 },
    );
    expect(events).toEqual([]);
    expect(harness.debugLines).toEqual([
      { message: "claude: ignoring message kind", fields: { kind: "system/brand_new_thing" } },
      { message: "claude: ignoring message kind", fields: { kind: "hologram" } },
      { message: "claude: ignoring message kind", fields: { kind: "tool_progress" } },
    ]);
  });

  it("never throws on input that is not a message at all", () => {
    for (const junk of [
      null,
      undefined,
      42,
      "text",
      [],
      {},
      { type: 7 },
      { type: "assistant" },
      { type: "stream_event", event: 3 },
      { type: "user", message: null },
    ]) {
      expect(harness.mapper.map(junk)).toEqual({
        events: [],
        sessionId: null,
        result: null,
        working: false,
        answering: [],
      });
    }
  });
});

describe("messages written by Claude Code itself", () => {
  it("surfaces a synthetic message as a notice, not as assistant text", () => {
    const events = harness.run(
      assistant("msg_s", [textBlock("No response requested.")], { model: "<synthetic>" }),
    );
    expect(events).toEqual([
      { type: "notice", level: "info", code: "generic", text: "No response requested." },
    ]);
  });

  it("keeps an API error for the turn's outcome instead of showing it twice", () => {
    const events = harness.run(
      assistant("msg_s", [textBlock("Invalid API key · Please run /login")], {
        model: "<synthetic>",
        error: "authentication_failed",
      }),
    );
    expect(events).toEqual([]);
    expect(harness.mapper.takeFailureHint()).toEqual({
      cause: "auth_required",
      text: "Invalid API key · Please run /login",
    });
    expect(harness.mapper.takeFailureHint()).toBeNull();
  });

  it("reads rate limits and overloads as rate_limited", () => {
    harness.run(
      assistant("msg_s", [textBlock("Usage limit reached")], {
        model: "<synthetic>",
        error: "rate_limit",
      }),
    );
    expect(harness.mapper.takeFailureHint()).toEqual({
      cause: "rate_limited",
      text: "Usage limit reached",
    });
  });

  it("shows the output of a local slash command as a reply", () => {
    const events = harness.run({
      type: "system",
      subtype: "local_command_output",
      uuid: "u-1",
      content: "Total cost: $0.10",
    });
    expect(events).toEqual([
      { type: "text.done", key: "local:u-1", channel: "assistant", text: "Total cost: $0.10" },
    ]);
  });
});

describe("end of turn", () => {
  it("returns the result for the session to classify, even when it is malformed", () => {
    expect(harness.mapper.map(resultSuccess()).result).toMatchObject({
      subtype: "success",
      is_error: false,
    });
    expect(harness.mapper.map({ type: "result", subtype: null }).result).toMatchObject({
      subtype: "unknown",
    });
    expect(
      harness.mapper.map({ type: "result", subtype: "success", usage: "broken", modelUsage: 5 })
        .result,
    ).toMatchObject({ subtype: "success" });
  });

  it("closes streaming text and reports refused calls, leaving unfinished ones to the engine", () => {
    harness.run(
      messageStart("msg_1"),
      blockStart(0, "text"),
      textDelta(0, "Cut off mid"),
      assistant("msg_1", [toolUse("toolu_1", "Bash", { command: "sleep 100" })]),
      assistant("msg_1", [toolUse("toolu_2", "Bash", { command: "rm x" })]),
    );
    harness.mapper.markDenied("toolu_2", null);
    expect(harness.mapper.endTurn()).toEqual([
      { type: "text.done", key: "msg_1:text:0", channel: "assistant", text: "Cut off mid" },
      { type: "tool.updated", key: "toolu_2", status: "denied", error: null },
    ]);
    expect(harness.mapper.endTurn()).toEqual([]);
  });

  it("uses the model named by the stream to pick the context window", () => {
    harness.mapper.map(
      resultSuccess({
        modelUsage: {
          [MODEL]: { contextWindow: 200_000 },
          "claude-small-1": { contextWindow: 100_000 },
        },
      }),
    );
    const events = harness.run(messageStart("msg_2", { input_tokens: 1 }));
    expect(ofType(events, "usage")[0]?.usage.contextWindow).toBe(200_000);
  });
});
