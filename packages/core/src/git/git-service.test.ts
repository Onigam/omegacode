import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ChangedFile } from "@omegacode/contracts";
import { afterEach, describe, expect, test } from "vitest";
import { EngineError } from "../errors.ts";
import { silentLogger } from "../logger.ts";
import {
  createNodeProcessRunner,
  type ProcessRunner,
  type RunResult,
} from "../process/process-runner.ts";
import { createGitService, DIFF_TRUNCATED_LINE, gitEnvironment } from "./git-service.ts";

/** The user's own git configuration must not leak into the tests. */
const env = {
  PATH: process.env.PATH ?? "/usr/bin:/bin",
  HOME: "/nonexistent",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
};
const service = createGitService({ runner: createNodeProcessRunner(), env, log: silentLogger });

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function folder(): string {
  const path = realpathSync(mkdtempSync(join(tmpdir(), "omega-git-")));
  folders.push(path);
  return path;
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync(
    "git",
    ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", ...args],
    { cwd, env, encoding: "utf8" },
  );
}

function write(cwd: string, path: string, content: string | Buffer): void {
  mkdirSync(join(cwd, path, ".."), { recursive: true });
  writeFileSync(join(cwd, path), content);
}

/** A repository on branch `main` with one commit. */
function repository(files: Record<string, string> = { "a.txt": "one\ntwo\nthree\n" }): string {
  const cwd = folder();
  git(cwd, "init", "--quiet", "--initial-branch=main");
  for (const [path, content] of Object.entries(files)) write(cwd, path, content);
  git(cwd, "add", "--all");
  git(cwd, "commit", "--quiet", "--message", "initial");
  return cwd;
}

function file(overrides: Partial<ChangedFile> & { path: string }): ChangedFile {
  return {
    previousPath: null,
    status: "modified",
    additions: 0,
    deletions: 0,
    binary: false,
    ...overrides,
  };
}

describe("git status", () => {
  test("a folder that is not a repository", async () => {
    expect(await service.status(folder())).toEqual({
      isRepository: false,
      branch: null,
      files: [],
    });
    expect(await service.status("/nonexistent/omega")).toMatchObject({ isRepository: false });
  });

  test("a clean repository", async () => {
    expect(await service.status(repository())).toEqual({
      isRepository: true,
      branch: "main",
      files: [],
    });
  });

  test("a modified file, staged or not, with its line counts", async () => {
    const cwd = repository({ "a.txt": "one\ntwo\nthree\n", "b.txt": "x\n" });
    write(cwd, "a.txt", "one\nTWO\nthree\nfour\n");
    write(cwd, "b.txt", "y\n");
    git(cwd, "add", "b.txt");
    expect((await service.status(cwd)).files).toEqual([
      file({ path: "a.txt", additions: 2, deletions: 1 }),
      file({ path: "b.txt", additions: 1, deletions: 1 }),
    ]);
  });

  test("an added file", async () => {
    const cwd = repository();
    write(cwd, "new.txt", "1\n2\n");
    git(cwd, "add", "new.txt");
    expect((await service.status(cwd)).files).toEqual([
      file({ path: "new.txt", status: "added", additions: 2 }),
    ]);
  });

  test("a deleted file, from disk only or also from the index", async () => {
    const cwd = repository({ "a.txt": "1\n2\n3\n", "b.txt": "1\n" });
    rmSync(join(cwd, "a.txt"));
    git(cwd, "rm", "--quiet", "b.txt");
    expect((await service.status(cwd)).files).toEqual([
      file({ path: "a.txt", status: "deleted", deletions: 3 }),
      file({ path: "b.txt", status: "deleted", deletions: 1 }),
    ]);
  });

  test("a renamed file keeps its previous path and counts only what changed", async () => {
    const cwd = repository({ "old.txt": "1\n2\n3\n4\n5\n6\n7\n8\n" });
    git(cwd, "mv", "old.txt", "new.txt");
    write(cwd, "new.txt", "1\n2\n3\n4\n5\n6\n7\neight\n");
    expect((await service.status(cwd)).files).toEqual([
      file({
        path: "new.txt",
        previousPath: "old.txt",
        status: "renamed",
        additions: 1,
        deletions: 1,
      }),
    ]);
  });

  test("untracked files, including in new folders, with their line counts", async () => {
    const cwd = repository();
    write(cwd, "notes.md", "a\nb\nc");
    write(cwd, "deep/er/file.txt", "x\n");
    write(cwd, "empty.txt", "");
    expect((await service.status(cwd)).files).toEqual([
      file({ path: "deep/er/file.txt", status: "untracked", additions: 1 }),
      file({ path: "empty.txt", status: "untracked" }),
      file({ path: "notes.md", status: "untracked", additions: 3 }),
    ]);
  });

  test("ignored files are not reported", async () => {
    const cwd = repository({ ".gitignore": "*.log\n" });
    write(cwd, "debug.log", "noise\n");
    expect((await service.status(cwd)).files).toEqual([]);
  });

  test("binary files are marked, tracked and untracked alike", async () => {
    const cwd = repository();
    const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01, 0x02, 0x00]);
    write(cwd, "tracked.png", bytes);
    git(cwd, "add", "tracked.png");
    write(cwd, "loose.bin", bytes);
    expect((await service.status(cwd)).files).toEqual([
      file({ path: "loose.bin", status: "untracked", binary: true }),
      file({ path: "tracked.png", status: "added", binary: true }),
    ]);
  });

  test("a repository with no commits yet", async () => {
    const cwd = folder();
    git(cwd, "init", "--quiet", "--initial-branch=trunk");
    write(cwd, "staged.txt", "1\n2\n");
    git(cwd, "add", "staged.txt");
    write(cwd, "loose.txt", "1\n");
    expect(await service.status(cwd)).toEqual({
      isRepository: true,
      branch: "trunk",
      files: [
        file({ path: "loose.txt", status: "untracked", additions: 1 }),
        file({ path: "staged.txt", status: "added", additions: 2 }),
      ],
    });
  });

  test("a detached HEAD shows the short commit id", async () => {
    const cwd = repository();
    const head = git(cwd, "rev-parse", "HEAD").trim();
    git(cwd, "checkout", "--quiet", "--detach");
    expect((await service.status(cwd)).branch).toBe(head.slice(0, 7));
  });

  test("paths with spaces and unicode come through unquoted", async () => {
    const cwd = repository({ "dossier été/mon fichier ☃.txt": "a\n" });
    write(cwd, "dossier été/mon fichier ☃.txt", "a\nb\n");
    write(cwd, "новый файл.md", "x\n");
    expect((await service.status(cwd)).files).toEqual([
      file({ path: "dossier été/mon fichier ☃.txt", additions: 1 }),
      file({ path: "новый файл.md", status: "untracked", additions: 1 }),
    ]);
  });

  test("from a subfolder, only its changes, with paths relative to it", async () => {
    const cwd = repository({ "root.txt": "r\n", "pkg/inner.txt": "i\n" });
    write(cwd, "root.txt", "changed\n");
    write(cwd, "pkg/inner.txt", "i\nj\n");
    write(cwd, "pkg/new.txt", "n\n");
    expect(await service.status(join(cwd, "pkg"))).toEqual({
      isRepository: true,
      branch: "main",
      files: [
        file({ path: "inner.txt", additions: 1 }),
        file({ path: "new.txt", status: "untracked", additions: 1 }),
      ],
    });
  });
});

describe("git diff", () => {
  test("empty for a clean repository and outside a repository", async () => {
    expect(await service.diff(repository())).toBe("");
    expect(await service.diff(folder())).toBe("");
  });

  test("a unified diff with a/ b/ prefixes, whatever the user's configuration says", async () => {
    const cwd = repository();
    git(cwd, "config", "diff.noprefix", "true");
    git(cwd, "config", "diff.mnemonicPrefix", "true");
    git(cwd, "config", "color.ui", "always");
    write(cwd, "a.txt", "one\n2\nthree\n");
    const diff = await service.diff(cwd, "a.txt");
    expect(diff).toContain("diff --git a/a.txt b/a.txt");
    expect(diff).toContain("--- a/a.txt\n+++ b/a.txt");
    expect(diff).toContain("-two\n+2");
    expect(diff).not.toContain("\u001b[");
  });

  test("an untracked file is shown as a new file", async () => {
    const cwd = repository();
    write(cwd, "fresh file.txt", "hello\nworld\n");
    const diff = await service.diff(cwd, "fresh file.txt");
    expect(diff).toContain("diff --git a/fresh file.txt b/fresh file.txt");
    expect(diff).toContain("new file mode");
    expect(diff).toContain("--- /dev/null");
    expect(diff).toContain("+hello\n+world");
  });

  test("the whole diff covers tracked changes and untracked files", async () => {
    const cwd = repository({ "a.txt": "1\n", "gone.txt": "bye\n" });
    write(cwd, "a.txt", "2\n");
    rmSync(join(cwd, "gone.txt"));
    write(cwd, "été.txt", "new\n");
    const diff = await service.diff(cwd);
    expect(diff).toContain("diff --git a/a.txt b/a.txt");
    expect(diff).toContain("deleted file mode");
    expect(diff).toContain("diff --git a/été.txt b/été.txt");
    expect(diff).toContain("+new");
  });

  test("a renamed file is shown as a rename, not as a delete and an add", async () => {
    const cwd = repository({ "old.txt": "1\n2\n3\n4\n5\n6\n7\n8\n" });
    git(cwd, "mv", "old.txt", "new.txt");
    write(cwd, "new.txt", "1\n2\n3\n4\n5\n6\n7\neight\n");
    const diff = await service.diff(cwd, "new.txt");
    expect(diff).toContain("rename from old.txt");
    expect(diff).toContain("rename to new.txt");
    expect(diff).toContain("-8\n+eight");
  });

  test("a binary file is reported, not dumped", async () => {
    const cwd = repository();
    write(cwd, "blob.bin", Buffer.from([0, 1, 2, 3, 0, 255]));
    expect(await service.diff(cwd, "blob.bin")).toMatch(/Binary files .* differ/);
  });

  test("works before the first commit", async () => {
    const cwd = folder();
    git(cwd, "init", "--quiet");
    write(cwd, "staged.txt", "s\n");
    git(cwd, "add", "staged.txt");
    write(cwd, "loose.txt", "l\n");
    const diff = await service.diff(cwd);
    expect(diff).toContain("+++ b/staged.txt");
    expect(diff).toContain("+++ b/loose.txt");
  });

  test("from a subfolder, paths are relative to it", async () => {
    const cwd = repository({ "root.txt": "r\n", "pkg/inner.txt": "i\n" });
    write(cwd, "root.txt", "changed\n");
    write(cwd, "pkg/inner.txt", "j\n");
    const diff = await service.diff(join(cwd, "pkg"));
    expect(diff).toContain("diff --git a/inner.txt b/inner.txt");
    expect(diff).not.toContain("root.txt");
    expect(await service.diff(join(cwd, "pkg"), "inner.txt")).toContain("+j");
  });

  test("rejects a path outside the folder", async () => {
    const cwd = repository();
    await expect(service.diff(cwd, "../elsewhere.txt")).rejects.toBeInstanceOf(EngineError);
    await expect(service.diff(cwd, "/etc/passwd")).rejects.toMatchObject({
      code: "invalid_params",
    });
    await expect(service.diff(cwd, "sub/../../x")).rejects.toMatchObject({
      code: "invalid_params",
    });
  });
});

describe("git listFiles", () => {
  test("tracked and untracked files, without ignored ones; null outside a repository", async () => {
    const cwd = repository({ ".gitignore": "dist/\n", "src/a.ts": "" });
    write(cwd, "src/b.ts", "");
    write(cwd, "dist/out.js", "");
    expect((await service.listFiles(cwd))?.sort()).toEqual([".gitignore", "src/a.ts", "src/b.ts"]);
    expect(await service.listFiles(folder())).toBeNull();
  });
});

describe("gitEnvironment", () => {
  test("pins the locale, turns off optional locks and drops inherited repository pointers", () => {
    const result = gitEnvironment({
      PATH: "/usr/bin",
      LANGUAGE: "fr",
      GIT_DIR: "/elsewhere/.git",
      GIT_WORK_TREE: "/elsewhere",
      GIT_INDEX_FILE: "/elsewhere/.git/index",
    });
    expect(result).toEqual({
      PATH: "/usr/bin",
      LANGUAGE: "C",
      LC_ALL: "C",
      GIT_OPTIONAL_LOCKS: "0",
      GIT_TERMINAL_PROMPT: "0",
      GIT_NO_LAZY_FETCH: "1",
    });
  });
});

/** A `git` that answers from a script, for what a real repository cannot be made to do on cue. */
function scripted(answer: (args: readonly string[]) => Partial<RunResult>) {
  const calls: { args: string[]; env: Record<string, string> }[] = [];
  const runner: ProcessRunner = {
    async run(_command, args, options) {
      calls.push({ args: [...args], env: options.env });
      return {
        exitCode: 0,
        stdout: "",
        stderr: "",
        timedOut: false,
        truncated: false,
        ...answer(args),
      };
    },
    async launch() {},
  };
  return { calls, service: createGitService({ runner, env, log: silentLogger }) };
}

const inside = (args: readonly string[]) =>
  args.includes("rev-parse") && args.includes("--is-inside-work-tree");

describe("git that is slow, or says too much", () => {
  test("a status that times out is an error the UI can show, not 'not a repository'", async () => {
    const locating = scripted(() => ({ exitCode: null, timedOut: true }));
    await expect(locating.service.status("/repo")).rejects.toMatchObject({
      name: "EngineError",
      code: "internal",
      message: "Git took too long to answer. Try again in a moment.",
    });

    const listing = scripted((args) =>
      inside(args) ? { stdout: "true\n\n" } : { exitCode: null, timedOut: args.includes("status") },
    );
    await expect(listing.service.status("/repo")).rejects.toMatchObject({ code: "internal" });
    await expect(locating.service.diff("/repo")).rejects.toMatchObject({ code: "internal" });
  });

  test("a diff cut off by the size limit ends at a file boundary, with a line saying so", async () => {
    const first = "diff --git a/a.txt b/a.txt\n--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n-1\n+2\n";
    const { service: cut } = scripted((args) => {
      if (inside(args)) return { stdout: "true\n\n" };
      if (args.includes("diff") && !args.includes("--no-index")) {
        return {
          exitCode: null,
          truncated: true,
          stdout: `${first}diff --git a/b.txt b/b.txt\n--- a/b.txt\n+++ b/b.txt\n@@ -1,9 +1,9 @@\n-old li`,
        };
      }
      return {};
    });
    expect(await cut.diff("/repo")).toBe(`${first}${DIFF_TRUNCATED_LINE}\n`);

    // One enormous file: there is no earlier boundary, so the cut falls on a whole line.
    const { service: single } = scripted((args) => {
      if (inside(args)) return { stdout: "true\n\n" };
      if (args.includes("diff")) {
        return { exitCode: null, truncated: true, stdout: `${first}+3\n+half a li` };
      }
      return {};
    });
    expect(await single.diff("/repo", "a.txt")).toBe(`${first}+3\n${DIFF_TRUNCATED_LINE}\n`);
  });

  test("never fetches, prompts or runs a repository's fsmonitor hook; a given path is literal", async () => {
    const { calls, service: recorded } = scripted((args) =>
      inside(args) ? { stdout: "true\n\n" } : {},
    );
    await recorded.status("/repo");
    await recorded.diff("/repo", "src/*.ts");
    expect(calls.length).toBeGreaterThan(4);
    for (const call of calls) {
      expect(call.env).toMatchObject({ GIT_NO_LAZY_FETCH: "1", GIT_TERMINAL_PROMPT: "0" });
      expect(call.args.join(" ")).toContain("-c core.fsmonitor=false");
    }
    const withPath = calls.filter((call) => call.args.includes("src/*.ts"));
    expect(withPath.length).toBeGreaterThan(0);
    for (const call of withPath) expect(call.env.GIT_LITERAL_PATHSPECS).toBe("1");
    const statusCall = calls.find((call) => call.args.includes("status"));
    expect(statusCall?.env).not.toHaveProperty("GIT_LITERAL_PATHSPECS");
  });

  test("a path with pathspec magic in it names one file, not a pattern", async () => {
    const cwd = repository({ "a.txt": "1\n", "b.txt": "1\n" });
    write(cwd, "a.txt", "2\n");
    write(cwd, "b.txt", "2\n");
    expect(await service.diff(cwd, "*.txt")).toBe("");
    expect(await service.diff(cwd, ":(glob)*.txt")).toBe("");
    expect(await service.diff(cwd, "a.txt")).toContain("+++ b/a.txt");
  });
});
