/** Parsers for git's machine-readable (`-z`) output. Pure: strings in, data out. */
import type { ChangedFile } from "@omegacode/contracts";

export interface StatusEntry {
  path: string;
  previousPath: string | null;
  status: ChangedFile["status"];
}

export interface ParsedStatus {
  /** Branch name; null when HEAD is detached. */
  branch: string | null;
  /** Commit id of HEAD; null in a repository with no commits yet. */
  head: string | null;
  entries: StatusEntry[];
}

/** The text after the first `count` space-separated fields. Paths may contain spaces. */
function afterFields(record: string, count: number): string {
  let index = 0;
  for (let field = 0; field < count; field += 1) {
    index = record.indexOf(" ", index) + 1;
    if (index === 0) return "";
  }
  return record.slice(index);
}

/**
 * How a tracked path differs from HEAD, from the index (X) and working tree (Y) columns.
 * The two are folded together because the user sees one question: what changed since the
 * last commit? Null means no net change (added to the index, then deleted again).
 */
function classify(x: string, y: string): ChangedFile["status"] | null {
  if (y === "D") return x === "A" ? null : "deleted";
  if (x === "D") return "deleted";
  if (x === "A" || y === "A") return "added";
  return "modified";
}

/** Parses `git status --porcelain=v2 --branch -z`. */
export function parsePorcelainV2(output: string): ParsedStatus {
  const records = output.split("\0");
  const result: ParsedStatus = { branch: null, head: null, entries: [] };

  for (let index = 0; index < records.length; index += 1) {
    const record = records[index] ?? "";
    if (record.startsWith("# branch.oid ")) {
      const oid = record.slice("# branch.oid ".length);
      result.head = oid === "(initial)" ? null : oid;
    } else if (record.startsWith("# branch.head ")) {
      const head = record.slice("# branch.head ".length);
      result.branch = head === "(detached)" ? null : head;
    } else if (record.startsWith("1 ")) {
      const status = classify(record.charAt(2), record.charAt(3));
      if (status) result.entries.push({ path: afterFields(record, 8), previousPath: null, status });
    } else if (record.startsWith("2 ")) {
      // A rename or copy: the original path is the next NUL-terminated record.
      const path = afterFields(record, 9);
      const original = records[index + 1] ?? "";
      index += 1;
      const x = record.charAt(2);
      const y = record.charAt(3);
      if (y === "D") {
        // Renamed in the index, then deleted from disk: against HEAD the original is gone.
        result.entries.push({ path: original, previousPath: null, status: "deleted" });
      } else if (x === "C") {
        result.entries.push({ path, previousPath: null, status: "added" });
      } else {
        result.entries.push({ path, previousPath: original, status: "renamed" });
      }
    } else if (record.startsWith("u ")) {
      // Unmerged: whatever the conflict, the file differs from HEAD.
      result.entries.push({
        path: afterFields(record, 10),
        previousPath: null,
        status: "modified",
      });
    } else if (record.startsWith("? ")) {
      result.entries.push({ path: record.slice(2), previousPath: null, status: "untracked" });
    }
  }
  return result;
}

export interface FileStat {
  additions: number;
  deletions: number;
  binary: boolean;
}

/**
 * Parses `git diff --numstat -z`, keyed by (new) path. A record is `added TAB deleted TAB
 * path NUL`; for a rename the path is empty and two more records follow, old then new.
 * Binary files report `-` for both counts.
 */
export function parseNumstat(output: string): Map<string, FileStat> {
  const records = output.split("\0");
  const stats = new Map<string, FileStat>();
  for (let index = 0; index < records.length; index += 1) {
    const [added, deleted, inlinePath] = (records[index] ?? "").split("\t");
    if (added === undefined || deleted === undefined || inlinePath === undefined) continue;
    let path = inlinePath;
    if (path === "") {
      path = records[index + 2] ?? "";
      index += 2;
    }
    if (path === "") continue;
    const binary = added === "-" || deleted === "-";
    stats.set(path, {
      additions: binary ? 0 : Number.parseInt(added, 10) || 0,
      deletions: binary ? 0 : Number.parseInt(deleted, 10) || 0,
      binary,
    });
  }
  return stats;
}

/** Splits NUL-separated output into its non-empty entries. */
export function splitNul(output: string): string[] {
  return output.split("\0").filter((entry) => entry !== "");
}
