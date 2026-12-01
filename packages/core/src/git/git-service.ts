/**
 * Read-only view of a working directory's git state. Shells out to `git`; never writes to
 * the repository (not even the index refresh `git status` would do: optional locks are off).
 *
 * All paths in and out are relative to the `cwd` given, which may be a subdirectory of the
 * repository: only changes under it are reported.
 */
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import type { ChangedFile, GitStatus } from "@omegacode/contracts";
import { EngineError } from "../errors.ts";
import { errorMessage } from "../event-bus.ts";
import type { Logger } from "../logger.ts";
import type { ProcessRunner, RunResult } from "../process/process-runner.ts";
import {
  type FileStat,
  parseNumstat,
  parsePorcelainV2,
  type StatusEntry,
  splitNul,
} from "./parse.ts";
import { describeUntracked, mapLimited } from "./untracked.ts";

export interface GitService {
  status(cwd: string): Promise<GitStatus>;
  /** Unified diff against HEAD, for one path or everything. Empty outside a repository. */
  diff(cwd: string, path?: string): Promise<string>;
  /** Tracked and untracked-but-not-ignored files; null when `cwd` is not in a repository. */
  listFiles(cwd: string): Promise<string[] | null>;
}

export interface GitServiceDeps {
  runner: ProcessRunner;
  env: Record<string, string>;
  log: Logger;
}

const TIMEOUT_MS = 30_000;
const MAX_OUTPUT_BYTES = 10 * 1024 * 1024;
/** Reading untracked files is the one cost that grows with the mess in the folder. */
const MAX_UNTRACKED_DESCRIBED = 1000;
const MAX_UNTRACKED_DIFFED = 200;
const NOT_A_REPOSITORY: GitStatus = { isRepository: false, branch: null, files: [] };

/**
 * User configuration that changes the shape of the output would break whoever parses it:
 * `diff.noprefix` and `diff.mnemonicPrefix` rewrite the `a/` `b/` prefixes, and
 * `core.quotePath` turns non-ASCII paths into octal escapes.
 */
const CONFIG = [
  "-c",
  "diff.noprefix=false",
  "-c",
  "diff.mnemonicPrefix=false",
  "-c",
  "core.quotePath=false",
];

const DIFF_FLAGS = [
  "--no-color",
  "--no-ext-diff",
  "--no-textconv",
  "--src-prefix=a/",
  "--dst-prefix=b/",
];

/**
 * `--relative` makes paths relative to the cwd and limits the diff to it. Given explicitly
 * it also overrides a `diff.relative` from the user's configuration. `-M` pairs renames the
 * same way `git status` does.
 */
const TREE_DIFF_FLAGS = [...DIFF_FLAGS, "-M", "--relative"];

/** The second line of a patch for a file that does not exist in the base tree. */
const NEW_FILE_HEADER = /^diff --git [^\n]*\nnew file mode /;

export function gitEnvironment(base: Readonly<Record<string, string>>): Record<string, string> {
  const env: Record<string, string> = {
    ...base,
    // Stable, untranslated messages.
    LANGUAGE: "C",
    LC_ALL: "C",
    // Never take the index lock for a background refresh: the agent may be committing.
    GIT_OPTIONAL_LOCKS: "0",
    GIT_TERMINAL_PROMPT: "0",
  };
  // Inherited from a git hook or a parent `git` invocation, these would point every command
  // at that other repository instead of the cwd.
  delete env.GIT_DIR;
  delete env.GIT_WORK_TREE;
  delete env.GIT_INDEX_FILE;
  return env;
}

/** A cwd-relative path that stays inside the cwd; null for the cwd itself. */
function insideCwd(cwd: string, path: string): string | null {
  const target = relative(resolve(cwd), resolve(cwd, path));
  if (target === "") return null;
  if (target === ".." || target.startsWith(`..${sep}`) || isAbsolute(target)) {
    throw new EngineError("invalid_params", "The path is outside the thread's folder.");
  }
  return target;
}

export function createGitService(deps: GitServiceDeps): GitService {
  const env = gitEnvironment(deps.env);

  function git(cwd: string, args: readonly string[]): Promise<RunResult> {
    return deps.runner.run("git", ["-C", cwd, ...CONFIG, ...args], {
      env,
      timeoutMs: TIMEOUT_MS,
      maxOutputBytes: MAX_OUTPUT_BYTES,
    });
  }

  /** The cwd's path inside its repository (`""` at the root), or null outside a work tree. */
  async function locate(cwd: string): Promise<{ prefix: string } | null> {
    try {
      const result = await git(cwd, ["rev-parse", "--is-inside-work-tree", "--show-prefix"]);
      const [inside, prefix] = result.stdout.split("\n");
      if (result.exitCode !== 0 || inside !== "true") return null;
      return { prefix: prefix ?? "" };
    } catch (error) {
      // No git binary, or no such folder.
      deps.log.warn("git could not run", { error: errorMessage(error) });
      return null;
    }
  }

  /** What to diff against: HEAD, or the empty tree while there is no commit to compare to. */
  async function baseTree(cwd: string, hasCommits: boolean): Promise<string> {
    if (hasCommits) return "HEAD";
    const result = await git(cwd, ["hash-object", "-t", "tree", "/dev/null"]);
    return result.stdout.trim();
  }

  async function hasCommits(cwd: string): Promise<boolean> {
    const result = await git(cwd, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"]);
    return result.exitCode === 0;
  }

  /** A "new file" diff for a file git does not track. */
  async function untrackedDiff(cwd: string, path: string): Promise<string> {
    // `--no-index` reports "the files differ" with exit code 1; that is the success case.
    const result = await git(cwd, ["diff", "--no-index", ...DIFF_FLAGS, "--", "/dev/null", path]);
    return result.exitCode === 0 || result.exitCode === 1 ? result.stdout : "";
  }

  async function status(cwd: string): Promise<GitStatus> {
    const repository = await locate(cwd);
    if (!repository) return NOT_A_REPOSITORY;
    const { prefix } = repository;

    const porcelain = await git(cwd, [
      "status",
      "--porcelain=v2",
      "--branch",
      "-z",
      "--untracked-files=all",
      "--",
      ".",
    ]);
    if (porcelain.exitCode !== 0) {
      deps.log.warn("git status failed", { exitCode: porcelain.exitCode });
      return NOT_A_REPOSITORY;
    }
    const parsed = parsePorcelainV2(porcelain.stdout);
    const base = await baseTree(cwd, parsed.head !== null);
    const numstat = await git(cwd, [
      "diff",
      base,
      "--numstat",
      "-z",
      "--no-ext-diff",
      "--no-textconv",
      "-M",
      "--relative",
    ]);
    const stats = parseNumstat(numstat.stdout);

    // Status paths are relative to the repository root, everything else to the cwd.
    const local = (path: string) => (path.startsWith(prefix) ? path.slice(prefix.length) : null);
    const entries: StatusEntry[] = [];
    for (const entry of parsed.entries) {
      const path = local(entry.path);
      if (path === null) continue;
      const previousPath = entry.previousPath === null ? null : local(entry.previousPath);
      // A rename from outside the cwd is, seen from here, a new file.
      if (entry.status === "renamed" && previousPath === null) {
        entries.push({ path, previousPath: null, status: "added" });
      } else {
        entries.push({ path, previousPath, status: entry.status });
      }
    }

    const untracked = entries.filter((entry) => entry.status === "untracked");
    const described = await mapLimited(untracked.slice(0, MAX_UNTRACKED_DESCRIBED), 16, (entry) =>
      describeUntracked(join(cwd, entry.path)),
    );
    const untrackedStats = new Map<string, FileStat>();
    described.forEach((stat, index) => {
      const entry = untracked[index];
      if (entry) untrackedStats.set(entry.path, stat);
    });

    const files: ChangedFile[] = entries.map((entry) => {
      const stat =
        entry.status === "untracked" ? untrackedStats.get(entry.path) : stats.get(entry.path);
      return {
        path: entry.path,
        previousPath: entry.previousPath,
        status: entry.status,
        additions: stat?.additions ?? 0,
        deletions: stat?.deletions ?? 0,
        binary: stat?.binary ?? false,
      };
    });
    files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

    return {
      isRepository: true,
      // Detached: show where HEAD is, the way `git branch` does.
      branch: parsed.branch ?? parsed.head?.slice(0, 7) ?? null,
      files,
    };
  }

  /** The path `path` was renamed from, according to the same detection `status` uses. */
  async function renamedFrom(cwd: string, base: string, path: string): Promise<string | null> {
    const result = await git(cwd, [
      "diff",
      base,
      "--name-status",
      "-z",
      "-M",
      "--relative",
      "--diff-filter=R",
    ]);
    // Records are `R<score> NUL old NUL new NUL`.
    const fields = splitNul(result.stdout);
    for (let index = 0; index + 2 < fields.length; index += 3) {
      if (fields[index + 2] === path) return fields[index + 1] ?? null;
    }
    return null;
  }

  async function diffOne(cwd: string, base: string, path: string): Promise<string> {
    const tracked = await git(cwd, ["diff", base, ...TREE_DIFF_FLAGS, "--", path]);
    if (tracked.stdout === "") {
      // Unchanged, or not tracked at all: only the second case has something to show.
      const others = await git(cwd, [
        "ls-files",
        "--others",
        "--exclude-standard",
        "-z",
        "--",
        path,
      ]);
      return splitNul(others.stdout).includes(path) ? untrackedDiff(cwd, path) : "";
    }
    if (!NEW_FILE_HEADER.test(tracked.stdout)) return tracked.stdout;
    // Limited to one path, git cannot see where a new file came from. If it is the target
    // of a rename, asking again with both paths yields the small rename diff instead.
    const previous = await renamedFrom(cwd, base, path);
    if (previous === null) return tracked.stdout;
    const renamed = await git(cwd, ["diff", base, ...TREE_DIFF_FLAGS, "--", path, previous]);
    return renamed.stdout;
  }

  async function diffAll(cwd: string, base: string): Promise<string> {
    const tracked = await git(cwd, ["diff", base, ...TREE_DIFF_FLAGS]);
    const others = await git(cwd, ["ls-files", "--others", "--exclude-standard", "-z"]);
    const parts = [tracked.stdout];
    let size = tracked.stdout.length;
    for (const path of splitNul(others.stdout).slice(0, MAX_UNTRACKED_DIFFED)) {
      if (size >= MAX_OUTPUT_BYTES) break;
      const part = await untrackedDiff(cwd, path);
      parts.push(part);
      size += part.length;
    }
    return parts.join("");
  }

  return {
    status,
    async diff(cwd, path) {
      const target = path === undefined ? null : insideCwd(cwd, path);
      if (!(await locate(cwd))) return "";
      const base = await baseTree(cwd, await hasCommits(cwd));
      return target === null ? diffAll(cwd, base) : diffOne(cwd, base, target);
    },
    async listFiles(cwd) {
      if (!(await locate(cwd))) return null;
      const result = await git(cwd, [
        "ls-files",
        "--cached",
        "--others",
        "--exclude-standard",
        "-z",
      ]);
      if (result.exitCode !== 0) return null;
      // An unmerged path is listed once per stage.
      return [...new Set(splitNul(result.stdout))];
    },
  };
}
