import type { AccountInfo, ModelInfo as SdkModelInfo } from "@anthropic-ai/claude-agent-sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { systemTimers } from "../../deps.ts";
import { silentLogger } from "../../logger.ts";
import { createFakeSdk, type FakeQuery } from "./fake-sdk.ts";
import { createClaudeAdapterWith } from "./index.ts";
import { flush } from "./test-fixtures.ts";

const BINARY = "/opt/bin/claude";
const env = { PATH: "/opt/bin", HOME: "/home/test" };

const models: SdkModelInfo[] = [
  {
    value: "default",
    displayName: "Default (recommended)",
    description: "Best for most tasks",
    supportsEffort: true,
  },
  { value: "haiku", displayName: "Haiku", description: "" },
];

function probeWith(
  account: AccountInfo | undefined,
  overrides: { models?: SdkModelInfo[] | undefined; configure?: (query: FakeQuery) => void } = {},
) {
  const sdk = createFakeSdk(
    overrides.configure ??
      ((query) => {
        query.initialization = () =>
          Promise.resolve({
            commands: [],
            account,
            models: "models" in overrides ? overrides.models : models,
          });
      }),
  );
  const adapter = createClaudeAdapterWith(
    { log: silentLogger, timers: systemTimers },
    {
      query: sdk.query,
      resolveBinary: () => Promise.resolve(BINARY),
      readVersion: () => Promise.resolve("2.1.304"),
    },
  );
  return { sdk, info: adapter.probe({ binaryPath: null, env }) };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("probe", () => {
  it("reports version, sign-in state and models without sending a prompt", async () => {
    const { sdk, info } = probeWith({ tokenSource: "claude.ai", apiProvider: "firstParty" });
    expect(await info).toEqual({
      id: "claude",
      label: "Claude Code",
      available: true,
      binaryPath: BINARY,
      version: "2.1.304",
      auth: "ready",
      problem: null,
      models: [
        {
          id: "default",
          label: "Default (recommended)",
          description: "Best for most tasks",
          supportsEffort: true,
          isDefault: true,
        },
        { id: "haiku", label: "Haiku", supportsEffort: false, isDefault: false },
      ],
    });
    await flush();
    const query = sdk.current;
    expect(query.received).toEqual([]);
    expect(query.promptEnded).toBe(true);
    expect(query.closed).toBe(true);
    expect(query.options).toMatchObject({
      pathToClaudeCodeExecutable: BINARY,
      persistSession: false,
      mcpServers: {},
      strictMcpConfig: true,
      settings: { disableAllHooks: true },
    });
    expect(query.options).not.toHaveProperty("canUseTool");
  });

  it("never lets account identity reach the result", async () => {
    const { info } = probeWith({
      email: "someone@example.com",
      organization: "Example Org",
      subscriptionType: "max",
      tokenSource: "claude.ai",
    });
    const serialised = JSON.stringify(await info);
    expect(serialised).not.toContain("someone@example.com");
    expect(serialised).not.toContain("Example Org");
    expect(serialised).not.toContain("max");
  });

  it.each([
    ["an OAuth token", { tokenSource: "claude.ai" }, "ready"],
    ["an API key", { tokenSource: "none", apiKeySource: "ANTHROPIC_API_KEY" }, "ready"],
    ["a third-party provider", { apiProvider: "bedrock" }, "ready"],
    ["only an account email", { email: "someone@example.com" }, "ready"],
    ["no token and no key", { tokenSource: "none", apiProvider: "firstParty" }, "signed_out"],
    ["nothing either way", {}, "unknown"],
  ] as const)("reads %s as %s", async (_label, account, auth) => {
    const { info } = probeWith(account);
    expect((await info).auth).toBe(auth);
  });

  it("explains what to do when signed out", async () => {
    const { info } = probeWith({ tokenSource: "none" });
    expect(await info).toMatchObject({
      available: true,
      auth: "signed_out",
      problem:
        "Claude Code is not signed in. Run `claude auth login` in a terminal, then press Refresh.",
    });
  });

  it("offers only the CLI default when the model list is missing, rather than inventing ids", async () => {
    const { info } = probeWith({ tokenSource: "claude.ai" }, { models: undefined });
    expect((await info).models).toEqual([
      {
        id: "default",
        label: "Default",
        description: "The model Claude Code is configured to use",
        supportsEffort: false,
        isDefault: true,
      },
    ]);
  });

  it("marks the first model as default when the CLI lists none as such", async () => {
    const { info } = probeWith(
      { tokenSource: "claude.ai" },
      {
        models: [
          { value: "opus", displayName: "Opus", description: "" },
          { value: "sonnet", displayName: "Sonnet", description: "" },
        ],
      },
    );
    expect((await info).models.map((model) => [model.id, model.isDefault])).toEqual([
      ["opus", true],
      ["sonnet", false],
    ]);
  });

  it("says unknown, not signed out, when the handshake fails", async () => {
    const { sdk, info } = probeWith(undefined, {
      configure: (query) => {
        query.initialization = () => Promise.reject(new Error("spawn EACCES"));
      },
    });
    expect(await info).toMatchObject({
      available: true,
      version: "2.1.304",
      auth: "unknown",
      problem: null,
    });
    expect(sdk.current.closed).toBe(true);
  });

  it("gives up on a silent CLI after 15 seconds and still closes it", async () => {
    vi.useFakeTimers();
    const { sdk, info } = probeWith(undefined, {
      configure: (query) => {
        query.initialization = () => new Promise(() => {});
      },
    });
    let settled = false;
    void info.then(() => {
      settled = true;
    });
    await vi.advanceTimersByTimeAsync(14_999);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await info).toMatchObject({ available: true, auth: "unknown" });
    expect(sdk.current.closed).toBe(true);
  });

  it("reports a missing installation without starting anything", async () => {
    const sdk = createFakeSdk();
    const adapter = createClaudeAdapterWith(
      { log: silentLogger, timers: systemTimers },
      { query: sdk.query, resolveBinary: () => Promise.resolve(null) },
    );
    expect(await adapter.probe({ binaryPath: null, env })).toEqual({
      id: "claude",
      label: "Claude Code",
      available: false,
      binaryPath: null,
      version: null,
      auth: "unknown",
      models: [],
      problem: "Claude Code is not installed. Install it, then press Refresh.",
    });
    expect((await adapter.probe({ binaryPath: "/nope/claude", env })).problem).toMatch(
      /configured path/,
    );
    expect(sdk.queries).toHaveLength(0);
  });

  it("reports a binary that does not run, and never throws", async () => {
    const sdk = createFakeSdk();
    const broken = createClaudeAdapterWith(
      { log: silentLogger, timers: systemTimers },
      {
        query: sdk.query,
        resolveBinary: () => Promise.resolve(BINARY),
        readVersion: () => Promise.resolve(null),
      },
    );
    expect(await broken.probe({ binaryPath: null, env })).toMatchObject({
      available: false,
      binaryPath: BINARY,
      problem: expect.stringContaining("did not start"),
    });

    const exploding = createClaudeAdapterWith(
      { log: silentLogger, timers: systemTimers },
      { query: sdk.query, resolveBinary: () => Promise.reject(new Error("EIO")) },
    );
    expect(await exploding.probe({ binaryPath: null, env })).toMatchObject({
      available: false,
      auth: "unknown",
    });
  });
});
