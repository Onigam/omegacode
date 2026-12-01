import { ToolDetail } from "@omegacode/contracts";
import { describe, expect, it } from "vitest";
import { parseMcpToolName, prettyJson, toolDetailFor } from "./tool-detail.ts";

describe("toolDetailFor", () => {
  it("maps Bash to a command", () => {
    expect(toolDetailFor("Bash", { command: "pnpm test", description: "Run tests" })).toEqual({
      type: "command",
      command: "pnpm test",
      cwd: null,
      output: "",
      outputTruncated: false,
      exitCode: null,
    });
  });

  it("maps Edit to a file edit with a diff of the old and new strings", () => {
    const detail = toolDetailFor("Edit", {
      file_path: "/repo/src/a.ts",
      old_string: "const a = 1;\nconst b = 2;",
      new_string: "const a = 1;\nconst b = 3;",
    });
    expect(detail).toEqual({
      type: "file_edit",
      path: "/repo/src/a.ts",
      diff: "@@ -1,2 +1,2 @@\n const a = 1;\n-const b = 2;\n+const b = 3;",
      additions: 1,
      deletions: 1,
      created: false,
    });
  });

  it("maps MultiEdit to one file edit covering every edit", () => {
    const detail = toolDetailFor("MultiEdit", {
      file_path: "/repo/a.ts",
      edits: [
        { old_string: "a", new_string: "b" },
        { old_string: "c", new_string: "d\ne" },
      ],
    });
    expect(detail).toMatchObject({
      type: "file_edit",
      path: "/repo/a.ts",
      additions: 3,
      deletions: 2,
    });
  });

  it("maps Write to a file edit that is not assumed to create the file", () => {
    const detail = toolDetailFor("Write", { file_path: "/repo/new.txt", content: "one\ntwo\n" });
    expect(detail).toEqual({
      type: "file_edit",
      path: "/repo/new.txt",
      diff: "@@ -0,0 +1,2 @@\n+one\n+two",
      additions: 2,
      deletions: 0,
      created: false,
    });
  });

  it("maps NotebookEdit to a file edit on the notebook", () => {
    expect(
      toolDetailFor("NotebookEdit", { notebook_path: "/repo/n.ipynb", new_source: "print(1)" }),
    ).toMatchObject({ type: "file_edit", path: "/repo/n.ipynb", additions: 1, created: false });
  });

  it("maps Read to a file read, with a range when one was asked for", () => {
    expect(toolDetailFor("Read", { file_path: "/repo/a.ts" })).toEqual({
      type: "file_read",
      path: "/repo/a.ts",
      range: null,
    });
    expect(toolDetailFor("Read", { file_path: "/repo/a.ts", offset: 10, limit: 71 })).toMatchObject(
      {
        range: "lines 10-80",
      },
    );
    expect(toolDetailFor("Read", { file_path: "/a", offset: 5 })).toMatchObject({
      range: "from line 5",
    });
    expect(toolDetailFor("Read", { file_path: "/a", limit: 20 })).toMatchObject({
      range: "lines 1-20",
    });
    expect(toolDetailFor("Read", { file_path: "/a.pdf", pages: "1-5" })).toMatchObject({
      range: "pages 1-5",
    });
  });

  it("maps Grep and Glob to searches", () => {
    expect(toolDetailFor("Grep", { pattern: "TODO", path: "/repo/src", glob: "*.ts" })).toEqual({
      type: "search",
      query: "TODO",
      scope: "/repo/src (*.ts)",
      resultCount: null,
    });
    expect(toolDetailFor("Glob", { pattern: "**/*.md" })).toEqual({
      type: "search",
      query: "**/*.md",
      scope: null,
      resultCount: null,
    });
  });

  it("maps WebFetch and WebSearch to web access", () => {
    expect(toolDetailFor("WebFetch", { url: "https://example.com", prompt: "summarise" })).toEqual({
      type: "web",
      target: "https://example.com",
      isSearch: false,
    });
    expect(toolDetailFor("WebSearch", { query: "vitest fake timers" })).toEqual({
      type: "web",
      target: "vitest fake timers",
      isSearch: true,
    });
  });

  it("maps TodoWrite to a todo list, tolerating odd entries", () => {
    expect(
      toolDetailFor("TodoWrite", {
        todos: [
          { content: "Write tests", status: "in_progress", activeForm: "Writing tests" },
          { content: "Ship", status: "nonsense" },
          "not an entry",
        ],
      }),
    ).toEqual({
      type: "todo",
      entries: [
        { text: "Write tests", status: "in_progress" },
        { text: "Ship", status: "pending" },
      ],
    });
  });

  it("maps Task and Agent to a sub-agent", () => {
    const input = { description: "Find usages", prompt: "…", subagent_type: "Explore" };
    const expected = { type: "subagent", description: "Find usages", agentType: "Explore" };
    expect(toolDetailFor("Task", input)).toEqual(expected);
    expect(toolDetailFor("Agent", input)).toEqual(expected);
    expect(toolDetailFor("Agent", { description: "x" })).toMatchObject({ agentType: null });
  });

  it("maps mcp__server__tool names to an MCP call", () => {
    expect(toolDetailFor("mcp__github__create_issue", { title: "Bug" })).toEqual({
      type: "mcp",
      server: "github",
      tool: "create_issue",
      input: '{\n  "title": "Bug"\n}',
    });
  });

  it("maps anything else to pretty JSON", () => {
    expect(toolDetailFor("ExitPlanMode", { plan: "1. Do it" })).toEqual({
      type: "other",
      input: '{\n  "plan": "1. Do it"\n}',
    });
  });

  it.each(["constructor", "__proto__", "toString", "hasOwnProperty", "valueOf"])(
    "treats a tool named %s as an unknown tool, not as an inherited member",
    (name) => {
      const detail = toolDetailFor(name, { a: 1 });
      expect(detail).toEqual({ type: "other", input: '{\n  "a": 1\n}' });
      expect(ToolDetail.safeParse(detail).success).toBe(true);
    },
  );

  it("never throws on missing or mistyped input", () => {
    expect(toolDetailFor("Bash", {})).toMatchObject({ type: "command", command: "" });
    expect(toolDetailFor("Edit", { file_path: 42 })).toMatchObject({ type: "file_edit", path: "" });
    expect(toolDetailFor("TodoWrite", { todos: "nope" })).toEqual({ type: "todo", entries: [] });
  });
});

describe("parseMcpToolName", () => {
  it("splits server and tool, keeping underscores in the tool name", () => {
    expect(parseMcpToolName("mcp__my_server__do__thing")).toEqual({
      server: "my_server",
      tool: "do__thing",
    });
    expect(parseMcpToolName("Bash")).toBeNull();
    expect(parseMcpToolName("mcp__only")).toBeNull();
  });
});

describe("prettyJson", () => {
  it("caps very large input at about 20 KB", () => {
    const json = prettyJson({ blob: "x".repeat(50_000) });
    expect(json.length).toBeLessThan(20_100);
    expect(json.endsWith("… (truncated)")).toBe(true);
  });
});
