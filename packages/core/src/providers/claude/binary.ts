/**
 * Finding the user's Claude Code binary and asking it for its version.
 *
 * The lookup is a plain walk of PATH with an executable-bit check: no shell is involved,
 * and no file other than the candidate binaries is touched.
 */
import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { access, stat } from "node:fs/promises";
import path from "node:path";

const BINARY_NAME = "claude";
const VERSION_TIMEOUT_MS = 5_000;

export async function isExecutableFile(candidate: string): Promise<boolean> {
  try {
    const info = await stat(candidate);
    if (!info.isFile()) return false;
    await access(candidate, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** First executable called `name` in the directories of a PATH value, or null. */
export async function findOnPath(
  name: string,
  pathVariable: string | undefined,
): Promise<string | null> {
  for (const directory of (pathVariable ?? "").split(path.delimiter)) {
    // Relative entries (including the empty one, which means "here") depend on the
    // app's working directory, which says nothing about where the user installed things.
    if (!path.isAbsolute(directory)) continue;
    const candidate = path.join(directory, name);
    if (await isExecutableFile(candidate)) return candidate;
  }
  return null;
}

/** The configured binary if it is usable, else `claude` from PATH; null when there is none. */
export async function resolveClaudeBinary(
  binaryPath: string | null,
  env: Readonly<Record<string, string>>,
): Promise<string | null> {
  if (binaryPath !== null && binaryPath.trim() !== "") {
    return (await isExecutableFile(binaryPath)) ? binaryPath : null;
  }
  return findOnPath(BINARY_NAME, env.PATH);
}

/** "2.1.304 (Claude Code)" → "2.1.304". */
export function parseVersion(output: string): string | null {
  return /\d+\.\d+\.\d+[\w.+-]*/.exec(output)?.[0] ?? null;
}

/** Runs `<binary> --version`. Null when it fails, times out or prints no version. */
export function readClaudeVersion(
  binary: string,
  env: Readonly<Record<string, string>>,
): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(
      binary,
      ["--version"],
      { env: { ...env }, timeout: VERSION_TIMEOUT_MS, windowsHide: true },
      (error, stdout) => resolve(error ? null : parseVersion(stdout)),
    );
  });
}
