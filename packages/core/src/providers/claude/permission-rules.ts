/**
 * "Always allow" in words and in rules. Pure.
 *
 * With a permission request Claude Code suggests the rule changes that would stop it asking
 * again. We describe them for the user and, when accepted, apply them to the running
 * session only — never to a settings file.
 */
import type { PermissionUpdate } from "./sdk.ts";

const EDIT_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
const MAX_PARTS = 3;

/** What accepting the suggestions would cover, e.g. "`pnpm test:*` commands in this session". */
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

/** The suggestions re-targeted at the session; a plain allow rule for the tool if there are none. */
export function sessionScopedUpdates(
  toolName: string,
  suggestions: readonly PermissionUpdate[],
): PermissionUpdate[] {
  if (suggestions.length === 0) {
    return [{ type: "addRules", rules: [{ toolName }], behavior: "allow", destination: "session" }];
  }
  return suggestions.map((suggestion) => ({ ...suggestion, destination: "session" }));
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
  if (mode === "acceptEdits") return "all edits";
  if (mode === "bypassPermissions") return "every action";
  return `${mode} mode`;
}

function joinList(parts: readonly string[]): string {
  if (parts.length <= 1) return parts.join("");
  return `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}
