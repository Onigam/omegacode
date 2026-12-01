/**
 * Untracked files are not in any git object, so `git diff HEAD` says nothing about them.
 * Their line counts come from the files themselves.
 */
import { lstat, readFile } from "node:fs/promises";
import type { FileStat } from "./parse.ts";

/** Larger files are reported as binary rather than read into memory to count lines. */
const MAX_COUNTED_BYTES = 8 * 1024 * 1024;
/** Git's own heuristic: a NUL byte in the first 8000 bytes means binary. */
const BINARY_SNIFF_BYTES = 8000;
const NEWLINE = 0x0a;

const EMPTY: FileStat = { additions: 0, deletions: 0, binary: false };

export async function describeUntracked(absolutePath: string): Promise<FileStat> {
  try {
    const info = await lstat(absolutePath);
    // Directories (nested repositories), symlinks and sockets have no lines to count.
    if (!info.isFile()) return EMPTY;
    if (info.size > MAX_COUNTED_BYTES) return { additions: 0, deletions: 0, binary: true };
    const content = await readFile(absolutePath);
    if (content.subarray(0, BINARY_SNIFF_BYTES).includes(0)) {
      return { additions: 0, deletions: 0, binary: true };
    }
    let lines = 0;
    for (const byte of content) if (byte === NEWLINE) lines += 1;
    // A last line without a trailing newline is still a line.
    if (content.length > 0 && content[content.length - 1] !== NEWLINE) lines += 1;
    return { additions: lines, deletions: 0, binary: false };
  } catch {
    // Deleted or unreadable between `git status` and now: nothing to report.
    return EMPTY;
  }
}

/** Maps with at most `limit` calls in flight, keeping input order. */
export async function mapLimited<T, R>(
  inputs: readonly T[],
  limit: number,
  work: (input: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = [];
  // One iterator shared by all workers: each takes the next input when it is free.
  const remaining = inputs.entries();
  async function worker(): Promise<void> {
    for (const [index, input] of remaining) results[index] = await work(input);
  }
  await Promise.all(Array.from({ length: Math.min(limit, inputs.length) }, worker));
  return results;
}
