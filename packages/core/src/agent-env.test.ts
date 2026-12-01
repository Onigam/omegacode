import { describe, expect, test } from "vitest";
import { AGENT_TELEMETRY_OPT_OUT, buildAgentEnv, buildUserProcessEnv } from "./agent-env.ts";

const base = {
  PATH: "/usr/bin",
  HOME: "/Users/someone",
  ELECTRON_RUN_AS_NODE: "1",
  CLAUDECODE: "1",
  CLAUDE_CODE_ENTRYPOINT: "cli",
  CLAUDE_CODE_SESSION_ID: "abc",
  CLAUDE_AGENT_SDK_VERSION: "0.3.0",
};

describe("buildAgentEnv", () => {
  test("adds the documented opt-out variables when telemetry is disabled", () => {
    const env = buildAgentEnv(base, { disableTelemetry: true });
    expect(env).toMatchObject({
      DISABLE_TELEMETRY: "1",
      DISABLE_ERROR_REPORTING: "1",
      DISABLE_BUG_COMMAND: "1",
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    });
    expect(env.PATH).toBe("/usr/bin");
    expect(env.HOME).toBe("/Users/someone");
  });

  test("adds nothing when telemetry is allowed, and keeps the user's own values", () => {
    const env = buildAgentEnv({ ...base, DISABLE_TELEMETRY: "0" }, { disableTelemetry: false });
    expect(env.DISABLE_TELEMETRY).toBe("0");
    for (const name of Object.keys(AGENT_TELEMETRY_OPT_OUT)) {
      if (name !== "DISABLE_TELEMETRY") expect(env).not.toHaveProperty(name);
    }
  });

  test.each([true, false])("always removes host and nested-session variables (%s)", (flag) => {
    const env = buildAgentEnv(base, { disableTelemetry: flag });
    for (const name of [
      "ELECTRON_RUN_AS_NODE",
      "CLAUDECODE",
      "CLAUDE_CODE_ENTRYPOINT",
      "CLAUDE_CODE_SESSION_ID",
      "CLAUDE_AGENT_SDK_VERSION",
    ]) {
      expect(env).not.toHaveProperty(name);
    }
  });

  test("does not mutate its input", () => {
    const input = { ...base };
    buildAgentEnv(input, { disableTelemetry: true });
    expect(input).toEqual(base);
  });
});

describe("buildUserProcessEnv", () => {
  test("removes only ELECTRON_RUN_AS_NODE", () => {
    const env = buildUserProcessEnv(base);
    expect(env).not.toHaveProperty("ELECTRON_RUN_AS_NODE");
    expect(env.CLAUDECODE).toBe("1");
    expect(env.PATH).toBe("/usr/bin");
  });
});
