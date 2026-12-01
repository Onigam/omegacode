import { describe, expect, it } from "vitest";
import { changedRange, changedRanges, parseUnifiedDiff, toSplitRows } from "./diff";

const MODIFIED = `diff --git a/src/auth.ts b/src/auth.ts
index 3f1c2aa..9b04e17 100644
--- a/src/auth.ts
+++ b/src/auth.ts
@@ -1,4 +1,5 @@
 import { verify } from "./tokens";
+import { clock } from "./clock";
 
 const WINDOW = 60;
 
@@ -20,5 +21,5 @@ export function isExpired(session) {
 export function refresh(session) {
-  return session.expiresAt - Date.now();
+  return session.expiresAt - clock.now();
 }
 
 // end
`;

describe("parseUnifiedDiff", () => {
  it("parses a modified file with several hunks and numbers every line", () => {
    const [file, ...rest] = parseUnifiedDiff(MODIFIED);
    expect(rest).toHaveLength(0);
    expect(file).toMatchObject({
      path: "src/auth.ts",
      previousPath: null,
      status: "modified",
      binary: false,
      additions: 2,
      deletions: 1,
    });
    expect(file?.hunks).toHaveLength(2);
    expect(file?.hunks[0]?.header).toBe("@@ -1,4 +1,5 @@");
    expect(file?.hunks[0]?.lines[1]).toEqual({
      kind: "add",
      text: 'import { clock } from "./clock";',
      oldNumber: null,
      newNumber: 2,
      noNewline: false,
    });
    const second = file?.hunks[1];
    expect(second?.header).toBe("@@ -20,5 +21,5 @@ export function isExpired(session) {");
    expect(second?.lines.map((line) => [line.kind, line.oldNumber, line.newNumber])).toEqual([
      ["context", 20, 21],
      ["remove", 21, null],
      ["add", null, 22],
      ["context", 22, 23],
      ["context", 23, 24],
      ["context", 24, 25],
    ]);
    // Two hunk headers plus 5 and 6 lines.
    expect(file?.lineCount).toBe(13);
  });

  it("recognises a new file", () => {
    const [file] = parseUnifiedDiff(
      [
        "diff --git a/test/clock.ts b/test/clock.ts",
        "new file mode 100644",
        "index 0000000..a8b2f43",
        "--- /dev/null",
        "+++ b/test/clock.ts",
        "@@ -0,0 +1,2 @@",
        "+export const a = 1;",
        "+export const b = 2;",
      ].join("\n"),
    );
    expect(file).toMatchObject({
      path: "test/clock.ts",
      status: "added",
      additions: 2,
      deletions: 0,
    });
    expect(file?.hunks[0]?.lines[1]?.newNumber).toBe(2);
  });

  it("recognises a deleted file and keeps its old path", () => {
    const [file] = parseUnifiedDiff(
      [
        "diff --git a/scripts/seed.sh b/scripts/seed.sh",
        "deleted file mode 100755",
        "index 51c7d0e..0000000",
        "--- a/scripts/seed.sh",
        "+++ /dev/null",
        "@@ -1,2 +0,0 @@",
        "-#!/bin/sh",
        "-echo seed",
      ].join("\n"),
    );
    expect(file).toMatchObject({
      path: "scripts/seed.sh",
      status: "deleted",
      additions: 0,
      deletions: 2,
    });
  });

  it("recognises a rename, with and without content changes", () => {
    const files = parseUnifiedDiff(
      [
        "diff --git a/src/time.ts b/src/clock.ts",
        "similarity index 92%",
        "rename from src/time.ts",
        "rename to src/clock.ts",
        "index 51c7d0e..a8b2f43 100644",
        "--- a/src/time.ts",
        "+++ b/src/clock.ts",
        "@@ -1,1 +1,1 @@",
        "-export const clock = 1;",
        "+export const systemClock = 1;",
        "diff --git a/docs/old name.md b/docs/new name.md",
        "similarity index 100%",
        "rename from docs/old name.md",
        "rename to docs/new name.md",
      ].join("\n"),
    );
    expect(files).toHaveLength(2);
    expect(files[0]).toMatchObject({
      path: "src/clock.ts",
      previousPath: "src/time.ts",
      status: "renamed",
      additions: 1,
      deletions: 1,
    });
    expect(files[1]).toMatchObject({
      path: "docs/new name.md",
      previousPath: "docs/old name.md",
      status: "renamed",
      hunks: [],
    });
  });

  it("marks the line before a no-newline marker", () => {
    const [file] = parseUnifiedDiff(
      [
        "--- a/a.txt",
        "+++ b/a.txt",
        "@@ -1 +1 @@",
        "-old",
        "\\ No newline at end of file",
        "+new",
        "\\ No newline at end of file",
      ].join("\n"),
    );
    const lines = file?.hunks[0]?.lines ?? [];
    expect(lines.map((line) => [line.kind, line.noNewline])).toEqual([
      ["remove", true],
      ["add", true],
    ]);
  });

  it("flags binary files and gives them no hunks", () => {
    const [file] = parseUnifiedDiff(
      [
        "diff --git a/docs/flow.png b/docs/flow.png",
        "index 8a1b2c3..4d5e6f7 100644",
        "Binary files a/docs/flow.png and b/docs/flow.png differ",
      ].join("\n"),
    );
    expect(file).toMatchObject({ path: "docs/flow.png", binary: true, hunks: [], lineCount: 0 });
  });

  it("does not mistake a removed line starting with dashes for a file header", () => {
    const [file, ...rest] = parseUnifiedDiff(
      [
        "--- a/notes.md",
        "+++ b/notes.md",
        "@@ -1,2 +1,2 @@",
        "--- old rule",
        "+++ new rule",
        " text",
      ].join("\n"),
    );
    expect(rest).toHaveLength(0);
    expect(file?.hunks[0]?.lines.map((line) => line.text)).toEqual([
      "-- old rule",
      "++ new rule",
      "text",
    ]);
  });

  it("parses a bare hunk-only diff using the fallback path", () => {
    const [file] = parseUnifiedDiff("@@ -1 +1 @@\n-22\n+24", ".nvmrc");
    expect(file).toMatchObject({ path: ".nvmrc", additions: 1, deletions: 1 });
    expect(parseUnifiedDiff("@@ -1 +1 @@\n-22\n+24")).toEqual([]);
  });

  it("splits a bare diff that covers two files", () => {
    const files = parseUnifiedDiff(
      [
        "--- a/a.ts",
        "+++ b/a.ts",
        "@@ -1 +1 @@",
        "-a",
        "+b",
        "--- a/b.ts",
        "+++ b/b.ts",
        "@@ -1 +1 @@",
        "-c",
        "+d",
      ].join("\n"),
    );
    expect(files.map((file) => file.path)).toEqual(["a.ts", "b.ts"]);
  });

  it("returns nothing for empty input", () => {
    expect(parseUnifiedDiff("")).toEqual([]);
  });
});

describe("changed words", () => {
  it("finds the differing middle of two lines", () => {
    expect(changedRange("return a - Date.now();", "return a - clock.now();")).toEqual({
      before: { start: 11, end: 15 },
      after: { start: 11, end: 16 },
    });
  });

  it("gives up when lines share nothing or are equal", () => {
    expect(changedRange("abc", "xyz")).toBeNull();
    expect(changedRange("same", "same")).toBeNull();
  });

  it("pairs equal runs of removals and additions only", () => {
    const [file] = parseUnifiedDiff(MODIFIED);
    const paired = changedRanges(file?.hunks[1]?.lines ?? []);
    expect([...paired.keys()]).toEqual([1, 2]);
    const [unpaired] = parseUnifiedDiff(
      "@@ -1,2 +1,1 @@\n-const a = 1;\n-const b = 2;\n+const a = 3;",
      "x.ts",
    );
    expect(changedRanges(unpaired?.hunks[0]?.lines ?? []).size).toBe(0);
  });
});

describe("toSplitRows", () => {
  it("puts removals left and additions right, padding the shorter side", () => {
    const [file] = parseUnifiedDiff(
      "@@ -1,3 +1,4 @@\n keep\n-old\n+new one\n+new two\n end",
      "x.ts",
    );
    const rows = toSplitRows(file?.hunks[0]?.lines ?? []);
    expect(rows.map((row) => [row.left?.text ?? null, row.right?.text ?? null])).toEqual([
      ["keep", "keep"],
      ["old", "new one"],
      [null, "new two"],
      ["end", "end"],
    ]);
  });
});
