/**
 * A small line diff, enough to show one edit as a unified diff without a dependency.
 * Used when Claude Code does not hand us a structured patch for an edit.
 */

export interface DiffResult {
  /** Unified diff hunks, without file headers. Empty when nothing changed. */
  diff: string;
  additions: number;
  deletions: number;
}

/** One hunk as Claude Code reports it in an edit's structured result. */
export interface PatchHunk {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  /** Lines already prefixed with " ", "+" or "-". */
  lines: readonly string[];
}

export interface DiffOp {
  kind: " " | "+" | "-";
  line: string;
}

/** Beyond this many table cells the exact diff is not worth its memory; see `diffLines`. */
const MAX_LCS_CELLS = 4_000_000;

/** Splits text into lines; a trailing newline does not produce an extra empty line. */
export function splitLines(text: string): string[] {
  if (text === "") return [];
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  return lines;
}

/** Line operations turning `before` into `after`, by longest common subsequence. */
export function diffLines(before: readonly string[], after: readonly string[]): DiffOp[] {
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) {
    start++;
  }
  let endBefore = before.length;
  let endAfter = after.length;
  while (endBefore > start && endAfter > start && before[endBefore - 1] === after[endAfter - 1]) {
    endBefore--;
    endAfter--;
  }

  const head = before.slice(0, start).map((line): DiffOp => ({ kind: " ", line }));
  const tail = before.slice(endBefore).map((line): DiffOp => ({ kind: " ", line }));
  const middle = diffMiddle(before.slice(start, endBefore), after.slice(start, endAfter));
  return [...head, ...middle, ...tail];
}

function diffMiddle(before: readonly string[], after: readonly string[]): DiffOp[] {
  const removeAll = before.map((line): DiffOp => ({ kind: "-", line }));
  const addAll = after.map((line): DiffOp => ({ kind: "+", line }));
  const rows = before.length;
  const columns = after.length;
  // Huge inputs fall back to "replace everything": still a correct diff, just not minimal.
  if (rows === 0 || columns === 0 || rows * columns > MAX_LCS_CELLS) {
    return [...removeAll, ...addAll];
  }

  // lengths[i * width + j] = LCS length of before[i..] and after[j..].
  const width = columns + 1;
  const lengths = new Uint32Array((rows + 1) * width);
  for (let i = rows - 1; i >= 0; i--) {
    for (let j = columns - 1; j >= 0; j--) {
      lengths[i * width + j] =
        before[i] === after[j]
          ? cell(lengths, (i + 1) * width + j + 1) + 1
          : Math.max(cell(lengths, (i + 1) * width + j), cell(lengths, i * width + j + 1));
    }
  }

  const ops: DiffOp[] = [];
  let i = 0;
  let j = 0;
  while (i < rows && j < columns) {
    const left = before[i] ?? "";
    const right = after[j] ?? "";
    if (left === right) {
      ops.push({ kind: " ", line: left });
      i++;
      j++;
    } else if (cell(lengths, (i + 1) * width + j) >= cell(lengths, i * width + j + 1)) {
      ops.push({ kind: "-", line: left });
      i++;
    } else {
      ops.push({ kind: "+", line: right });
      j++;
    }
  }
  for (; i < rows; i++) ops.push({ kind: "-", line: before[i] ?? "" });
  for (; j < columns; j++) ops.push({ kind: "+", line: after[j] ?? "" });
  return ops;
}

function cell(table: Uint32Array, index: number): number {
  return table[index] ?? 0;
}

/**
 * Unified diff between two texts with `context` unchanged lines around each change.
 * Line numbers are relative to the texts given, so a diff of an edit's old and new strings
 * starts at line 1 whatever its place in the file.
 */
export function unifiedDiff(before: string, after: string, context = 3): DiffResult {
  const ops = diffLines(splitLines(before), splitLines(after));
  let additions = 0;
  let deletions = 0;
  for (const op of ops) {
    if (op.kind === "+") additions++;
    else if (op.kind === "-") deletions++;
  }
  if (additions === 0 && deletions === 0) return { diff: "", additions: 0, deletions: 0 };

  const hunks: string[] = [];
  // Line numbers (1-based) of the next line on each side.
  let oldLine = 1;
  let newLine = 1;
  let index = 0;
  while (index < ops.length) {
    if (ops[index]?.kind === " ") {
      oldLine++;
      newLine++;
      index++;
      continue;
    }
    // A change: open a hunk `context` lines back and extend it while changes keep coming.
    const hunkStart = Math.max(0, index - context);
    const back = index - hunkStart;
    let hunkEnd = index;
    let lastChange = index;
    while (hunkEnd < ops.length && hunkEnd - lastChange <= context * 2) {
      if (ops[hunkEnd]?.kind !== " ") lastChange = hunkEnd;
      hunkEnd++;
    }
    hunkEnd = Math.min(ops.length, lastChange + context + 1);

    const lines = ops.slice(hunkStart, hunkEnd);
    const oldCount = lines.filter((op) => op.kind !== "+").length;
    const newCount = lines.filter((op) => op.kind !== "-").length;
    hunks.push(
      formatHunk({
        oldStart: oldLine - back,
        oldLines: oldCount,
        newStart: newLine - back,
        newLines: newCount,
        lines: lines.map((op) => op.kind + op.line),
      }),
    );
    oldLine += oldCount - back;
    newLine += newCount - back;
    index = hunkEnd;
  }
  return { diff: hunks.join("\n"), additions, deletions };
}

/** Renders hunks Claude Code already computed, and counts their added and removed lines. */
export function diffFromHunks(hunks: readonly PatchHunk[]): DiffResult {
  let additions = 0;
  let deletions = 0;
  for (const hunk of hunks) {
    for (const line of hunk.lines) {
      if (line.startsWith("+")) additions++;
      else if (line.startsWith("-")) deletions++;
    }
  }
  return { diff: hunks.map(formatHunk).join("\n"), additions, deletions };
}

function formatHunk(hunk: PatchHunk): string {
  // Unified diff convention: an empty side is addressed as the line before it.
  const oldStart = hunk.oldLines === 0 ? Math.max(0, hunk.oldStart - 1) : hunk.oldStart;
  const newStart = hunk.newLines === 0 ? Math.max(0, hunk.newStart - 1) : hunk.newStart;
  const header = `@@ -${oldStart},${hunk.oldLines} +${newStart},${hunk.newLines} @@`;
  return [header, ...hunk.lines].join("\n");
}
