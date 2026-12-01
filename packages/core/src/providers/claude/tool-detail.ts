/**
 * Claude Code tool call → `ToolDetail`. Pure and table-driven: one row per tool we model,
 * `mcp__server__tool` names by pattern, everything else as pretty-printed JSON.
 *
 * Tool input comes from the model, so every field is read defensively; a missing or
 * mistyped field becomes an empty value, never an exception.
 */
import type { TodoEntry, ToolDetail } from "@omegacode/contracts";
import { type DiffResult, unifiedDiff } from "./line-diff.ts";

export type ToolInput = Readonly<Record<string, unknown>>;

/** Cap for JSON shown in `other` and `mcp` rows. */
const MAX_JSON_CHARS = 20_000;
/** Cap for one edit's diff; a larger one is cut at a line boundary. */
const MAX_DIFF_CHARS = 200_000;

/**
 * A `Map`, not an object: tool names come from the model, and a plain object would answer
 * "constructor" or "__proto__" with what it inherits.
 */
const TOOL_TABLE: ReadonlyMap<string, (input: ToolInput) => ToolDetail> = new Map<
  string,
  (input: ToolInput) => ToolDetail
>([
  [
    "bash",
    (input) => ({
      type: "command",
      command: text(input, "command"),
      cwd: null,
      output: "",
      outputTruncated: false,
      exitCode: null,
    }),
  ],
  [
    "edit",
    (input) =>
      fileEdit(
        text(input, "file_path"),
        unifiedDiff(text(input, "old_string"), text(input, "new_string")),
      ),
  ],
  ["multiedit", (input) => fileEdit(text(input, "file_path"), multiEditDiff(input.edits))],
  // Shown as all-new lines until the result says whether the file existed.
  ["write", (input) => fileEdit(text(input, "file_path"), unifiedDiff("", text(input, "content")))],
  [
    "notebookedit",
    (input) =>
      fileEdit(
        text(input, "notebook_path"),
        input.edit_mode === "delete"
          ? { diff: "", additions: 0, deletions: 0 }
          : unifiedDiff("", text(input, "new_source")),
      ),
  ],
  [
    "read",
    (input) => ({ type: "file_read", path: text(input, "file_path"), range: readRange(input) }),
  ],
  [
    "grep",
    (input) => ({
      type: "search",
      query: text(input, "pattern"),
      scope: grepScope(input),
      resultCount: null,
    }),
  ],
  [
    "glob",
    (input) => ({
      type: "search",
      query: text(input, "pattern"),
      scope: optionalText(input, "path"),
      resultCount: null,
    }),
  ],
  ["webfetch", (input) => ({ type: "web", target: text(input, "url"), isSearch: false })],
  ["websearch", (input) => ({ type: "web", target: text(input, "query"), isSearch: true })],
  ["todowrite", (input) => ({ type: "todo", entries: todoEntries(input.todos) })],
  ["task", subagent],
  ["agent", subagent],
]);

export function toolDetailFor(toolName: string, input: ToolInput): ToolDetail {
  const known = TOOL_TABLE.get(toolName.toLowerCase());
  if (known) return known(input);
  const mcp = parseMcpToolName(toolName);
  if (mcp) return { type: "mcp", server: mcp.server, tool: mcp.tool, input: prettyJson(input) };
  return { type: "other", input: prettyJson(input) };
}

/** Splits `mcp__<server>__<tool>`; null for any other name. */
export function parseMcpToolName(toolName: string): { server: string; tool: string } | null {
  const match = /^mcp__(.+?)__(.+)$/.exec(toolName);
  const server = match?.[1];
  const tool = match?.[2];
  return server && tool ? { server, tool } : null;
}

export function prettyJson(value: unknown): string {
  let json: string;
  try {
    json = JSON.stringify(value, null, 2) ?? "";
  } catch {
    // Circular or otherwise unserialisable input: show nothing rather than fail the call.
    json = "";
  }
  return json.length > MAX_JSON_CHARS ? `${json.slice(0, MAX_JSON_CHARS)}\n… (truncated)` : json;
}

export function fileEdit(path: string, change: DiffResult, created = false): ToolDetail {
  return {
    type: "file_edit",
    path,
    diff: capDiff(change.diff),
    additions: change.additions,
    deletions: change.deletions,
    created,
  };
}

function capDiff(diff: string): string {
  if (diff.length <= MAX_DIFF_CHARS) return diff;
  const cut = diff.lastIndexOf("\n", MAX_DIFF_CHARS);
  return `${diff.slice(0, cut > 0 ? cut : MAX_DIFF_CHARS)}\n\\ Diff truncated`;
}

function subagent(input: ToolInput): ToolDetail {
  return {
    type: "subagent",
    description: text(input, "description"),
    agentType: optionalText(input, "subagent_type"),
  };
}

function multiEditDiff(edits: unknown): DiffResult {
  const parts: DiffResult[] = [];
  if (Array.isArray(edits)) {
    for (const edit of edits) {
      if (!isRecord(edit)) continue;
      parts.push(unifiedDiff(text(edit, "old_string"), text(edit, "new_string")));
    }
  }
  return {
    diff: parts
      .map((part) => part.diff)
      .filter((diff) => diff !== "")
      .join("\n"),
    additions: parts.reduce((sum, part) => sum + part.additions, 0),
    deletions: parts.reduce((sum, part) => sum + part.deletions, 0),
  };
}

function readRange(input: ToolInput): string | null {
  const pages = optionalText(input, "pages");
  if (pages) return `pages ${pages}`;
  const offset = positiveInt(input.offset);
  const limit = positiveInt(input.limit);
  if (offset !== null && limit !== null) return `lines ${offset}-${offset + limit - 1}`;
  if (offset !== null) return `from line ${offset}`;
  if (limit !== null) return `lines 1-${limit}`;
  return null;
}

function grepScope(input: ToolInput): string | null {
  const path = optionalText(input, "path");
  const filter = optionalText(input, "glob") ?? optionalText(input, "type");
  if (path && filter) return `${path} (${filter})`;
  return path ?? filter;
}

function todoEntries(todos: unknown): TodoEntry[] {
  if (!Array.isArray(todos)) return [];
  const entries: TodoEntry[] = [];
  for (const todo of todos) {
    if (!isRecord(todo)) continue;
    const status = todo.status;
    entries.push({
      text: text(todo, "content"),
      status: status === "in_progress" || status === "completed" ? status : "pending",
    });
  }
  return entries;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(input: ToolInput, key: string): string {
  const value = input[key];
  return typeof value === "string" ? value : "";
}

function optionalText(input: ToolInput, key: string): string | null {
  const value = input[key];
  return typeof value === "string" && value !== "" ? value : null;
}

function positiveInt(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : null;
}
