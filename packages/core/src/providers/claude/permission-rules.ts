/**
 * "Always allow" in words and in rules. Pure.
 *
 * With a permission request Claude Code suggests the rule changes that would stop it asking
 * again. The part of them that widens what the agent may do is what "always allow" stands
 * for: it is described to the user and, when accepted, applied to the running session only —
 * never to a settings file. What is described and what is applied are the same list.
 */
import type { PermissionMode } from "@omegacode/contracts";
import type { PermissionUpdate } from "./sdk.ts";

/**
 * Modes an accepted "always allow" may switch the session to. Skipping every approval is
 * not among them: that is only ever chosen in the mode picker, by name.
 */
const MODES_BY_SUGGESTION: ReadonlyMap<string, PermissionMode> = new Map([
  ["acceptEdits", "accept_edits"],
]);

const EDIT_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
const MAX_PARTS = 3;

/** What the updates cover, e.g. "`pnpm test:*` commands in this session"; null for none. */
export function describeAlwaysAllow(suggestions: readonly PermissionUpdate[]): string | null {
  const parts: string[] = [];
  for (const suggestion of suggestions) {
    switch (suggestion.type) {
      case "addRules":
      case "replaceRules":
        if (suggestion.behavior !== "allow") break;
        for (const rule of suggestion.rules)
          parts.push(describeRule(rule.toolName, rule.ruleContent));
        break;
      case "setMode":
        parts.push(describeMode(suggestion.mode));
        break;
      case "addDirectories":
        for (const directory of suggestion.directories) parts.push(`access to ${directory}`);
        break;
      case "removeRules":
      case "removeDirectories":
        break;
    }
  }
  const unique = [...new Set(parts)];
  if (unique.length === 0) return null;
  const shown = unique.slice(0, MAX_PARTS);
  if (unique.length > MAX_PARTS) shown.push("more");
  return `${joinList(shown)} in this session`;
}

/**
 * What accepting "always allow" applies: the suggestions that allow more, re-targeted at
 * the session. Left out are the ones its wording does not cover — deny and ask rules,
 * removals, a mode that only the mode picker may set.
 */
export function alwaysAllowUpdates(suggestions: readonly PermissionUpdate[]): PermissionUpdate[] {
  const updates: PermissionUpdate[] = [];
  for (const suggestion of suggestions) {
    switch (suggestion.type) {
      case "addRules":
      case "replaceRules":
        if (suggestion.behavior === "allow")
          updates.push({ ...suggestion, destination: "session" });
        break;
      case "setMode":
        if (MODES_BY_SUGGESTION.has(suggestion.mode)) {
          updates.push({ ...suggestion, destination: "session" });
        }
        break;
      case "addDirectories":
        updates.push({ ...suggestion, destination: "session" });
        break;
      case "removeRules":
      case "removeDirectories":
        break;
    }
  }
  return updates;
}

/** The permission mode the updates leave the session in; null when they do not change it. */
export function modeSetBy(updates: readonly PermissionUpdate[]): PermissionMode | null {
  let mode: PermissionMode | null = null;
  for (const update of updates) {
    if (update.type === "setMode") mode = MODES_BY_SUGGESTION.get(update.mode) ?? mode;
  }
  return mode;
}

function describeRule(toolName: string, ruleContent: string | undefined): string {
  const content = ruleContent?.trim();
  if (toolName === "Bash") return content ? `\`${content}\` commands` : "all commands";
  if (EDIT_TOOLS.has(toolName)) return content ? `edits to \`${content}\`` : "all edits";
  if (toolName === "Read") return content ? `reading \`${content}\`` : "all file reads";
  if (toolName === "WebFetch") {
    return content ? `fetching from ${content.replace(/^domain:/, "")}` : "all web fetches";
  }
  return content ? `\`${toolName}\` on \`${content}\`` : `all \`${toolName}\` calls`;
}

function describeMode(mode: string): string {
  return mode === "acceptEdits" ? "all edits" : `${mode} mode`;
}

function joinList(parts: readonly string[]): string {
  if (parts.length <= 1) return parts.join("");
  return `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}
