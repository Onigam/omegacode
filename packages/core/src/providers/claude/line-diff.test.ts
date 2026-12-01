import { describe, expect, it } from "vitest";
import { diffFromHunks, diffLines, splitLines, unifiedDiff } from "./line-diff.ts";

describe("splitLines", () => {
  it("does not count a trailing newline as a line", () => {
    expect(splitLines("a\nb\n")).toEqual(["a", "b"]);
    expect(splitLines("a\n\nb")).toEqual(["a", "", "b"]);
    expect(splitLines("")).toEqual([]);
  });
});

describe("diffLines", () => {
  it("keeps common lines and marks the rest", () => {
    const ops = diffLines(["a", "b", "c"], ["a", "x", "c"]);
    expect(ops.map((op) => op.kind + op.line)).toEqual([" a", "-b", "+x", " c"]);
  });

  it("finds an insertion in the middle without touching its neighbours", () => {
    const ops = diffLines(["one", "two", "four"], ["one", "two", "three", "four"]);
    expect(ops.map((op) => op.kind + op.line)).toEqual([" one", " two", "+three", " four"]);
  });

  it("falls back to replacing the changed region when the inputs are huge", () => {
    const before = Array.from({ length: 2100 }, (_, i) => `old ${i}`);
    const after = Array.from({ length: 2100 }, (_, i) => `new ${i}`);
    const ops = diffLines(["same", ...before], ["same", ...after]);
    expect(ops[0]).toEqual({ kind: " ", line: "same" });
    expect(ops.filter((op) => op.kind === "-")).toHaveLength(2100);
    expect(ops.filter((op) => op.kind === "+")).toHaveLength(2100);
  });
});

describe("unifiedDiff", () => {
  it("returns an empty diff for identical text", () => {
    expect(unifiedDiff("a\nb\n", "a\nb\n")).toEqual({ diff: "", additions: 0, deletions: 0 });
  });

  it("renders one hunk with counts", () => {
    expect(unifiedDiff("a\nb\nc\n", "a\nB\nc\n")).toEqual({
      diff: "@@ -1,3 +1,3 @@\n a\n-b\n+B\n c",
      additions: 1,
      deletions: 1,
    });
  });

  it("addresses a new file as starting from nothing", () => {
    expect(unifiedDiff("", "one\ntwo\n")).toEqual({
      diff: "@@ -0,0 +1,2 @@\n+one\n+two",
      additions: 2,
      deletions: 0,
    });
  });

  it("limits context and splits distant changes into separate hunks", () => {
    const before = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`);
    const after = [...before];
    after[1] = "changed 2";
    after[24] = "changed 25";
    const result = unifiedDiff(before.join("\n"), after.join("\n"));
    expect(result.additions).toBe(2);
    expect(result.deletions).toBe(2);
    const headers = result.diff.split("\n").filter((line) => line.startsWith("@@"));
    expect(headers).toEqual(["@@ -1,5 +1,5 @@", "@@ -22,7 +22,7 @@"]);
  });

  it("keeps line numbers right after an earlier hunk changed the line count", () => {
    const before = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`);
    const after = ["added", ...before.slice(0, 15), ...before.slice(16)];
    const headers = unifiedDiff(before.join("\n"), after.join("\n"))
      .diff.split("\n")
      .filter((line) => line.startsWith("@@"));
    expect(headers).toEqual(["@@ -1,3 +1,4 @@", "@@ -13,7 +14,6 @@"]);
  });
});

describe("diffFromHunks", () => {
  it("formats the CLI's structured patch and counts its lines", () => {
    const result = diffFromHunks([
      {
        oldStart: 3,
        oldLines: 2,
        newStart: 3,
        newLines: 3,
        lines: [" keep", "-old", "+new", "+more"],
      },
    ]);
    expect(result).toEqual({
      diff: "@@ -3,2 +3,3 @@\n keep\n-old\n+new\n+more",
      additions: 2,
      deletions: 1,
    });
  });
});
