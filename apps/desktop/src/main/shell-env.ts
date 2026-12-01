/**
 * Resolves the environment the user's terminal would have.
 *
 * An app launched from Finder inherits launchd's environment: PATH is just the system
 * directories, so `claude`, `git` from Homebrew or `node` from a version manager are not
 * found, and variables exported in the shell profile are missing. We ask the login shell
 * for its environment once at startup and hand that to the engine for child processes.
 *
 * Everything here is pure; the process and file system are passed in (see shell-probe.ts).
 * Values are never logged: the environment routinely contains credentials.
 */
import { join } from "node:path";

export type Env = Record<string, string>;

export interface ShellRunOptions {
  env: Env;
  timeoutMs: number;
}

export interface ShellRunResult {
  /** Whatever was printed, even when the shell failed or had to be stopped. */
  stdout: string;
  /** Null when the shell was stopped by a signal or by the timeout. */
  exitCode: number | null;
  timedOut: boolean;
}

/** Runs `file args…`. Rejects only when the process cannot be started at all. */
export type RunShell = (
  file: string,
  args: readonly string[],
  options: ShellRunOptions,
) => Promise<ShellRunResult>;

/** The two file system questions the fallback needs, so tests can answer them from memory. */
export interface FsProbe {
  /** Entry names of a directory; empty when it does not exist. */
  listDir(path: string): string[];
  /** Trimmed text of a file; null when it does not exist. */
  readText(path: string): string | null;
}

export interface ResolveShellEnvOptions {
  /** The app's own environment (`process.env` without undefined values). */
  baseEnv: Env;
  homeDir: string;
  /** Shells to ask, in order of preference. See `loginShellCandidates`. */
  shells: readonly string[];
  /** A random token that makes the output markers unique for this run. */
  token: string;
  run: RunShell;
  fs: FsProbe;
  timeoutMs?: number;
}

export interface ShellEnvResult {
  env: Env;
  source: "login-shell" | "fallback";
  /** The shell that answered; null for the fallback. */
  shell: string | null;
  /** Why each shell that was tried failed. Safe to log: contains no environment values. */
  failures: string[];
}

const DEFAULT_TIMEOUT_MS = 5000;
const PATH_DELIMITER = ":";
const SYSTEM_PATH_DIRS = ["/usr/bin", "/bin", "/usr/sbin", "/sbin"];
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const LOCALE_NAMES = ["LANG", "LC_ALL", "LC_CTYPE"];

/** Describe the probe shell itself, not the user's terminal; they must not leak to children. */
const SHELL_SESSION_NAMES = ["_", "SHLVL", "PWD", "OLDPWD"];

/**
 * Set only for the probe. oh-my-zsh otherwise checks for updates in interactive shells,
 * which is a network call and can block on a prompt nobody will ever answer.
 */
const PROBE_ONLY_ENV: Env = { DISABLE_AUTO_UPDATE: "true" };

export function loginShellCandidates(
  envShell: string | undefined,
  accountShell: string | undefined,
): string[] {
  const candidates = [envShell?.trim() ?? "", accountShell?.trim() ?? "", "/bin/zsh"];
  return [...new Set(candidates.filter((shell) => shell.length > 0))];
}

export function mergePath(...values: (string | undefined)[]): string {
  const entries = values.flatMap((value) => (value ?? "").split(PATH_DELIMITER));
  // An empty PATH entry means "the current directory"; never carry that into child processes.
  return [...new Set(entries.filter((entry) => entry.length > 0))].join(PATH_DELIMITER);
}

interface Markers {
  start: string;
  end: string;
}

function markers(token: string): Markers {
  return { start: `__OMEGA_ENV_${token}_START__`, end: `__OMEGA_ENV_${token}_END__` };
}

/**
 * The command the login shell runs. Each marker is printed from two pieces, so the marker
 * text never appears in the command line itself: shells whose profile echoes every command
 * (a DEBUG trap or preexec hook that sets the terminal title) cannot produce a false match.
 * `env -0` separates entries with NUL, which keeps multi-line values intact.
 */
export function buildCaptureCommand(token: string): string {
  const { start, end } = markers(token);
  const print = (marker: string): string => {
    const split = Math.floor(marker.length / 2);
    return `printf '%s%s' '${marker.slice(0, split)}' '${marker.slice(split)}'`;
  };
  return `${print(start)}; /usr/bin/env -0; ${print(end)}`;
}

/** Extracts the environment printed between the markers; null when they are missing. */
export function parseCapturedEnv(output: string, token: string): Env | null {
  const { start, end } = markers(token);
  const from = output.indexOf(start);
  if (from === -1) {
    return null;
  }
  const to = output.indexOf(end, from + start.length);
  if (to === -1) {
    return null;
  }
  const env: Env = {};
  for (const entry of output.slice(from + start.length, to).split("\0")) {
    const separator = entry.indexOf("=");
    if (separator <= 0) {
      continue;
    }
    const name = entry.slice(0, separator);
    if (ENV_NAME.test(name)) {
      env[name] = entry.slice(separator + 1);
    }
  }
  return env;
}

function compareVersions(a: string, b: string): number {
  const parse = (version: string) => version.replace(/^v/, "").split(".").map(Number);
  const [left, right] = [parse(a), parse(b)];
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) {
      return difference;
    }
  }
  return 0;
}

/**
 * The `bin` directory of the Node version nvm would activate: the newest installed version
 * matching the `default` alias when that alias is a version number, else the newest installed.
 */
export function nvmCurrentBinDir(homeDir: string, fs: FsProbe): string | null {
  const nvmDir = join(homeDir, ".nvm");
  const versionsDir = join(nvmDir, "versions", "node");
  const installed = fs
    .listDir(versionsDir)
    .filter((name) => /^v\d+\.\d+\.\d+$/.test(name))
    .sort(compareVersions);
  const alias = fs.readText(join(nvmDir, "alias", "default"))?.replace(/^v/, "") ?? "";
  const wanted = /^\d+(\.\d+){0,2}$/.test(alias)
    ? installed.filter((name) => name === `v${alias}` || name.startsWith(`v${alias}.`))
    : installed;
  const version = wanted.at(-1) ?? installed.at(-1);
  return version === undefined ? null : join(versionsDir, version, "bin");
}

/** Where developer tools usually live on macOS, most specific first. */
export function commonToolDirs(homeDir: string, fs: FsProbe): string[] {
  const nvmBin = nvmCurrentBinDir(homeDir, fs);
  return [
    ...(nvmBin === null ? [] : [nvmBin]),
    join(homeDir, ".local", "bin"),
    join(homeDir, ".bun", "bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
  ];
}

/**
 * GUI apps have no locale, so child tools fall back to the C locale and mangle non-ASCII
 * text (file names from git, clipboard helpers). A UTF-8 character type fixes that without
 * changing number or date formatting.
 */
function withUtf8Fallback(env: Env): Env {
  const hasLocale = LOCALE_NAMES.some((name) => (env[name] ?? "").length > 0);
  return hasLocale ? env : { ...env, LC_CTYPE: "en_US.UTF-8" };
}

export function fallbackEnv(baseEnv: Env, homeDir: string, fs: FsProbe): Env {
  const inherited = mergePath(baseEnv.PATH);
  const known = new Set(inherited.split(PATH_DELIMITER));
  // Directories already on the inherited PATH keep their position; only missing ones are
  // added, ahead of it, because a Finder launch inherits nothing but the system directories.
  const missing = commonToolDirs(homeDir, fs).filter((dir) => !known.has(dir));
  return withUtf8Fallback({
    ...baseEnv,
    PATH: mergePath(missing.join(PATH_DELIMITER), inherited, SYSTEM_PATH_DIRS.join(PATH_DELIMITER)),
  });
}

function fromShell(shellEnv: Env, baseEnv: Env): Env {
  const env: Env = { ...baseEnv, ...shellEnv };
  for (const name of SHELL_SESSION_NAMES) {
    delete env[name];
    const inherited = baseEnv[name];
    if (inherited !== undefined) {
      env[name] = inherited;
    }
  }
  for (const name of Object.keys(PROBE_ONLY_ENV)) {
    if (baseEnv[name] === undefined) {
      delete env[name];
    }
  }
  // The shell's order wins; anything only the app inherited is kept at the end.
  env.PATH = mergePath(shellEnv.PATH, baseEnv.PATH);
  return withUtf8Fallback(env);
}

function failureReason(result: ShellRunResult, timeoutMs: number): string {
  return result.timedOut
    ? `timed out after ${timeoutMs} ms`
    : `no environment in output (exit code ${result.exitCode})`;
}

/**
 * Asks each candidate shell in turn (`-i -l -c`, so both the login and the interactive
 * profile are read, where version managers usually hook in). The first one that reports a
 * PATH wins. If none does, falls back to the app's own environment plus the common tool
 * directories. Never rejects.
 */
export async function resolveShellEnv(options: ResolveShellEnvOptions): Promise<ShellEnvResult> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const failures: string[] = [];

  for (const shell of options.shells) {
    try {
      const result = await options.run(shell, ["-ilc", buildCaptureCommand(options.token)], {
        env: { ...options.baseEnv, ...PROBE_ONLY_ENV },
        timeoutMs,
      });
      // The exit code is not consulted: a profile may end with a failing command, or keep a
      // helper alive past the timeout, after the environment was printed in full.
      const shellEnv = parseCapturedEnv(result.stdout, options.token);
      if (shellEnv !== null && (shellEnv.PATH ?? "").length > 0) {
        return {
          env: fromShell(shellEnv, options.baseEnv),
          source: "login-shell",
          shell,
          failures,
        };
      }
      failures.push(`${shell}: ${failureReason(result, timeoutMs)}`);
    } catch (error) {
      failures.push(`${shell}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  return {
    env: fallbackEnv(options.baseEnv, options.homeDir, options.fs),
    source: "fallback",
    shell: null,
    failures,
  };
}
