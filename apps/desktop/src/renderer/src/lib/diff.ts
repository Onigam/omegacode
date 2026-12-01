/**
 * A small parser for `git diff` output (unified format), plus the two derived views the
 * Changes panel needs: changed-word ranges and side-by-side rows. Pure and dependency-free.
 */

export interface DiffLine {
  kind: "context" | "add" | "remove";
  text: string;
  oldNumber: number | null;
  newNumber: number | null;
  /** True when git reported `\ No newline at end of file` for this line. */
  noNewline: boolean;
}

export interface DiffHunk {
  /** The full `@@ -a,b +c,d @@ section` line. */
  header: string;
  oldStart: number;
  newStart: number;
  lines: DiffLine[];
}

export type DiffFileStatus = "added" | "deleted" | "modified" | "renamed";

export interface DiffFile {
  /** Path to show: the new path, or the old one for a deletion. */
  path: string;
  previousPath: string | null;
  status: DiffFileStatus;
  binary: boolean;
  hunks: DiffHunk[];
  additions: number;
  deletions: number;
  /** Rendered rows (hunk headers included), for the large-diff threshold. */
  lineCount: number;
}

const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

interface FileDraft {
  oldPath: string | null;
  newPath: string | null;
  status: DiffFileStatus;
  binary: boolean;
  hunks: DiffHunk[];
}

function emptyDraft(): FileDraft {
  return { oldPath: null, newPath: null, status: "modified", binary: false, hunks: [] };
}

/** `a/src/x.ts` → `src/x.ts`; handles git's quoting of unusual names and `/dev/null`. */
function cleanPath(raw: string): string | null {
  let path = raw.trim();
  // git appends a tab after names containing spaces in ---/+++ lines.
  const tab = path.indexOf("\t");
  if (tab >= 0) path = path.slice(0, tab);
  if (path.startsWith('"') && path.endsWith('"')) {
    path = path.slice(1, -1).replace(/\\(["\\])/g, "$1");
  }
  if (path === "/dev/null") return null;
  return path.replace(/^[ab]\//, "");
}

/** Reads both paths from `diff --git a/x b/y`, used when no ---/+++ lines follow (binary, mode-only). */
function pathsFromGitHeader(line: string): { oldPath: string | null; newPath: string | null } {
  const rest = line.slice("diff --git ".length);
  const quoted = rest.match(/^"a\/(.+)" "b\/(.+)"$/);
  if (quoted?.[1] && quoted[2]) return { oldPath: quoted[1], newPath: quoted[2] };
  // Unquoted names cannot contain " b/" ambiguity for the common case of identical paths.
  const middle = rest.indexOf(" b/");
  if (rest.startsWith("a/") && middle > 0) {
    return { oldPath: rest.slice(2, middle), newPath: rest.slice(middle + 3) };
  }
  return { oldPath: null, newPath: null };
}

function finishFile(draft: FileDraft, fallbackPath: string | null): DiffFile | null {
  const path = draft.newPath ?? draft.oldPath ?? fallbackPath;
  if (path === null) return null;
  let additions = 0;
  let deletions = 0;
  let lineCount = 0;
  for (const hunk of draft.hunks) {
    lineCount += hunk.lines.length + 1;
    for (const line of hunk.lines) {
      if (line.kind === "add") additions += 1;
      else if (line.kind === "remove") deletions += 1;
    }
  }
  const renamed = draft.status === "renamed" && draft.oldPath !== null && draft.oldPath !== path;
  return {
    path,
    previousPath: renamed ? draft.oldPath : null,
    status: draft.status,
    binary: draft.binary,
    hunks: draft.hunks,
    additions,
    deletions,
    lineCount,
  };
}

/**
 * Parses one or more file diffs. Accepts full `git diff` output as well as a bare
 * `---`/`+++`/`@@` diff without the `diff --git` header (the shape a single edit carries);
 * `fallbackPath` names the file when such a diff has hunks only.
 */
export function parseUnifiedDiff(text: string, fallbackPath: string | null = null): DiffFile[] {
  const files: DiffFile[] = [];
  let draft: FileDraft | null = null;
  let hunk: DiffHunk | null = null;
  let oldNumber = 0;
  let newNumber = 0;
  let oldRemaining = 0;
  let newRemaining = 0;

  const flush = () => {
    if (draft) {
      const file = finishFile(draft, fallbackPath);
      if (file) files.push(file);
    }
    draft = null;
    hunk = null;
  };
  const current = (): FileDraft => {
    draft ??= emptyDraft();
    return draft;
  };

  const lines = text.split("\n");
  // The newline that ends the last line is not an extra, empty line of the diff.
  if (lines.at(-1) === "") lines.pop();

  for (const line of lines) {
    if (line.startsWith("diff --git ")) {
      flush();
      draft = { ...emptyDraft(), ...pathsFromGitHeader(line) };
      continue;
    }

    if (hunk) {
      const marker = line.charAt(0);
      if (marker === "\\") {
        const last = hunk.lines.at(-1);
        if (last) last.noNewline = true;
        continue;
      }
      // The header's line counts say where the hunk ends, so a removed line that happens to
      // read `-- foo` is never mistaken for the next file's `--- ` header.
      if (oldRemaining > 0 || newRemaining > 0) {
        const body = line.slice(1);
        if (marker === "+") {
          hunk.lines.push(lineOf("add", body, null, newNumber++));
          newRemaining -= 1;
        } else if (marker === "-") {
          hunk.lines.push(lineOf("remove", body, oldNumber++, null));
          oldRemaining -= 1;
        } else {
          // A context line; some tools strip the leading space from blank ones.
          hunk.lines.push(lineOf("context", body, oldNumber++, newNumber++));
          oldRemaining -= 1;
          newRemaining -= 1;
        }
        continue;
      }
      hunk = null;
    }

    const header = line.match(HUNK_HEADER);
    if (header) {
      oldNumber = Number(header[1]);
      newNumber = Number(header[3]);
      oldRemaining = header[2] === undefined ? 1 : Number(header[2]);
      newRemaining = header[4] === undefined ? 1 : Number(header[4]);
      hunk = { header: line, oldStart: oldNumber, newStart: newNumber, lines: [] };
      current().hunks.push(hunk);
      continue;
    }
    if (line.startsWith("--- ")) {
      // A bare diff for a second file starts here when the previous one already has hunks.
      if (draft && draft.hunks.length > 0) flush();
      const file = current();
      file.oldPath = cleanPath(line.slice(4));
      if (file.oldPath === null) file.status = "added";
      continue;
    }
    if (line.startsWith("+++ ")) {
      const file = current();
      file.newPath = cleanPath(line.slice(4));
      if (file.newPath === null) file.status = "deleted";
      continue;
    }
    if (!draft) continue;
    const file: FileDraft = draft;
    if (line.startsWith("new file mode")) file.status = "added";
    else if (line.startsWith("deleted file mode")) file.status = "deleted";
    else if (line.startsWith("rename from ")) {
      file.status = "renamed";
      file.oldPath = cleanPath(line.slice("rename from ".length));
    } else if (line.startsWith("rename to ")) {
      file.status = "renamed";
      file.newPath = cleanPath(line.slice("rename to ".length));
    } else if (line.startsWith("Binary files ") || line.startsWith("GIT binary patch")) {
      file.binary = true;
    }
  }
  flush();
  return files;
}

function lineOf(
  kind: DiffLine["kind"],
  text: string,
  oldNumber: number | null,
  newNumber: number | null,
): DiffLine {
  return { kind, text, oldNumber, newNumber, noNewline: false };
}

// ── Changed words ────────────────────────────────────────────────────────────

export interface TextRange {
  start: number;
  end: number;
}

/**
 * The part of each line that differs, found by trimming the common prefix and suffix.
 * Null when the lines are identical or share nothing (highlighting the whole line adds no
 * information).
 */
export function changedRange(
  before: string,
  after: string,
): { before: TextRange; after: TextRange } | null {
  const max = Math.min(before.length, after.length);
  let prefix = 0;
  while (prefix < max && before.charCodeAt(prefix) === after.charCodeAt(prefix)) prefix += 1;
  let suffix = 0;
  while (
    suffix < max - prefix &&
    before.charCodeAt(before.length - 1 - suffix) === after.charCodeAt(after.length - 1 - suffix)
  ) {
    suffix += 1;
  }
  if (prefix === 0 && suffix === 0) return null;
  if (prefix === before.length && prefix === after.length) return null;
  return {
    before: { start: prefix, end: before.length - suffix },
    after: { start: prefix, end: after.length - suffix },
  };
}

/**
 * Pairs each removed line with the added line that replaced it: a run of n removals followed
 * directly by n additions. Returns the changed range per line index of the hunk.
 */
export function changedRanges(lines: readonly DiffLine[]): Map<number, TextRange> {
  const ranges = new Map<number, TextRange>();
  let index = 0;
  while (index < lines.length) {
    if (lines[index]?.kind !== "remove") {
      index += 1;
      continue;
    }
    const removeStart = index;
    while (lines[index]?.kind === "remove") index += 1;
    const addStart = index;
    while (lines[index]?.kind === "add") index += 1;
    const removed = addStart - removeStart;
    if (removed !== index - addStart) continue;
    for (let offset = 0; offset < removed; offset += 1) {
      const before = lines[removeStart + offset];
      const after = lines[addStart + offset];
      if (!before || !after) continue;
      const range = changedRange(before.text, after.text);
      if (!range) continue;
      ranges.set(removeStart + offset, range.before);
      ranges.set(addStart + offset, range.after);
    }
  }
  return ranges;
}

// ── Side by side ─────────────────────────────────────────────────────────────

export interface SplitRow {
  left: DiffLine | null;
  right: DiffLine | null;
}

/** Lays a hunk out in two columns: removals left, additions right, context on both. */
export function toSplitRows(lines: readonly DiffLine[]): SplitRow[] {
  const rows: SplitRow[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    if (!line) break;
    if (line.kind === "context") {
      rows.push({ left: line, right: line });
      index += 1;
      continue;
    }
    const removed: DiffLine[] = [];
    const added: DiffLine[] = [];
    while (lines[index]?.kind === "remove") {
      const item = lines[index];
      if (item) removed.push(item);
      index += 1;
    }
    while (lines[index]?.kind === "add") {
      const item = lines[index];
      if (item) added.push(item);
      index += 1;
    }
    const height = Math.max(removed.length, added.length);
    for (let row = 0; row < height; row += 1) {
      rows.push({ left: removed[row] ?? null, right: added[row] ?? null });
    }
  }
  return rows;
}
