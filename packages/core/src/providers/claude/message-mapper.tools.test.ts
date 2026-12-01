import type {
  BashOutput,
  FileEditOutput,
  FileWriteOutput,
  GrepOutput,
} from "@anthropic-ai/claude-agent-sdk/sdk-tools";
import { describe, expect, it } from "vitest";
import { ofType, useMapper } from "./mapper-harness.ts";
import {
  assistant,
  eventTypes,
  messageStart,
  permissionDenied,
  textBlock,
  textDelta,
  toolResult,
  toolUse,
} from "./test-fixtures.ts";

const harness = useMapper();

describe("tool calls", () => {
  it("announces a tool call under its tool_use id", () => {
    expect(
      harness.run(assistant("msg_1", [toolUse("toolu_1", "Bash", { command: "ls" })])),
    ).toEqual([
      {
        type: "tool.started",
        key: "toolu_1",
        toolName: "Bash",
        parentKey: null,
        detail: {
          type: "command",
          command: "ls",
          cwd: null,
          output: "",
          outputTruncated: false,
          exitCode: null,
        },
      },
    ]);
  });

  it("does not announce the same tool call twice", () => {
    const early = harness.mapper.announceTool("toolu_1", "Bash", { command: "ls" });
    expect(eventTypes(early)).toEqual(["tool.started"]);
    expect(
      harness.run(assistant("msg_1", [toolUse("toolu_1", "Bash", { command: "ls" })])),
    ).toEqual([]);
  });

  it("completes a command with its output and exit code", () => {
    const structured: Pick<BashOutput, "stdout" | "stderr" | "interrupted"> = {
      stdout: "a.txt\nb.txt",
      stderr: "warning: slow",
      interrupted: false,
    };
    const events = harness.run(
      assistant("msg_1", [toolUse("toolu_1", "Bash", { command: "ls" })]),
      toolResult("toolu_1", "a.txt\nb.txt\nwarning: slow", { structured }),
    );
    expect(events.slice(1)).toEqual([
      { type: "tool.output", key: "toolu_1", delta: "a.txt\nb.txt\nwarning: slow" },
      {
        type: "tool.updated",
        key: "toolu_1",
        status: "completed",
        error: null,
        detail: {
          type: "command",
          command: "ls",
          cwd: null,
          output: "",
          outputTruncated: false,
          exitCode: 0,
        },
      },
    ]);
  });

  it("passes a long command output on whole: capping, and which end to keep, is the engine's", () => {
    const output = `${"x".repeat(400_000)}\nError: the reason is at the end`;
    const events = harness.run(
      assistant("msg_1", [toolUse("toolu_1", "Bash", { command: "make" })]),
      toolResult("toolu_1", `Exit code 2\n${output}`, { isError: true }),
    );
    expect(ofType(events, "tool.output").map((event) => event.delta)).toEqual([output]);
    expect(ofType(events, "tool.updated")[0]?.detail).toMatchObject({
      output: "",
      outputTruncated: false,
      exitCode: 2,
    });
  });

  it("fails a command with the exit code taken from the error text", () => {
    const events = harness.run(
      assistant("msg_1", [toolUse("toolu_1", "Bash", { command: "false" })]),
      toolResult("toolu_1", "Exit code 2\nboom", {
        isError: true,
        structured: "Error: Exit code 2\nboom",
      }),
    );
    expect(events.slice(1)).toEqual([
      { type: "tool.output", key: "toolu_1", delta: "boom" },
      {
        type: "tool.updated",
        key: "toolu_1",
        status: "failed",
        error: "Exit code 2",
        detail: {
          type: "command",
          command: "false",
          cwd: null,
          output: "",
          outputTruncated: false,
          exitCode: 2,
        },
      },
    ]);
  });

  it("replaces an edit's diff with the CLI's structured patch", () => {
    const structured: Pick<FileEditOutput, "filePath" | "structuredPatch"> = {
      filePath: "/repo/a.ts",
      structuredPatch: [
        {
          oldStart: 40,
          oldLines: 2,
          newStart: 40,
          newLines: 3,
          lines: [" x", "-old", "+new", "+extra"],
        },
      ],
    };
    const events = harness.run(
      assistant("msg_1", [
        toolUse("toolu_1", "Edit", {
          file_path: "/repo/a.ts",
          old_string: "old",
          new_string: "new\nextra",
        }),
      ]),
      toolResult("toolu_1", "The file /repo/a.ts has been updated.", { structured }),
    );
    expect(events[1]).toEqual({
      type: "tool.updated",
      key: "toolu_1",
      status: "completed",
      error: null,
      detail: {
        type: "file_edit",
        path: "/repo/a.ts",
        diff: "@@ -40,2 +40,3 @@\n x\n-old\n+new\n+extra",
        additions: 2,
        deletions: 1,
        created: false,
      },
    });
  });

  it("marks a Write as creating the file only when the result says so", () => {
    const created: Pick<FileWriteOutput, "type" | "filePath" | "structuredPatch"> = {
      type: "create",
      filePath: "/repo/new.txt",
      structuredPatch: [],
    };
    const updated: Pick<FileWriteOutput, "type" | "filePath" | "structuredPatch"> = {
      type: "update",
      filePath: "/repo/old.txt",
      structuredPatch: [
        { oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ["-a", "+b"] },
      ],
    };
    const events = harness.run(
      assistant("msg_1", [
        toolUse("toolu_1", "Write", { file_path: "/repo/new.txt", content: "omega\n" }),
      ]),
      toolResult("toolu_1", "File created successfully at: /repo/new.txt", { structured: created }),
      assistant("msg_2", [
        toolUse("toolu_2", "Write", { file_path: "/repo/old.txt", content: "b\n" }),
      ]),
      toolResult("toolu_2", "The file /repo/old.txt has been updated.", { structured: updated }),
    );
    expect(ofType(events, "tool.updated").map((event) => event.detail)).toEqual([
      {
        type: "file_edit",
        path: "/repo/new.txt",
        diff: "@@ -0,0 +1,1 @@\n+omega",
        additions: 1,
        deletions: 0,
        created: true,
      },
      {
        type: "file_edit",
        path: "/repo/old.txt",
        diff: "@@ -1,1 +1,1 @@\n-a\n+b",
        additions: 1,
        deletions: 1,
        created: false,
      },
    ]);
  });

  it("derives creation from the result text when there is no structured result", () => {
    const events = harness.run(
      assistant("msg_1", [
        toolUse("toolu_1", "Write", { file_path: "/repo/new.txt", content: "x" }),
      ]),
      toolResult("toolu_1", "File created successfully at: /repo/new.txt"),
    );
    expect(ofType(events, "tool.updated")[0]?.detail).toMatchObject({
      created: true,
      additions: 1,
    });
  });

  it("reports a search's result count", () => {
    const structured: Pick<GrepOutput, "mode" | "numFiles" | "filenames"> = {
      mode: "files_with_matches",
      numFiles: 3,
      filenames: ["a", "b", "c"],
    };
    const events = harness.run(
      assistant("msg_1", [toolUse("toolu_1", "Grep", { pattern: "TODO" })]),
      toolResult("toolu_1", "Found 3 files", { structured }),
    );
    expect(events[1]).toMatchObject({
      status: "completed",
      detail: { type: "search", resultCount: 3 },
    });
  });

  it("fails a tool call with a short, untagged reason", () => {
    const events = harness.run(
      assistant("msg_1", [toolUse("toolu_1", "Read", { file_path: "/missing" })]),
      toolResult("toolu_1", "<tool_use_error>File does not exist.</tool_use_error>", {
        isError: true,
      }),
    );
    expect(events[1]).toEqual({
      type: "tool.updated",
      key: "toolu_1",
      status: "failed",
      error: "File does not exist.",
    });
  });

  it("reports a refused tool call as denied, with the reason given", () => {
    harness.mapper.markDenied("toolu_1", "Not now");
    const events = harness.run(
      assistant("msg_1", [toolUse("toolu_1", "Bash", { command: "rm -rf build" })]),
      toolResult("toolu_1", "Not now", { isError: true }),
      assistant("msg_2", [toolUse("toolu_2", "Bash", { command: "curl x" })]),
      permissionDenied("toolu_2", "Blocked by a deny rule"),
      toolResult("toolu_2", "Blocked by a deny rule", { isError: true }),
    );
    expect(ofType(events, "tool.updated")).toEqual([
      { type: "tool.updated", key: "toolu_1", status: "denied", error: "Not now" },
      { type: "tool.updated", key: "toolu_2", status: "denied", error: "Blocked by a deny rule" },
    ]);
  });

  it("ignores results for tool calls it never saw, and repeated results", () => {
    const events = harness.run(
      toolResult("toolu_unknown", "whatever"),
      assistant("msg_1", [toolUse("toolu_1", "Read", { file_path: "/a" })]),
      toolResult("toolu_1", "contents"),
      toolResult("toolu_1", "contents"),
    );
    expect(eventTypes(events)).toEqual(["tool.started", "tool.updated"]);
  });
});

describe("sub-agents", () => {
  it("nests a sub-agent's tool calls under the call that started it, and hides its text", () => {
    const events = harness.run(
      assistant("msg_1", [
        toolUse("toolu_task", "Task", { description: "Explore", subagent_type: "Explore" }),
      ]),
      messageStart("msg_sub", {}, "toolu_task"),
      textDelta(0, "sub-agent chatter", "toolu_task"),
      assistant(
        "msg_sub",
        [textBlock("sub-agent chatter"), toolUse("toolu_inner", "Grep", { pattern: "x" })],
        {
          parent_tool_use_id: "toolu_task",
        },
      ),
      toolResult("toolu_inner", "Found 1 file", { parent: "toolu_task" }),
      toolResult("toolu_task", "Report"),
    );
    expect(events).toEqual([
      {
        type: "tool.started",
        key: "toolu_task",
        toolName: "Task",
        parentKey: null,
        detail: { type: "subagent", description: "Explore", agentType: "Explore" },
      },
      {
        type: "tool.started",
        key: "toolu_inner",
        toolName: "Grep",
        parentKey: "toolu_task",
        detail: { type: "search", query: "x", scope: null, resultCount: null },
      },
      { type: "tool.updated", key: "toolu_inner", status: "completed", error: null },
      { type: "tool.updated", key: "toolu_task", status: "completed", error: null },
    ]);
  });
});
