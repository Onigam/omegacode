import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { findOnPath, parseVersion, resolveClaudeBinary } from "./binary.ts";

describe("PATH lookup", () => {
  let root: string;
  let first: string;
  let second: string;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), "omega-claude-path-"));
    first = path.join(root, "first");
    second = path.join(root, "second");
    await mkdir(first);
    await mkdir(second);
    // In `first`: a file that is not executable, which a PATH lookup must skip.
    await writeFile(path.join(first, "claude"), "#!/bin/sh\n");
    await chmod(path.join(first, "claude"), 0o644);
    await writeFile(path.join(second, "claude"), "#!/bin/sh\n");
    await chmod(path.join(second, "claude"), 0o755);
    // A directory named like the binary is not a binary either.
    await mkdir(path.join(root, "third", "claude"), { recursive: true });
  });

  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("returns the first executable file, skipping non-executables, directories and relative entries", async () => {
    const pathVariable = ["", "relative/bin", path.join(root, "third"), first, second].join(
      path.delimiter,
    );
    expect(await findOnPath("claude", pathVariable)).toBe(path.join(second, "claude"));
  });

  it("returns null when nothing on PATH matches, or PATH is unset", async () => {
    expect(await findOnPath("claude", first)).toBeNull();
    expect(await findOnPath("claude", undefined)).toBeNull();
  });

  it("prefers a configured path and does not fall back to PATH when it is unusable", async () => {
    const env = { PATH: second };
    const configured = path.join(second, "claude");
    expect(await resolveClaudeBinary(configured, env)).toBe(configured);
    expect(await resolveClaudeBinary(path.join(first, "claude"), env)).toBeNull();
    expect(await resolveClaudeBinary(null, env)).toBe(configured);
    expect(await resolveClaudeBinary(null, {})).toBeNull();
  });
});

describe("parseVersion", () => {
  it("extracts the version from the CLI's output", () => {
    expect(parseVersion("2.1.304 (Claude Code)\n")).toBe("2.1.304");
    expect(parseVersion("claude 3.0.0-beta.2")).toBe("3.0.0-beta.2");
    expect(parseVersion("command not found")).toBeNull();
  });
});
