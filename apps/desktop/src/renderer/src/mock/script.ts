/**
 * The vocabulary scenarios use to describe what the mock agent does in a turn. A script is
 * data; `TurnRunner` plays it either instantly (to build history) or over time (live).
 */
import type { NoticeItem, Question, ToolDetail } from "@omegacode/contracts";

export interface ToolScript {
  type: "tool";
  toolName: string;
  /** How the call looks when it starts. */
  detail: ToolDetail;
  /** How it looks when it ends; defaults to `detail`. */
  result?: ToolDetail;
  /** Run time once approved. */
  ms?: number;
  /** Command output, streamed chunk by chunk before the call completes. */
  outputChunks?: string[];
  /** Ends the call as failed, with this reason. */
  fail?: string;
  /** Asks the user first, unless the thread's mode or an allow rule covers it. */
  approval?: { reason: string | null; alwaysAllowScope: string | null };
  /** Calls made inside a sub-agent. */
  children?: ToolScript[];
}

export type ScriptStep =
  | ToolScript
  /** `pauseMs` is extra thinking time, so history shows believable durations. */
  | { type: "reasoning"; text: string; pauseMs?: number }
  | { type: "text"; text: string }
  /** Tool calls issued together, as agents do; each may wait on its own approval. */
  | { type: "parallel"; tools: ToolScript[] }
  | { type: "question"; questions: Question[] }
  | { type: "plan"; plan: string }
  | { type: "notice"; level: NoticeItem["level"]; code: NoticeItem["code"]; text: string }
  /** Ends the turn as failed. */
  | { type: "fail"; error: string; code: NoticeItem["code"] }
  /** Ends the turn as if the user pressed Stop. */
  | { type: "stop" }
  /** Everything before this marker is history; everything after plays on timers. */
  | { type: "live" };

export const think = (text: string, pauseMs = 0): ScriptStep => ({
  type: "reasoning",
  text,
  pauseMs,
});
export const stop: ScriptStep = { type: "stop" };
export const say = (text: string): ScriptStep => ({ type: "text", text });
export const live: ScriptStep = { type: "live" };

interface ShellOptions {
  output?: string;
  exit?: number;
  ms?: number;
  cwd?: string;
  approval?: { reason?: string; scope?: string };
}

export function sh(command: string, options: ShellOptions = {}): ToolScript {
  const output = options.output ?? "";
  const exitCode = options.exit ?? 0;
  const base = {
    type: "command" as const,
    command,
    cwd: options.cwd ?? null,
    outputTruncated: false,
  };
  const lines = output === "" ? [] : output.split(/(?<=\n)/);
  // Three chunks at most: enough to show output streaming without slowing a scenario down.
  const size = Math.max(1, Math.ceil(lines.length / 3));
  const chunks: string[] = [];
  for (let index = 0; index < lines.length; index += size) {
    chunks.push(lines.slice(index, index + size).join(""));
  }
  return {
    type: "tool",
    toolName: "Bash",
    detail: { ...base, output: "", exitCode: null },
    result: { ...base, output, exitCode },
    outputChunks: chunks,
    ms: options.ms ?? 900,
    ...(exitCode === 0 ? {} : { fail: `Exit code ${exitCode}` }),
    ...(options.approval
      ? {
          approval: {
            reason: options.approval.reason ?? null,
            alwaysAllowScope: options.approval.scope ?? null,
          },
        }
      : {}),
  };
}

function countDiff(diff: string): { additions: number; deletions: number } {
  let additions = 0;
  let deletions = 0;
  for (const line of diff.split("\n")) {
    if (line.startsWith("+") && !line.startsWith("+++")) additions += 1;
    else if (line.startsWith("-") && !line.startsWith("---")) deletions += 1;
  }
  return { additions, deletions };
}

export function edit(
  path: string,
  diff: string,
  options: { created?: boolean; approval?: boolean } = {},
): ToolScript {
  const created = options.created ?? false;
  return {
    type: "tool",
    toolName: created ? "Write" : "Edit",
    detail: { type: "file_edit", path, diff: "", additions: 0, deletions: 0, created },
    result: { type: "file_edit", path, diff, ...countDiff(diff), created },
    ms: 350,
    ...(options.approval ? { approval: { reason: null, alwaysAllowScope: null } } : {}),
  };
}

export function read(path: string, range: string | null = null): ToolScript {
  return { type: "tool", toolName: "Read", detail: { type: "file_read", path, range }, ms: 220 };
}

export function search(query: string, scope: string | null, resultCount: number): ToolScript {
  return {
    type: "tool",
    toolName: "Grep",
    detail: { type: "search", query, scope, resultCount: null },
    result: { type: "search", query, scope, resultCount },
    ms: 300,
  };
}

export function web(target: string, isSearch = false): ToolScript {
  return {
    type: "tool",
    toolName: isSearch ? "WebSearch" : "WebFetch",
    detail: { type: "web", target, isSearch },
    ms: 1400,
  };
}

type TodoStatus = "pending" | "in_progress" | "completed";

/** `todo(["done", "Add a clock"], ["doing", "Fix the test"], "Run the suite")` */
export function todo(...entries: (string | [TodoStatus | "done" | "doing", string])[]): ToolScript {
  const normalise = (status: TodoStatus | "done" | "doing"): TodoStatus =>
    status === "done" ? "completed" : status === "doing" ? "in_progress" : status;
  return {
    type: "tool",
    toolName: "TodoWrite",
    detail: {
      type: "todo",
      entries: entries.map((entry) =>
        typeof entry === "string"
          ? { text: entry, status: "pending" }
          : { text: entry[1], status: normalise(entry[0]) },
      ),
    },
    ms: 80,
  };
}

export function agent(description: string, children: ToolScript[]): ToolScript {
  return {
    type: "tool",
    toolName: "Task",
    detail: { type: "subagent", description, agentType: "Explore" },
    children,
  };
}

export function mcp(server: string, tool: string, input: unknown): ToolScript {
  return {
    type: "tool",
    toolName: `mcp__${server}__${tool}`,
    detail: { type: "mcp", server, tool, input: JSON.stringify(input, null, 2) },
    ms: 400,
  };
}

// ── Diffs ────────────────────────────────────────────────────────────────────

interface HunkSpec {
  oldStart: number;
  newStart: number;
  /** Lines with their leading ` `, `+` or `-`. */
  lines: string[];
  section?: string;
}

/** Builds a unified diff with correct hunk counts, so sample data can never be malformed. */
export function hunks(
  path: string,
  specs: HunkSpec[],
  kind: "modified" | "added" | "deleted" = "modified",
): string {
  const header = [
    `--- ${kind === "added" ? "/dev/null" : `a/${path}`}`,
    `+++ ${kind === "deleted" ? "/dev/null" : `b/${path}`}`,
  ];
  const body = specs.flatMap((spec) => {
    const oldCount = spec.lines.filter((line) => !line.startsWith("+")).length;
    const newCount = spec.lines.filter((line) => !line.startsWith("-")).length;
    const section = spec.section ? ` ${spec.section}` : "";
    return [
      `@@ -${spec.oldStart},${oldCount} +${spec.newStart},${newCount} @@${section}`,
      ...spec.lines,
    ];
  });
  return [...header, ...body].join("\n");
}

/** Wraps a bare diff in the `diff --git` header that `git diff` prints. */
export function gitDiff(
  path: string,
  bare: string,
  kind: "modified" | "added" | "deleted",
): string {
  const mode =
    kind === "added"
      ? ["new file mode 100644"]
      : kind === "deleted"
        ? ["deleted file mode 100644"]
        : [];
  return [`diff --git a/${path} b/${path}`, ...mode, "index 3f1c2aa..9b04e17 100644", bare].join(
    "\n",
  );
}
