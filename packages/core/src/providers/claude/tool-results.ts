/**
 * A finished tool call → the events that close its timeline row. Pure.
 *
 * Two sources describe a result: the `tool_result` block (the text the model reads) and,
 * on the same user message, `tool_use_result` (the tool's structured output, per-tool
 * shapes in sdk-tools.d.ts). The structured form is preferred when it parses.
 */
import type { ToolCallStatus, ToolDetail } from "@omegacode/contracts";
import type { ProviderEvent } from "../port.ts";
import { diffFromHunks } from "./line-diff.ts";
import { BashResultSchema, EditResultSchema, SearchResultSchema } from "./message-schemas.ts";
import { fileEdit } from "./tool-detail.ts";

export interface FinishedTool {
  key: string;
  toolName: string;
  /** The detail announced with `tool.started`. */
  detail: ToolDetail;
  /** Text of the `tool_result` block. */
  resultText: string;
  isError: boolean;
  /** `tool_use_result` of the carrying message; undefined when absent or ambiguous. */
  structured: unknown;
  /** Set when the user (or a rule) refused the call: the reason given, if any. */
  denial: { reason: string | null } | null;
}

/** Cap for command output carried in one event; the engine keeps less than this anyway. */
const MAX_OUTPUT_CHARS = 256_000;
const MAX_ERROR_CHARS = 500;

export function toolResultEvents(tool: FinishedTool): ProviderEvent[] {
  if (tool.denial) {
    return [
      {
        type: "tool.updated",
        key: tool.key,
        status: "denied",
        error: tool.denial.reason ?? shortError(tool.resultText),
      },
    ];
  }
  const status: ToolCallStatus = tool.isError ? "failed" : "completed";
  const error = tool.isError ? shortError(tool.resultText) : null;

  switch (tool.detail.type) {
    case "command":
      return commandEvents(tool, tool.detail, status, error);
    case "file_edit": {
      const detail = tool.isError ? null : finishedEdit(tool, tool.detail);
      return [
        { type: "tool.updated", key: tool.key, status, error, ...(detail ? { detail } : {}) },
      ];
    }
    case "search": {
      const resultCount = tool.isError ? null : searchResultCount(tool.structured);
      return [
        {
          type: "tool.updated",
          key: tool.key,
          status,
          error,
          ...(resultCount === null ? {} : { detail: { ...tool.detail, resultCount } }),
        },
      ];
    }
    case "file_read":
    case "web":
    case "todo":
    case "subagent":
    case "mcp":
    case "other":
      return [{ type: "tool.updated", key: tool.key, status, error }];
  }
}

function commandEvents(
  tool: FinishedTool,
  started: Extract<ToolDetail, { type: "command" }>,
  status: ToolCallStatus,
  error: string | null,
): ProviderEvent[] {
  const bash = BashResultSchema.safeParse(tool.structured);
  const failedExit = /^Exit code (\d+)\n?/.exec(tool.resultText);
  let output: string;
  let exitCode: number | null;
  if (tool.isError) {
    // A failed command has no structured output; its text starts with "Exit code N".
    output = failedExit ? tool.resultText.slice(failedExit[0].length) : tool.resultText;
    exitCode = failedExit?.[1] ? Number(failedExit[1]) : null;
  } else if (bash.success) {
    const { stdout, stderr = "" } = bash.data;
    output = stdout !== "" && stderr !== "" ? `${stdout}\n${stderr}` : stdout + stderr;
    // Interrupted or still running in the background: there is no exit code yet.
    const unfinished = bash.data.interrupted === true || bash.data.backgroundTaskId !== undefined;
    exitCode = unfinished ? null : 0;
    if (unfinished && output === "") output = tool.resultText;
  } else {
    output = tool.resultText;
    exitCode = 0;
  }

  const outputTruncated = output.length > MAX_OUTPUT_CHARS;
  if (outputTruncated) output = output.slice(0, MAX_OUTPUT_CHARS);
  const events: ProviderEvent[] = [];
  // The output travels as `tool.output`; the closing detail adds the exit code and leaves
  // `output` empty, which the engine reads as "keep what was streamed".
  if (output !== "") events.push({ type: "tool.output", key: tool.key, delta: output });
  events.push({
    type: "tool.updated",
    key: tool.key,
    status,
    error: tool.isError && exitCode !== null ? `Exit code ${exitCode}` : error,
    detail: { ...started, output: "", outputTruncated, exitCode },
  });
  return events;
}

function finishedEdit(
  tool: FinishedTool,
  started: Extract<ToolDetail, { type: "file_edit" }>,
): ToolDetail | null {
  const structured = EditResultSchema.safeParse(tool.structured);
  // Only Write can create a file; its result says so in `type`, or failing that in its text.
  const created =
    tool.toolName.toLowerCase() === "write" &&
    (structured.success
      ? structured.data.type === "create"
      : /created successfully/i.test(tool.resultText));
  if (structured.success && structured.data.structuredPatch.length > 0) {
    return fileEdit(started.path, diffFromHunks(structured.data.structuredPatch), created);
  }
  // No patch from the CLI: keep the diff built from the tool input.
  return created === started.created ? null : { ...started, created };
}

function searchResultCount(structured: unknown): number | null {
  const parsed = SearchResultSchema.safeParse(structured);
  if (!parsed.success) return null;
  const { mode, numFiles, numLines, numMatches, totalMatches } = parsed.data;
  const value =
    mode === "content" ? numLines : mode === "count" ? numMatches : (totalMatches ?? numFiles);
  return value !== undefined && Number.isInteger(value) && value >= 0 ? value : null;
}

/** Plain text of a `tool_result` block's content (a string, or text and other blocks). */
export function toolResultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const block of content) {
    if (typeof block !== "object" || block === null) continue;
    if ("type" in block && block.type === "text" && "text" in block) {
      if (typeof block.text === "string") parts.push(block.text);
    }
  }
  return parts.join("\n");
}

function shortError(text: string): string | null {
  // Claude Code wraps some tool errors in this tag for the model's benefit.
  const plain = text.replace(/<\/?tool_use_error>/g, "").trim();
  if (plain === "") return null;
  return plain.length > MAX_ERROR_CHARS ? `${plain.slice(0, MAX_ERROR_CHARS)}…` : plain;
}
