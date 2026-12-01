import type { ProviderInfo } from "@omegacode/contracts";

export const claudeReady: ProviderInfo = {
  id: "claude",
  label: "Claude Code",
  available: true,
  binaryPath: "/Users/you/.local/bin/claude",
  version: "2.4.1",
  auth: "ready",
  models: [
    {
      id: "sonnet",
      label: "Sonnet",
      description: "Balanced speed and depth",
      supportsEffort: true,
      isDefault: true,
    },
    {
      id: "opus",
      label: "Opus",
      description: "Most capable, slower",
      supportsEffort: true,
      isDefault: false,
    },
    {
      id: "haiku",
      label: "Haiku",
      description: "Fastest",
      supportsEffort: false,
      isDefault: false,
    },
  ],
  problem: null,
};

export const claudeSignedOut: ProviderInfo = { ...claudeReady, auth: "signed_out" };

export const claudeMissing: ProviderInfo = {
  id: "claude",
  label: "Claude Code",
  available: false,
  binaryPath: null,
  version: null,
  auth: "unknown",
  models: [],
  problem: "The claude binary was not found on your PATH.",
};

/** Codex has no adapter in the alpha; it is listed so the UI can say so. */
export const codexUnavailable: ProviderInfo = {
  id: "codex",
  label: "Codex",
  available: false,
  binaryPath: null,
  version: null,
  auth: "unknown",
  models: [],
  problem: "Codex support is not part of this alpha.",
};
