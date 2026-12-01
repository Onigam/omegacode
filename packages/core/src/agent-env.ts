/**
 * Environments for the child processes the engine starts. Pure functions: the input is never
 * mutated and nothing is read from `process.env`.
 */

/** Claude Code's documented switches for its own telemetry and non-essential traffic. */
export const AGENT_TELEMETRY_OPT_OUT: Readonly<Record<string, string>> = {
  DISABLE_TELEMETRY: "1",
  DISABLE_ERROR_REPORTING: "1",
  DISABLE_BUG_COMMAND: "1",
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
};

/**
 * Set by Electron when the app's own binary is used as a Node runtime. Inherited by a child,
 * it makes every Electron app that child launches (VS Code, the user's own app under test)
 * start as plain Node and exit.
 */
const HOST_ONLY_VARIABLES = ["ELECTRON_RUN_AS_NODE"];

/**
 * Variables a host Claude Code session injects into its children. When the app is started
 * from inside such a session (a terminal in an agent, `pnpm dev` run by an agent) they would
 * make the user's own CLI behave as that host's child: skip its own login, report to the
 * host's socket, or carry the host's account identity. This is an explicit list on purpose:
 * settings a user may export themselves (model, effort, proxy, provider selection) pass
 * through untouched.
 */
const NESTED_SESSION_VARIABLES = [
  "CLAUDECODE",
  "CLAUDE_PID",
  "CLAUDE_AGENT_SDK_VERSION",
  "CLAUDE_AGENT_SDK_MCP_NO_PREFIX",
  "CLAUDE_CODE_ENTRYPOINT",
  "CLAUDE_CODE_EXECPATH",
  "CLAUDE_CODE_SESSION_ID",
  "CLAUDE_CODE_SESSION_ATTENDED",
  "CLAUDE_CODE_HOST_SESSION_ID",
  "CLAUDE_CODE_HOST_SHORT_TEMP_DIRS",
  "CLAUDE_CODE_CHILD_SESSION",
  "CLAUDE_CODE_CHILD_NOTES_DIR",
  "CLAUDE_CODE_MESSAGING_SOCKET",
  "CLAUDE_CODE_MESSAGING_TOKEN",
  "CLAUDE_CODE_SIMPLE",
  "CLAUDE_CODE_SDK_HAS_HOST_AUTH_REFRESH",
  "CLAUDE_CODE_DESKTOP_APP_VERSION",
  "CLAUDE_CODE_ACCOUNT_UUID",
  "CLAUDE_CODE_ORGANIZATION_UUID",
  "CLAUDE_CODE_USER_EMAIL",
];

function without(env: Readonly<Record<string, string>>, names: readonly string[]) {
  const result: Record<string, string> = { ...env };
  for (const name of names) delete result[name];
  return result;
}

/** Environment for anything the user launches through the app: terminals, the editor. */
export function buildUserProcessEnv(
  base: Readonly<Record<string, string>>,
): Record<string, string> {
  return without(base, HOST_ONLY_VARIABLES);
}

export interface AgentEnvOptions {
  /** `Settings.disableAgentTelemetry`. */
  disableTelemetry: boolean;
}

/** Environment for an agent session. */
export function buildAgentEnv(
  base: Readonly<Record<string, string>>,
  options: AgentEnvOptions,
): Record<string, string> {
  const env = without(base, [...HOST_ONLY_VARIABLES, ...NESTED_SESSION_VARIABLES]);
  // When the setting is off the user's own values (if any) pass through untouched.
  return options.disableTelemetry ? { ...env, ...AGENT_TELEMETRY_OPT_OUT } : env;
}
