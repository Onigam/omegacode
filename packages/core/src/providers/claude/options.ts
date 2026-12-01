/**
 * Session settings → the options object for the SDK's `query()`. Pure.
 *
 * Every option name here was checked against `sdk.d.ts` of
 * @anthropic-ai/claude-agent-sdk 0.3.333.
 */
import type { PermissionMode, ReasoningEffort } from "@omegacode/contracts";
import type { SessionConfig } from "../port.ts";
import type { CanUseTool, EffortLevel, SdkOptions, SdkPermissionMode } from "./sdk.ts";

export interface QueryOptionsInput {
  cwd: string;
  /** The user's installed Claude Code; the SDK's bundled copy is never used. */
  binary: string;
  env: Record<string, string>;
  config: SessionConfig;
  /** Exactly one of the two: continue a stored conversation, or name a new one. */
  conversation: { resume: string } | { sessionId: string };
  canUseTool: CanUseTool;
  spawn: NonNullable<SdkOptions["spawnClaudeCodeProcess"]>;
}

const PERMISSION_MODES: Readonly<Record<PermissionMode, SdkPermissionMode>> = {
  ask: "default",
  accept_edits: "acceptEdits",
  plan: "plan",
  full_auto: "bypassPermissions",
};

export function toSdkPermissionMode(mode: PermissionMode): SdkPermissionMode {
  return PERMISSION_MODES[mode];
}

/** Our effort levels are a subset of the SDK's (which adds `xhigh`), under the same names. */
export function toSdkEffort(effort: ReasoningEffort): EffortLevel {
  return effort;
}

/**
 * The model to ask for, or null for "whatever Claude Code would pick". The model list
 * contains a `default` entry that stands for exactly that, so it is never sent as an id.
 */
export function requestedModel(model: string | null): string | null {
  return model === null || model === "" || model === "default" ? null : model;
}

export function buildQueryOptions(input: QueryOptionsInput): SdkOptions {
  const model = requestedModel(input.config.model);
  const fullAuto = input.config.permissionMode === "full_auto";
  return {
    cwd: input.cwd,
    pathToClaudeCodeExecutable: input.binary,
    // Passed through as prepared by the engine; the SDK itself adds only its entrypoint
    // and version markers.
    env: input.env,
    ...(model === null ? {} : { model }),
    ...(input.config.effort === null ? {} : { effort: toSdkEffort(input.config.effort) }),
    permissionMode: toSdkPermissionMode(input.config.permissionMode),
    // The CLI refuses a later switch to bypassPermissions unless it was started with this.
    ...(fullAuto ? { allowDangerouslySkipPermissions: true } : {}),
    includePartialMessages: true,
    systemPrompt: { type: "preset", preset: "claude_code" },
    tools: { type: "preset", preset: "claude_code" },
    // All three is also the SDK's default when omitted; stated so that the user's own
    // settings, CLAUDE.md files, MCP servers and permission rules apply as in their
    // terminal even if that default changes again.
    settingSources: ["user", "project", "local"],
    // Summarised thinking, so reasoning can be shown as it streams.
    thinking: { type: "adaptive", display: "summarized" },
    canUseTool: input.canUseTool,
    ...input.conversation,
    spawnClaudeCodeProcess: input.spawn,
  };
}
