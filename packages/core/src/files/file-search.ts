import type { Dirent } from "node:fs";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import type { Clock } from "../deps.ts";
import { rankFiles } from "./fuzzy.ts";

export interface FileSearch {
  /** Paths relative to `cwd`, best match first. */
  search(cwd: string, query: string, limit: number): Promise<string[]>;
}

export interface FileSearchDeps {
  /** Lists a repository's files honouring `.gitignore`; null when `cwd` is not in one. */
  listRepositoryFiles: (cwd: string) => Promise<string[] | null>;
  clock: Clock;
  /** Replaces the directory walk used outside repositories. */
  walk?: (cwd: string) => Promise<string[]>;
}

/** Long enough to cover the keystrokes of one search, short enough to see new files. */
export const FILE_LIST_TTL_MS = 5000;
export const MAX_WALKED_ENTRIES = 20_000;
/** Listings kept at once; each can hold tens of thousands of paths. */
const MAX_CACHED_LISTINGS = 8;

/**
 * Breadth-first, so that when the cap cuts the walk short it is the deepest files that are
 * missing. Without a `.gitignore` to consult, dot-directories and `node_modules` are skipped.
 */
export async function walkFiles(root: string, maxEntries = MAX_WALKED_ENTRIES): Promise<string[]> {
  const files: string[] = [];
  const pending = [""];
  let seen = 0;
  for (let next = pending.shift(); next !== undefined; next = pending.shift()) {
    let entries: Dirent[];
    try {
      entries = await readdir(join(root, next), { withFileTypes: true });
    } catch {
      continue;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      seen += 1;
      if (seen > maxEntries) return files;
      const path = next === "" ? entry.name : `${next}/${entry.name}`;
      if (entry.isDirectory()) {
        if (!entry.name.startsWith(".") && entry.name !== "node_modules") pending.push(path);
      } else if (entry.isFile()) {
        files.push(path);
      }
    }
  }
  return files;
}

export function createFileSearch(deps: FileSearchDeps): FileSearch {
  const walk = deps.walk ?? walkFiles;
  const cache = new Map<string, { loadedAt: number; files: Promise<string[]> }>();

  function list(cwd: string): Promise<string[]> {
    const now = deps.clock.now();
    const cached = cache.get(cwd);
    if (cached && now - cached.loadedAt < FILE_LIST_TTL_MS) return cached.files;
    // The promise is cached, so the keystrokes of one search share a single listing.
    const files = deps.listRepositoryFiles(cwd).then((listed) => listed ?? walk(cwd));
    const entry = { loadedAt: now, files };
    // Delete first so the entry moves to the end: the map's order is the eviction order.
    cache.delete(cwd);
    cache.set(cwd, entry);
    files.catch(() => {
      // A failed listing must not be served for the next five seconds.
      if (cache.get(cwd) === entry) cache.delete(cwd);
    });
    for (const key of cache.keys()) {
      if (cache.size <= MAX_CACHED_LISTINGS) break;
      cache.delete(key);
    }
    return files;
  }

  return {
    async search(cwd, query, limit) {
      return rankFiles(await list(cwd), query, limit);
    },
  };
}
