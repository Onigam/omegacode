import { describe, expect, it } from "vitest";
import { alwaysAllowUpdates, describeAlwaysAllow, modeSetBy } from "./permission-rules.ts";
import type { PermissionUpdate } from "./sdk.ts";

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
    const updates = alwaysAllowUpdates([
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

  it("applies only what widens access: no deny rules, no removals, no skipping every approval", () => {
    const allow: PermissionUpdate = {
      type: "addRules",
      rules: [{ toolName: "Bash", ruleContent: "ls:*" }],
      behavior: "allow",
      destination: "session",
    };
    const updates = alwaysAllowUpdates([
      allow,
      { type: "addRules", rules: [{ toolName: "Bash" }], behavior: "deny", destination: "session" },
      {
        type: "replaceRules",
        rules: [{ toolName: "Read" }],
        behavior: "ask",
        destination: "session",
      },
      {
        type: "removeRules",
        rules: [{ toolName: "Bash" }],
        behavior: "deny",
        destination: "session",
      },
      { type: "removeDirectories", directories: ["/tmp"], destination: "session" },
      { type: "setMode", mode: "bypassPermissions", destination: "session" },
      { type: "setMode", mode: "acceptEdits", destination: "localSettings" },
    ]);
    expect(updates).toEqual([
      allow,
      { type: "setMode", mode: "acceptEdits", destination: "session" },
    ]);
    // The wording covers every update that is applied.
    expect(describeAlwaysAllow(updates)).toBe("`ls:*` commands and all edits in this session");
    expect(modeSetBy(updates)).toBe("accept_edits");
    expect(modeSetBy([allow])).toBeNull();
  });
});
