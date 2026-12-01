import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { createFakeTime } from "../testing/fake-time.ts";
import { createFileSearch, FILE_LIST_TTL_MS, walkFiles } from "./file-search.ts";

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function tree(files: string[]): string {
  const root = mkdtempSync(join(tmpdir(), "omega-files-"));
  folders.push(root);
  for (const file of files) {
    mkdirSync(join(root, file, ".."), { recursive: true });
    writeFileSync(join(root, file), "");
  }
  return root;
}

describe("walkFiles", () => {
  test("lists files recursively, skipping dot-directories and node_modules", async () => {
    const root = tree([
      "a.ts",
      ".env",
      "src/b.ts",
      "src/deep/c.ts",
      ".git/config",
      "node_modules/pkg/index.js",
      "src/node_modules/x.js",
    ]);
    expect((await walkFiles(root)).sort()).toEqual([".env", "a.ts", "src/b.ts", "src/deep/c.ts"]);
  });

  test("stops at the entry cap, keeping the shallowest files", async () => {
    const root = tree(["a.ts", "b.ts", "dir/c.ts", "dir/d.ts"]);
    // Entries seen: a.ts, b.ts, dir (cap reached before descending).
    expect(await walkFiles(root, 3)).toEqual(["a.ts", "b.ts"]);
  });

  test("a folder that does not exist has no files", async () => {
    expect(await walkFiles("/nonexistent/omega")).toEqual([]);
  });
});

describe("file search", () => {
  function setup(listed: string[] | null, walked: string[] = []) {
    const time = createFakeTime();
    const calls = { list: 0, walk: 0 };
    const search = createFileSearch({
      clock: time,
      listRepositoryFiles: async () => {
        calls.list += 1;
        return listed;
      },
      walk: async () => {
        calls.walk += 1;
        return walked;
      },
    });
    return { time, calls, search };
  }

  test("ranks the repository's files", async () => {
    const { search, calls } = setup(["src/engine.ts", "docs/engine.md", "README.md"]);
    expect(await search.search("/repo", "eng", 1)).toEqual(["src/engine.ts"]);
    expect(calls.walk).toBe(0);
  });

  test("walks the folder when it is not a repository", async () => {
    const { search, calls } = setup(null, ["notes.txt"]);
    expect(await search.search("/plain", "notes", 5)).toEqual(["notes.txt"]);
    expect(calls.walk).toBe(1);
  });

  test("lists once for the keystrokes of one search, and again after a few seconds", async () => {
    const { search, calls, time } = setup(["a.ts"]);
    await Promise.all([search.search("/repo", "a", 5), search.search("/repo", "a.", 5)]);
    await search.search("/repo", "a.t", 5);
    expect(calls.list).toBe(1);
    time.advance(FILE_LIST_TTL_MS);
    await search.search("/repo", "a.ts", 5);
    expect(calls.list).toBe(2);
  });

  test("each folder has its own listing", async () => {
    const { search, calls } = setup(["a.ts"]);
    await search.search("/one", "a", 5);
    await search.search("/two", "a", 5);
    expect(calls.list).toBe(2);
  });
});
