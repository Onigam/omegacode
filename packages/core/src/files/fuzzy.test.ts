import { describe, expect, test } from "vitest";
import { rankFiles, scorePath } from "./fuzzy.ts";

const files = [
  "README.md",
  "package.json",
  "src/engine.ts",
  "src/engine.test.ts",
  "src/threads/thread-runtime.ts",
  "src/threads/timeline.ts",
  "src/terminal/terminal-service.ts",
  "docs/engine/overview.md",
  "apps/desktop/src/main/index.ts",
];

describe("scorePath", () => {
  test("null when the query is not a subsequence of the path", () => {
    expect(scorePath("src/engine.ts", "xyz")).toBeNull();
    expect(scorePath("src/engine.ts", "enginee")).toBeNull();
  });

  test("matching ignores case", () => {
    expect(scorePath("README.md", "readme")).not.toBeNull();
    expect(scorePath("src/engine.ts", "ENGINE")).not.toBeNull();
  });
});

describe("rankFiles", () => {
  test("a file name match beats a folder name match", () => {
    const ranked = rankFiles(files, "engine", 10);
    expect(ranked.slice(0, 2)).toEqual(["src/engine.ts", "src/engine.test.ts"]);
    expect(ranked).toContain("docs/engine/overview.md");
    expect(ranked.indexOf("docs/engine/overview.md")).toBeGreaterThan(1);
  });

  test("an unbroken match beats the same letters scattered", () => {
    const ranked = rankFiles(["src/t-i-m-e.ts", "src/timeline.ts"], "time", 10);
    expect(ranked[0]).toBe("src/timeline.ts");
  });

  test("a match at the start of the name beats one in the middle", () => {
    const ranked = rankFiles(["src/my-thread.ts", "src/thread.ts"], "thread", 10);
    expect(ranked[0]).toBe("src/thread.ts");
  });

  test("scattered letters still find the file", () => {
    expect(rankFiles(files, "thrrt", 10)[0]).toBe("src/threads/thread-runtime.ts");
    expect(rankFiles(files, "tsvc", 10)).toEqual(["src/terminal/terminal-service.ts"]);
  });

  test("a query with a slash matches against the whole path", () => {
    expect(rankFiles(files, "threads/time", 10)[0]).toBe("src/threads/timeline.ts");
    expect(rankFiles(files, "docs/over", 10)).toEqual(["docs/engine/overview.md"]);
    expect(rankFiles(files, "main/index", 10)).toEqual(["apps/desktop/src/main/index.ts"]);
  });

  test("files that do not match are left out, and the limit is respected", () => {
    expect(rankFiles(files, "zzz", 10)).toEqual([]);
    expect(rankFiles(files, "s", 3)).toHaveLength(3);
  });

  test("an empty query lists the shallowest files first", () => {
    expect(rankFiles(files, "  ", 3)).toEqual(["package.json", "README.md", "src/engine.test.ts"]);
  });

  test("among equal matches the shorter path comes first", () => {
    expect(rankFiles(["a/b/c/index.ts", "a/index.ts"], "index", 10)[0]).toBe("a/index.ts");
  });
});
