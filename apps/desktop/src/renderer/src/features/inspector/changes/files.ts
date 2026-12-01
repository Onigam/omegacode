/** Joins `git.status` with the parsed diff into what the Changes panel lists. Pure. */
import type { ChangedFile } from "@omegacode/contracts";
import type { DiffFile } from "@/lib/diff";

export interface ChangeEntry {
  file: ChangedFile;
  /** The parsed diff, when git produced one for this file (untracked files may have none). */
  diff: DiffFile | null;
  /** True when this thread's agent edited the file. */
  editedHere: boolean;
}

/** Diffs over this many rendered lines start collapsed. */
export const LARGE_DIFF_LINES = 1500;

const STATUS_LETTERS: Record<ChangedFile["status"], string> = {
  added: "A",
  modified: "M",
  deleted: "D",
  renamed: "R",
  untracked: "U",
};

export function statusLetter(status: ChangedFile["status"]): string {
  return STATUS_LETTERS[status];
}

const STATUS_WORDS: Record<ChangedFile["status"], string> = {
  added: "added",
  modified: "modified",
  deleted: "deleted",
  renamed: "renamed",
  untracked: "untracked",
};

export function statusWord(status: ChangedFile["status"]): string {
  return STATUS_WORDS[status];
}

/**
 * Files this thread edited first, then the rest; each group keeps git's order. Agent edit
 * paths are absolute while git's are relative to the repository, so they are matched by
 * suffix.
 */
export function buildChangeEntries(
  files: readonly ChangedFile[],
  diffs: readonly DiffFile[],
  editedPaths: ReadonlySet<string>,
): ChangeEntry[] {
  const diffByPath = new Map(diffs.map((diff) => [diff.path, diff]));
  const edited = [...editedPaths];
  const entries = files.map((file) => ({
    file,
    diff: diffByPath.get(file.path) ?? null,
    editedHere: edited.some((path) => path === file.path || path.endsWith(`/${file.path}`)),
  }));
  return [
    ...entries.filter((entry) => entry.editedHere),
    ...entries.filter((entry) => !entry.editedHere),
  ];
}

export function totals(files: readonly ChangedFile[]): { additions: number; deletions: number } {
  return files.reduce(
    (sum, file) => ({
      additions: sum.additions + file.additions,
      deletions: sum.deletions + file.deletions,
    }),
    { additions: 0, deletions: 0 },
  );
}
