/**
 * Detects Claude Code: where it is, its version, whether it is signed in, which models it
 * offers. Never throws and never sends a prompt.
 *
 * Privacy: sign-in state comes only from what the CLI itself reports. This module does not
 * read `~/.claude.json`, `~/.claude/` or the Keychain, and account identity is reduced to a
 * yes/no while parsing (see `InitializationSchema`), so it cannot reach the result or a log.
 */
import { homedir } from "node:os";
import type { ModelInfo, ProviderAuthState, ProviderInfo } from "@omegacode/contracts";
import type { Timers } from "../../deps.ts";
import type { Logger } from "../../logger.ts";
import type { ProbeOptions } from "../port.ts";
import { createInputQueue } from "./input-queue.ts";
import { type Initialization, InitializationSchema } from "./message-schemas.ts";
import type { ClaudeQueryFn, SDKUserMessage } from "./sdk.ts";

export interface ProbeDeps {
  log: Logger;
  timers: Timers;
  query: ClaudeQueryFn;
  resolveBinary(binaryPath: string | null, env: Record<string, string>): Promise<string | null>;
  readVersion(binary: string, env: Record<string, string>): Promise<string | null>;
}

const LABEL = "Claude Code";
const INITIALIZATION_TIMEOUT_MS = 15_000;

/** Stands for "whatever model Claude Code picks" when the CLI did not list its models. */
const CLI_DEFAULT_MODEL: ModelInfo = {
  id: "default",
  label: "Default",
  description: "The model Claude Code is configured to use",
  supportsEffort: false,
  isDefault: true,
};

export async function probeClaude(options: ProbeOptions, deps: ProbeDeps): Promise<ProviderInfo> {
  const unavailable = (binaryPath: string | null, problem: string): ProviderInfo => ({
    id: "claude",
    label: LABEL,
    available: false,
    binaryPath,
    version: null,
    auth: "unknown",
    models: [],
    problem,
  });

  try {
    const binary = await deps.resolveBinary(options.binaryPath, options.env);
    if (binary === null) {
      return unavailable(
        null,
        options.binaryPath === null
          ? "Claude Code is not installed. Install it, then press Refresh."
          : "There is no runnable Claude Code at the configured path. Check it in Settings, then press Refresh.",
      );
    }
    const version = await deps.readVersion(binary, options.env);
    if (version === null) {
      return unavailable(
        binary,
        "Claude Code was found but did not start. Try running `claude` in a terminal.",
      );
    }

    const initialization = await readInitialization(binary, options.env, deps);
    const auth = initialization ? authState(initialization) : "unknown";
    return {
      id: "claude",
      label: LABEL,
      available: true,
      binaryPath: binary,
      version,
      auth,
      models: modelList(initialization),
      problem:
        auth === "signed_out"
          ? "Claude Code is not signed in. Run `claude auth login` in a terminal, then press Refresh."
          : null,
    };
  } catch (error) {
    deps.log.warn("claude: probe failed", { error: errorName(error) });
    return unavailable(null, "Claude Code could not be checked. Press Refresh to try again.");
  }
}

/**
 * Starts the CLI, reads its handshake and stops it. The prompt stream never yields, so no
 * message — and therefore no API request for the model — is ever made.
 */
async function readInitialization(
  binary: string,
  env: Record<string, string>,
  deps: ProbeDeps,
): Promise<Initialization | null> {
  const prompt = createInputQueue<SDKUserMessage>();
  const abortController = new AbortController();
  let cancelTimeout = () => {};
  let query: ReturnType<ClaudeQueryFn> | null = null;
  try {
    query = deps.query({
      prompt,
      options: {
        pathToClaudeCodeExecutable: binary,
        abortController,
        // A neutral directory: the probe is about the installation, not about a project.
        cwd: env.HOME ?? homedir(),
        env: {
          ...env,
          // The probe needs no IDE connection and no claude.ai connectors; leaving them
          // off keeps it quick and quiet.
          ENABLE_CLAUDEAI_MCP_SERVERS: "false",
          CLAUDE_CODE_AUTO_CONNECT_IDE: "0",
          CLAUDE_CODE_IDE_SKIP_AUTO_INSTALL: "1",
        },
        persistSession: false,
        settingSources: ["user"],
        // The user's hooks and MCP servers must not run for a health check.
        settings: { disableAllHooks: true },
        mcpServers: {},
        strictMcpConfig: true,
        stderr: () => {},
      },
    });
    const timedOut = new Promise<null>((resolve) => {
      cancelTimeout = deps.timers.setTimeout(() => resolve(null), INITIALIZATION_TIMEOUT_MS);
    });
    const raw = await Promise.race([query.initializationResult(), timedOut]);
    if (raw === null) {
      deps.log.warn("claude: probe timed out waiting for the CLI handshake");
      return null;
    }
    const parsed = InitializationSchema.safeParse(raw);
    return parsed.success ? parsed.data : null;
  } catch (error) {
    deps.log.warn("claude: probe could not read the CLI handshake", { error: errorName(error) });
    return null;
  } finally {
    cancelTimeout();
    prompt.end();
    abortController.abort();
    try {
      query?.close();
    } catch {
      // Closing an already-dead query is not a failure of the probe.
    }
  }
}

/** `signed_out` only when the CLI positively reports no credential of any kind. */
function authState(initialization: Initialization): ProviderAuthState {
  const account = initialization.account;
  if (!account) return "unknown";
  // Bedrock, Vertex and the like authenticate outside Claude Code.
  if (account.apiProvider !== undefined && account.apiProvider !== "firstParty") return "ready";
  if (present(account.tokenSource) || present(account.apiKeySource)) return "ready";
  if (account.email === true || account.subscriptionType === true) return "ready";
  return account.tokenSource === "none" || account.apiKeySource === "none"
    ? "signed_out"
    : "unknown";
}

function present(source: string | undefined): boolean {
  return source !== undefined && source !== "" && source !== "none";
}

function modelList(initialization: Initialization | null): ModelInfo[] {
  const models = (initialization?.models ?? []).map(
    (model): ModelInfo => ({
      id: model.value,
      label: model.displayName?.trim() || model.value,
      ...(model.description?.trim() ? { description: model.description.trim() } : {}),
      supportsEffort: model.supportsEffort === true,
      isDefault: model.value === "default",
    }),
  );
  if (models.length === 0) return [CLI_DEFAULT_MODEL];
  // Exactly one default: the CLI's own `default` entry, else the first it listed.
  const [first, ...rest] = models;
  if (first && !models.some((model) => model.isDefault))
    return [{ ...first, isDefault: true }, ...rest];
  return models;
}

/** The error's class name: enough to diagnose, and free of paths and message text. */
function errorName(error: unknown): string {
  return error instanceof Error ? error.name : typeof error;
}
