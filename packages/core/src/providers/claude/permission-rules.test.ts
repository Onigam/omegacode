import { describe, expect, it } from "vitest";
import { describeAlwaysAllow, sessionScopedUpdates } from "./permission-rules.ts";

describe("always-allow wording", () => {
  it("describes command rules, edit mode and directories", () => {
    expect(
      describeAlwaysAllow([
        {
          type: "addRules",
          rules: [{ toolName: "Bash", ruleContent: "pnpm test:*" }],
          behavior: "allow",
          destination: "localSettings",
        },
      ]),
    ).toBe("`pnpm test:*` commands in this session");
    expect(
      describeAlwaysAllow([{ type: "setMode", mode: "acceptEdits", destination: "session" }]),
    ).toBe("all edits in this session");
    expect(
      describeAlwaysAllow([
        {
          type: "addRules",
          rules: [{ toolName: "Read", ruleContent: "//tmp/**" }, { toolName: "mcp__gh__list" }],
          behavior: "allow",
          destination: "session",
        },
        { type: "addDirectories", directories: ["/tmp/work"], destination: "session" },
      ]),
    ).toBe("reading `//tmp/**`, all `mcp__gh__list` calls and access to /tmp/work in this session");
  });

  it("offers nothing when there is nothing to allow", () => {
    expect(describeAlwaysAllow([])).toBeNull();
    expect(
      describeAlwaysAllow([
        {
          type: "addRules",
          rules: [{ toolName: "Bash" }],
          behavior: "deny",
          destination: "session",
        },
      ]),
    ).toBeNull();
  });

  it("never targets a settings file", () => {
    const updates = sessionScopedUpdates("Bash", [
      {
        type: "addRules",
        rules: [{ toolName: "Bash", ruleContent: "ls:*" }],
        behavior: "allow",
        destination: "userSettings",
      },
      { type: "addDirectories", directories: ["/tmp"], destination: "projectSettings" },
    ]);
    expect(updates.map((update) => update.destination)).toEqual(["session", "session"]);
  });
});
