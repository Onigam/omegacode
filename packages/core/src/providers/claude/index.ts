/**
 * The Claude Code adapter: drives the user's own installed Claude Code CLI through
 * `@anthropic-ai/claude-agent-sdk` and translates it to the provider port.
 */
import { randomUUID } from "node:crypto";
import { query } from "@anthropic-ai/claude-agent-sdk";
import type { ProviderAdapter, ProviderAdapterDeps } from "../port.ts";
import { readClaudeVersion, resolveClaudeBinary } from "./binary.ts";
import { probeClaude } from "./probe.ts";
import { createProcessTracker, type ProcessTracker } from "./process.ts";
import type { ClaudeQueryFn } from "./sdk.ts";
import { openClaudeSession } from "./session.ts";
import { type AttachmentFiles, systemAttachmentFiles } from "./user-message.ts";

/** Everything the adapter reaches outside itself for. Tests replace the parts they script. */
export interface ClaudeAdapterInternals {
  /** The SDK's `query`, or a fake that scripts SDK messages without spawning anything. */
  query: ClaudeQueryFn;
  resolveBinary(binaryPath: string | null, env: Record<string, string>): Promise<string | null>;
  readVersion(binary: string, env: Record<string, string>): Promise<string | null>;
  randomUUID(): string;
  files: AttachmentFiles;
  createProcessTracker(): ProcessTracker;
  settle(): Promise<void>;
}

const systemInternals: ClaudeAdapterInternals = {
  query,
  resolveBinary: resolveClaudeBinary,
  readVersion: readClaudeVersion,
  randomUUID,
  files: systemAttachmentFiles,
  createProcessTracker: () => createProcessTracker(),
  // One macrotask: everything the SDK has already read is delivered before it runs.
  settle: () => new Promise((resolve) => setImmediate(resolve)),
};

export function createClaudeAdapter(deps: ProviderAdapterDeps): ProviderAdapter {
  return createClaudeAdapterWith(deps, {});
}

/** `createClaudeAdapter` with some of its collaborators replaced. For tests. */
export function createClaudeAdapterWith(
  deps: ProviderAdapterDeps,
  overrides: Partial<ClaudeAdapterInternals>,
): ProviderAdapter {
  const internals = { ...systemInternals, ...overrides };
  return {
    id: "claude",
    probe: (options) => probeClaude(options, { log: deps.log, ...internals }),
    openSession: (options) => openClaudeSession(options, { log: deps.log, ...internals }),
  };
}
