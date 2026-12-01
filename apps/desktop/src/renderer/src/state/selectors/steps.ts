/**
 * The one-line summary of a step row (docs/design.md §5, "Step rows"): icon, verb, target,
 * and a right-aligned result. Pure, so the wording is testable without rendering.
 */
import type { ToolCallItem, ToolDetail } from "@omegacode/contracts";
import { displayUrl, formatDuration, formatStepDuration, plural, relativePath } from "@/lib/format";
import type { Step, ToolStep } from "./work-group";

export type StepIcon =
  | "command"
  | "edit"
  | "read"
  | "search"
  | "web"
  | "plan"
  | "agent"
  | "reasoning"
  | "note"
  | "tool";

export interface StepSummary {
  icon: StepIcon;
  /** `Edit`, `Read`, `$` … present tense while the step is running. */
  verb: string;
  /** What the verb applies to; rendered in mono when `targetMono`. */
  target: string;
  targetMono: boolean;
  /** Right-aligned outcome, e.g. `exit 0 · 4.2s`. */
  result: string;
  resultTone: "default" | "danger";
  running: boolean;
  /** True for steps where the agent used the network (marked ↗). */
  network: boolean;
}

function countSteps(steps: readonly Step[]): number {
  return steps.reduce(
    (total, step) => total + 1 + (step.kind === "tool" ? countSteps(step.children) : 0),
    0,
  );
}

/** `lines 10-80` (the engine's wording) → `L10–80`. */
function formatRange(range: string | null): string {
  if (range === null) return "";
  const match = range.match(/(\d+)\D+(\d+)/);
  return match ? `L${match[1]}–${match[2]}` : range;
}

function isDeletion(detail: Extract<ToolDetail, { type: "file_edit" }>): boolean {
  return /^\+\+\+ \/dev\/null$/m.test(detail.diff);
}

function editVerb(detail: Extract<ToolDetail, { type: "file_edit" }>, running: boolean): string {
  if (detail.created) return running ? "Creating" : "Create";
  if (isDeletion(detail)) return running ? "Deleting" : "Delete";
  return running ? "Editing" : "Edit";
}

function elapsed(item: ToolCallItem): number | null {
  return item.completedAt === null ? null : Math.max(0, item.completedAt - item.createdAt);
}

function describeTool(step: ToolStep, cwd: string | null): Omit<StepSummary, "running"> {
  const { item } = step;
  const running = item.status === "running";
  const detail = item.detail;
  const base = { targetMono: true, resultTone: "default" as const, network: false };

  switch (detail.type) {
    case "command": {
      const time = elapsed(item);
      const parts: string[] = [];
      if (detail.exitCode !== null) parts.push(`exit ${detail.exitCode}`);
      if (time !== null) parts.push(formatStepDuration(time));
      return {
        ...base,
        icon: "command",
        verb: "$",
        target: detail.command,
        result: parts.join(" · "),
        resultTone: detail.exitCode !== null && detail.exitCode !== 0 ? "danger" : "default",
      };
    }
    case "file_edit": {
      const counts = [
        detail.additions > 0 ? `+${detail.additions}` : "",
        detail.deletions > 0 ? `−${detail.deletions}` : "",
      ].filter(Boolean);
      return {
        ...base,
        icon: "edit",
        verb: editVerb(detail, running),
        target: relativePath(detail.path, cwd),
        result: counts.join(" "),
      };
    }
    case "file_read":
      return {
        ...base,
        icon: "read",
        verb: running ? "Reading" : "Read",
        target: relativePath(detail.path, cwd),
        result: formatRange(detail.range),
      };
    case "search": {
      const scope = detail.scope === null ? "" : ` in ${relativePath(detail.scope, cwd)}`;
      return {
        ...base,
        icon: "search",
        verb: running ? "Searching" : "Search",
        target: `"${detail.query}"${scope}`,
        result: detail.resultCount === null ? "" : plural(detail.resultCount, "match", "matches"),
      };
    }
    case "web":
      return {
        ...base,
        icon: "web",
        verb: detail.isSearch
          ? running
            ? "Searching the web"
            : "Web search"
          : running
            ? "Fetching"
            : "Fetch",
        target: detail.isSearch ? `"${detail.target}"` : displayUrl(detail.target),
        result: "",
        network: true,
      };
    case "todo": {
      const done = detail.entries.filter((entry) => entry.status === "completed").length;
      return {
        ...base,
        icon: "plan",
        verb: "Plan updated",
        target: "",
        result: `${done} of ${detail.entries.length} done`,
      };
    }
    case "subagent": {
      const time = elapsed(item);
      const parts = [plural(countSteps(step.children), "step")];
      if (time !== null) parts.push(formatDuration(time));
      return {
        ...base,
        icon: "agent",
        verb: "Agent:",
        target: detail.description,
        targetMono: false,
        result: parts.join(" · "),
      };
    }
    case "mcp":
      return {
        ...base,
        icon: "tool",
        verb: running ? "Calling" : "Call",
        target: `${detail.server} · ${detail.tool}`,
        result: "",
      };
    case "other":
      return { ...base, icon: "tool", verb: item.toolName, target: "", result: "" };
  }
}

/** The first line of a note as plain text: markdown markers would only be noise in a row. */
function firstLine(text: string): string {
  const line = text.split("\n").find((candidate) => candidate.trim() !== "") ?? "";
  return line.replace(/^#+\s*/, "").replace(/`|\*\*/g, "");
}

export function describeStep(step: Step, cwd: string | null): StepSummary {
  if (step.kind === "reasoning") {
    const thinking = step.item.streaming || step.durationMs === null;
    return {
      icon: "reasoning",
      // Sub-second thoughts round up: "0s" would read as nothing having happened.
      verb: thinking
        ? "Thinking"
        : `Thought for ${formatDuration(Math.max(1000, step.durationMs ?? 0))}`,
      target: "",
      targetMono: false,
      result: "",
      resultTone: "default",
      running: step.item.streaming,
      network: false,
    };
  }
  if (step.kind === "note") {
    return {
      icon: "note",
      verb: "",
      target: firstLine(step.item.text),
      targetMono: false,
      result: "",
      resultTone: "default",
      running: step.item.streaming,
      network: false,
    };
  }
  const summary = describeTool(step, cwd);
  const { status, error } = step.item;
  if (status === "denied") return { ...summary, running: false, result: "Denied" };
  if (status === "failed" && summary.resultTone !== "danger") {
    // A non-zero exit already reads as a failure; everything else needs the word.
    const reason = error && error.length <= 40 ? error : "Failed";
    return { ...summary, running: false, result: reason, resultTone: "danger" };
  }
  return { ...summary, running: status === "running" };
}

/** Text for ⌘C on a focused step. */
export function stepCopyText(step: Step): string {
  if (step.kind !== "tool") return step.item.text;
  const detail = step.item.detail;
  switch (detail.type) {
    case "command":
      return detail.output === "" ? detail.command : `$ ${detail.command}\n${detail.output}`;
    case "file_edit":
      return detail.diff === "" ? detail.path : detail.diff;
    case "file_read":
      return detail.path;
    case "search":
      return detail.query;
    case "web":
      return detail.target;
    case "todo":
      return detail.entries.map((entry) => `- ${entry.text}`).join("\n");
    case "subagent":
      return detail.description;
    case "mcp":
    case "other":
      return detail.input;
  }
}

/** What an approval is asking for, in the bar's title: `Run command`, `Edit file`… */
export function requestTitle(detail: ToolDetail, toolName: string): string {
  switch (detail.type) {
    case "command":
      return "Run command";
    case "file_edit":
      return detail.created ? "Create file" : "Edit file";
    case "file_read":
      return "Read file";
    case "search":
      return "Search";
    case "web":
      return detail.isSearch ? "Search the web" : "Fetch from the web";
    case "todo":
      return "Update plan";
    case "subagent":
      return "Start agent";
    case "mcp":
      return `Call ${detail.server}`;
    case "other":
      return `Use ${toolName}`;
  }
}

/** The request's subject in one line, for the bar and the live-region announcement. */
export function requestSubject(detail: ToolDetail, cwd: string | null): string {
  switch (detail.type) {
    case "command":
      return detail.command;
    case "file_edit":
    case "file_read":
      return relativePath(detail.path, cwd);
    case "search":
      return detail.query;
    case "web":
      return detail.target;
    case "todo":
      return plural(detail.entries.length, "task");
    case "subagent":
      return detail.description;
    case "mcp":
      return detail.tool;
    case "other":
      return "";
  }
}
