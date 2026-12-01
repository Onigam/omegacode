import { COMMAND_OUTPUT_LIMIT, type ToolDetail } from "@omegacode/contracts";
import { afterEach, describe, expect, test, vi } from "vitest";
import { createTestThread, type TestThread } from "./testing/harness.ts";
import { STREAM_PERSIST_INTERVAL_MS } from "./threads/timeline.ts";

const threads: TestThread[] = [];
afterEach(async () => {
  for (const thread of threads.splice(0)) await thread.cleanup();
});

async function setup(): Promise<TestThread> {
  const thread = await createTestThread();
  threads.push(thread);
  return thread;
}

describe("streaming text", () => {
  test("many small deltas become a few events, and the text is written to the database once", async () => {
    const t = await setup();
    await t.send("hi");
    const insert = vi.spyOn(t.store.items, "insert");
    const update = vi.spyOn(t.store.items, "update");
    const session = t.provider.session();

    const words = Array.from({ length: 120 }, (_, index) => `word${index} `);
    for (const word of words) {
      session.emit({ type: "text.delta", key: "msg-1", channel: "assistant", delta: word });
      t.time.advance(1);
    }
    session.emit({ type: "text.done", key: "msg-1", channel: "assistant", text: words.join("") });

    const events = t.threadEvents(t.threadId).slice(2);
    const deltas = events.filter((event) => event.type === "item.text_delta");
    // 120 deltas over 120 ms, flushed every 50 ms, plus the flush before `text.done`.
    expect(deltas).toHaveLength(3);
    expect(deltas.map((event) => event.delta).join("")).toBe(words.join(""));
    expect(events.map((event) => event.type)).toEqual([
      "item.added",
      "item.text_delta",
      "item.text_delta",
      "item.text_delta",
      "item.text_done",
    ]);
    expect(events[0]).toMatchObject({
      item: { kind: "assistant_message", text: "", streaming: true },
    });
    expect(events.at(-1)).toMatchObject({ text: words.join("") });

    expect(insert).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledTimes(1);
    expect((await t.snapshot()).items.at(-1)).toMatchObject({
      kind: "assistant_message",
      text: words.join(""),
      streaming: false,
    });
  });

  test("a long stream is written through every couple of seconds, not per delta", async () => {
    const t = await setup();
    await t.send("hi");
    const update = vi.spyOn(t.store.items, "update");
    const session = t.provider.session();
    const ticks = (STREAM_PERSIST_INTERVAL_MS * 2.5) / 100;
    for (let tick = 0; tick < ticks; tick += 1) {
      session.emit({ type: "text.delta", key: "msg-1", channel: "assistant", delta: "x" });
      t.time.advance(100);
    }
    expect(update).toHaveBeenCalledTimes(2);
  });

  test("the final text replaces what was streamed", async () => {
    const t = await setup();
    await t.send("hi");
    const session = t.provider.session();
    session.emit({ type: "text.delta", key: "m", channel: "assistant", delta: "Helo wrld" });
    session.emit({ type: "text.done", key: "m", channel: "assistant", text: "Hello world" });
    // Providers repeat the final message; the key keeps it one item.
    session.emit({ type: "text.done", key: "m", channel: "assistant", text: "Hello world" });
    session.emit({ type: "text.delta", key: "m", channel: "assistant", delta: " (stray)" });
    t.time.advance(100);

    const snapshot = await t.snapshot();
    expect(snapshot.items.filter((item) => item.kind === "assistant_message")).toMatchObject([
      { text: "Hello world", streaming: false },
    ]);
    expect(t.types().filter((type) => type === "item.text_done")).toHaveLength(1);
  });

  test("a final text with no stream before it creates a finished item", async () => {
    const t = await setup();
    await t.send("hi");
    t.provider
      .session()
      .emit({ type: "text.done", key: "m", channel: "assistant", text: "All at once" });
    expect(t.threadEvents(t.threadId).at(-1)).toMatchObject({
      type: "item.added",
      item: { kind: "assistant_message", text: "All at once", streaming: false },
    });
  });

  test("reasoning and the answer are separate items even under one key", async () => {
    const t = await setup();
    await t.send("hi");
    const session = t.provider.session();
    session.emit({ type: "text.delta", key: "m", channel: "reasoning", delta: "Thinking" });
    session.emit({ type: "text.delta", key: "m", channel: "assistant", delta: "Answer" });
    session.finish();
    expect((await t.snapshot()).items.slice(1)).toMatchObject([
      { kind: "reasoning", text: "Thinking", streaming: false },
      { kind: "assistant_message", text: "Answer", streaming: false },
    ]);
  });

  test("every thread event carries the next sequence number", async () => {
    const t = await setup();
    await t.send("one");
    const session = t.provider.session();
    session.emit({ type: "text.delta", key: "a", channel: "assistant", delta: "x" });
    session.emit({
      type: "tool.started",
      key: "t",
      toolName: "Read",
      detail: { type: "file_read", path: "a.ts", range: null },
      parentKey: null,
    });
    session.emit({ type: "tool.updated", key: "t", status: "completed" });
    session.finish();
    await t.send("two");
    t.provider.session().finish();

    const events = t.threadEvents(t.threadId);
    expect(events.length).toBeGreaterThan(8);
    expect(events.map((event) => event.seq)).toEqual(events.map((_, index) => index + 1));
    expect((await t.snapshot()).seq).toBe(events.length);
  });
});

describe("tool calls", () => {
  test("a command runs, streams output and completes", async () => {
    const t = await setup();
    await t.send("run the tests");
    const session = t.provider.session();
    session.emit({
      type: "tool.started",
      key: "tool-1",
      toolName: "Bash",
      detail: {
        type: "command",
        command: "pnpm test",
        cwd: null,
        output: "",
        outputTruncated: false,
        exitCode: null,
      },
      parentKey: null,
    });
    session.emit({ type: "tool.output", key: "tool-1", delta: "PASS a\n" });
    session.emit({ type: "tool.output", key: "tool-1", delta: "PASS b\n" });
    t.time.advance(50);
    session.emit({
      type: "tool.updated",
      key: "tool-1",
      status: "completed",
      // The adapter reports the exit code without repeating the output.
      detail: {
        type: "command",
        command: "pnpm test",
        cwd: null,
        output: "",
        outputTruncated: false,
        exitCode: 0,
      },
    });

    const events = t.threadEvents(t.threadId).slice(2);
    expect(events).toMatchObject([
      { type: "item.added", item: { kind: "tool_call", toolName: "Bash", status: "running" } },
      { type: "item.output_delta", delta: "PASS a\nPASS b\n" },
      { type: "item.tool_updated", patch: { status: "completed", completedAt: t.time.now() } },
    ]);
    expect((await t.snapshot()).items.at(-1)).toMatchObject({
      kind: "tool_call",
      status: "completed",
      error: null,
      completedAt: t.time.now(),
      detail: { type: "command", output: "PASS a\nPASS b\n", exitCode: 0, outputTruncated: false },
    });
    // The UI already has the output from the deltas: the settling patch does not repeat it.
    expect(events.at(-1)).toMatchObject({
      type: "item.tool_updated",
      patch: { detail: { type: "command", output: "", exitCode: 0, outputTruncated: false } },
    });
  });

  test("output that did not arrive as deltas travels in the patch", async () => {
    const t = await setup();
    await t.send("run");
    const session = t.provider.session();
    const detail = {
      type: "command",
      command: "ls",
      cwd: null,
      output: "",
      outputTruncated: false,
      exitCode: null,
    } as const;
    session.emit({
      type: "tool.started",
      key: "tool-1",
      toolName: "Bash",
      detail,
      parentKey: null,
    });
    session.emit({
      type: "tool.updated",
      key: "tool-1",
      status: "completed",
      detail: { ...detail, output: "a.txt\n", exitCode: 0 },
    });
    expect(t.threadEvents(t.threadId).at(-1)).toMatchObject({
      type: "item.tool_updated",
      patch: { detail: { output: "a.txt\n", exitCode: 0 } },
    });
  });

  test("a long log keeps its end, where the error is, all the way from the adapter's events", async () => {
    const t = await setup();
    await t.send("build");
    const session = t.provider.session();
    session.emit({
      type: "tool.started",
      key: "tool-1",
      toolName: "Bash",
      detail: {
        type: "command",
        command: "make",
        cwd: null,
        output: "",
        outputTruncated: false,
        exitCode: null,
      },
      parentKey: null,
    });
    session.emit({
      type: "tool.output",
      key: "tool-1",
      delta: `${"x".repeat(COMMAND_OUTPUT_LIMIT + 5000)}\nError: at the end`,
    });
    session.emit({ type: "tool.updated", key: "tool-1", status: "failed", error: "Exit code 2" });
    const item = (await t.snapshot()).items.at(-1);
    if (item?.kind !== "tool_call" || item.detail.type !== "command") throw new Error("no command");
    expect(item.detail.output).toHaveLength(COMMAND_OUTPUT_LIMIT);
    expect(item.detail.output.endsWith("Error: at the end")).toBe(true);
    expect(item.detail.outputTruncated).toBe(true);
  });

  test("kept command output is capped to its tail while the UI still receives everything", async () => {
    const t = await setup();
    await t.send("build");
    const update = vi.spyOn(t.store.items, "update");
    const session = t.provider.session();
    session.emit({
      type: "tool.started",
      key: "tool-1",
      toolName: "Bash",
      detail: {
        type: "command",
        command: "make",
        cwd: null,
        output: "",
        outputTruncated: false,
        exitCode: null,
      },
      parentKey: null,
    });
    const chunk = "0123456789abcdef".repeat(4096);
    const chunks = 6;
    for (let index = 0; index < chunks; index += 1) {
      session.emit({ type: "tool.output", key: "tool-1", delta: chunk });
      t.time.advance(10);
    }
    session.emit({ type: "tool.output", key: "tool-1", delta: "THE END" });
    // Nothing has gone through the database for these chunks.
    expect(update).not.toHaveBeenCalled();
    session.emit({ type: "tool.updated", key: "tool-1", status: "failed", error: "exit 2" });

    const events = t.threadEvents(t.threadId);
    const streamed = events
      .filter((event) => event.type === "item.output_delta")
      .map((event) => event.delta)
      .join("");
    expect(streamed).toHaveLength(chunk.length * chunks + "THE END".length);

    const item = (await t.snapshot()).items.at(-1);
    if (item?.kind !== "tool_call" || item.detail.type !== "command") throw new Error("no command");
    expect(item.detail.output).toHaveLength(COMMAND_OUTPUT_LIMIT);
    expect(item.detail.output.endsWith("THE END")).toBe(true);
    expect(item.detail.outputTruncated).toBe(true);
    expect(item).toMatchObject({ status: "failed", error: "exit 2" });
    // As the call settles the UI is handed the kept output, so its copy matches the stored one.
    expect(events.at(-1)).toMatchObject({
      type: "item.tool_updated",
      patch: { status: "failed", error: "exit 2", detail: item.detail },
    });
  });

  test("a detail that is not a ToolDetail is never stored: the call is shown as an unknown tool", async () => {
    const t = await setup();
    await t.send("go");
    const session = t.provider.session();
    // What an adapter bug would produce; `JSON.parse` because the types rightly forbid it.
    const corrupt: ToolDetail = JSON.parse('{"length":1,"name":"Object"}');
    session.emit({
      type: "tool.started",
      key: "bad",
      toolName: "constructor",
      detail: corrupt,
      parentKey: null,
    });
    session.emit({
      type: "tool.started",
      key: "good",
      toolName: "Read",
      detail: { type: "file_read", path: "a.ts", range: null },
      parentKey: null,
    });
    session.emit({ type: "tool.updated", key: "good", status: "completed", detail: corrupt });

    // The thread still opens, and what was stored reads back.
    const snapshot = await t.snapshot();
    expect(snapshot.items.slice(1)).toMatchObject([
      { kind: "tool_call", toolName: "constructor", detail: { type: "other", input: "" } },
      { kind: "tool_call", toolName: "Read", status: "completed", detail: { type: "other" } },
    ]);
  });

  test("a tool call inside a sub-agent points at the sub-agent's item", async () => {
    const t = await setup();
    await t.send("delegate");
    const session = t.provider.session();
    session.emit({
      type: "tool.started",
      key: "agent",
      toolName: "Task",
      detail: { type: "subagent", description: "Explore", agentType: null },
      parentKey: null,
    });
    session.emit({
      type: "tool.started",
      key: "inner",
      toolName: "Grep",
      detail: { type: "search", query: "TODO", scope: null, resultCount: null },
      parentKey: "agent",
    });
    const [, parent, child] = (await t.snapshot()).items;
    expect(child).toMatchObject({ kind: "tool_call", parentItemId: parent?.id });
  });

  test("when the turn ends, anything unfinished is settled", async () => {
    const t = await setup();
    await t.send("go");
    const session = t.provider.session();
    session.emit({ type: "text.delta", key: "m", channel: "assistant", delta: "Working on" });
    session.emit({
      type: "tool.started",
      key: "tool-1",
      toolName: "Edit",
      detail: {
        type: "file_edit",
        path: "a.ts",
        diff: "",
        additions: 0,
        deletions: 0,
        created: false,
      },
      parentKey: null,
    });
    session.finish({ status: "interrupted" });

    expect((await t.snapshot()).items.slice(1)).toMatchObject([
      { kind: "assistant_message", text: "Working on", streaming: false },
      { kind: "tool_call", status: "failed", error: "Interrupted", completedAt: t.time.now() },
      { kind: "notice", code: "interrupted" },
    ]);
  });
});
