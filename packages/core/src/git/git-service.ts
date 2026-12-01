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
  /** Rejects with an `internal` error when git does not answer in time. */
  status(cwd: string): Promise<GitStatus>;
  /**
   * Unified diff against HEAD, for one path or everything. Empty outside a repository. A
   * diff too large to return whole ends with `DIFF_TRUNCATED_LINE`.
   */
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
const TIMED_OUT_MESSAGE = "Git took too long to answer. Try again in a moment.";

/**
 * Ends a diff that could not be returned whole. It has the form of the `\ No newline at end
 * of file` annotation, so anything that reads unified diffs passes over it, and it reads as
 * a sentence when shown as it is.
 */
export const DIFF_TRUNCATED_LINE = "\\ Diff truncated: it is too large to show in full.";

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
  // A repository's own configuration can name a program here, which `git status` would run.
  "-c",
  "core.fsmonitor=false",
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
    // In a partial clone a diff would otherwise download the blobs it is missing: network
    // traffic caused by the app, which the app must never cause.
    GIT_NO_LAZY_FETCH: "1",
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

/**
 * The complete files of a diff: when the output was cut off at the size limit, the file it
 * was cut in is dropped (or, when that is the only one, its unfinished last line) and a line
 * says that there was more.
 */
function wholeFiles(result: RunResult): string {
  if (!result.truncated) return result.stdout;
  const text = result.stdout;
  const lastFile = text.lastIndexOf("\ndiff --git ");
  const end = lastFile > 0 ? lastFile + 1 : text.lastIndexOf("\n") + 1;
  return `${text.slice(0, end)}${DIFF_TRUNCATED_LINE}\n`;
}

/** NUL-separated output without the record it was cut off in, if it was cut off. */
function wholeRecords(result: RunResult): string {
  if (!result.truncated) return result.stdout;
  return result.stdout.slice(0, result.stdout.lastIndexOf("\0") + 1);
}

export function createGitService(deps: GitServiceDeps): GitService {
  const env = gitEnvironment(deps.env);
  /** For commands given a path by the caller: `*`, `:(glob)` and the like are just characters. */
  const literalPathsEnv = { ...env, GIT_LITERAL_PATHSPECS: "1" };

  /**
   * Runs git. A command that hit the time limit was killed with only part of its work done:
   * that is an error to report, never an answer to build on.
   */
  async function git(
    cwd: string,
    args: readonly string[],
    options: { literalPaths?: boolean } = {},
  ): Promise<RunResult> {
    const result = await deps.runner.run("git", ["-C", cwd, ...CONFIG, ...args], {
      env: options.literalPaths ? literalPathsEnv : env,
      timeoutMs: TIMEOUT_MS,
      maxOutputBytes: MAX_OUTPUT_BYTES,
    });
    if (result.timedOut) {
      deps.log.warn("git timed out", { command: args[0] });
      throw new EngineError("internal", TIMED_OUT_MESSAGE);
    }
    return result;
  }

  /** The cwd's path inside its repository (`""` at the root), or null outside a work tree. */
  async function locate(cwd: string): Promise<{ prefix: string } | null> {
    try {
      const result = await git(cwd, ["rev-parse", "--is-inside-work-tree", "--show-prefix"]);
      const [inside, prefix] = result.stdout.split("\n");
      if (result.exitCode !== 0 || inside !== "true") return null;
      return { prefix: prefix ?? "" };
    } catch (error) {
      if (error instanceof EngineError) throw error;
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
    const result = await git(cwd, ["diff", "--no-index", ...DIFF_FLAGS, "--", "/dev/null", path], {
      literalPaths: true,
    });
    if (result.truncated) return wholeFiles(result);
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
    // Cut off at the size limit, the records that did arrive are still a status.
    if (porcelain.exitCode !== 0 && !porcelain.truncated) {
      deps.log.warn("git status failed", { exitCode: porcelain.exitCode });
      return NOT_A_REPOSITORY;
    }
    const parsed = parsePorcelainV2(wholeRecords(porcelain));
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
    const stats = parseNumstat(wholeRecords(numstat));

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
    const fields = splitNul(wholeRecords(result));
    for (let index = 0; index + 2 < fields.length; index += 3) {
      if (fields[index + 2] === path) return fields[index + 1] ?? null;
    }
    return null;
  }

  async function diffOne(cwd: string, base: string, path: string): Promise<string> {
    const literal = { literalPaths: true };
    const tracked = await git(cwd, ["diff", base, ...TREE_DIFF_FLAGS, "--", path], literal);
    if (tracked.stdout === "") {
      // Unchanged, or not tracked at all: only the second case has something to show.
      const others = await git(
        cwd,
        ["ls-files", "--others", "--exclude-standard", "-z", "--", path],
        literal,
      );
      return splitNul(wholeRecords(others)).includes(path) ? untrackedDiff(cwd, path) : "";
    }
    if (tracked.truncated || !NEW_FILE_HEADER.test(tracked.stdout)) return wholeFiles(tracked);
    // Limited to one path, git cannot see where a new file came from. If it is the target
    // of a rename, asking again with both paths yields the small rename diff instead.
    const previous = await renamedFrom(cwd, base, path);
    if (previous === null) return tracked.stdout;
    const renamed = await git(
      cwd,
      ["diff", base, ...TREE_DIFF_FLAGS, "--", path, previous],
      literal,
    );
    return wholeFiles(renamed);
  }

  async function diffAll(cwd: string, base: string): Promise<string> {
    const tracked = await git(cwd, ["diff", base, ...TREE_DIFF_FLAGS]);
    // No room left for the untracked files either.
    if (tracked.truncated) return wholeFiles(tracked);
    const listed = await git(cwd, ["ls-files", "--others", "--exclude-standard", "-z"]);
    const others = splitNul(wholeRecords(listed));
    const parts = [tracked.stdout];
    let size = tracked.stdout.length;
    let shown = 0;
    for (const path of others.slice(0, MAX_UNTRACKED_DIFFED)) {
      if (size >= MAX_OUTPUT_BYTES) break;
      const part = await untrackedDiff(cwd, path);
      parts.push(part);
      size += part.length;
      shown += 1;
    }
    // Untracked files that were left out are missing from the diff just the same.
    if (shown < others.length || listed.truncated) parts.push(`${DIFF_TRUNCATED_LINE}\n`);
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
      try {
        if (!(await locate(cwd))) return null;
        const result = await git(cwd, [
          "ls-files",
          "--cached",
          "--others",
          "--exclude-standard",
          "-z",
        ]);
        if (result.exitCode !== 0 && !result.truncated) return null;
        // An unmerged path is listed once per stage.
        return [...new Set(splitNul(wholeRecords(result)))];
      } catch (error) {
        // Too slow to list: the caller has another way to find files, so this is not fatal.
        if (error instanceof EngineError) return null;
        throw error;
      }
    },
  };
}
