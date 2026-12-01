/**
 * Which paths the UI may hand to the desktop (an editor, the Finder). File links in a thread
 * are written by the agent, so a path is only acted on when it really is inside a folder the
 * user gave the app: one of the projects, or a thread's working directory.
 */
import { realpath } from "node:fs/promises";
import { isAbsolute, relative, sep } from "node:path";

async function canonical(path: string): Promise<string | null> {
  try {
    return await realpath(path);
  } catch {
    return null;
  }
}

function contains(root: string, path: string): boolean {
  const rest = relative(root, path);
  return rest === "" || (rest !== ".." && !rest.startsWith(`..${sep}`) && !isAbsolute(rest));
}

/**
 * The real path of `path` when it exists and lies in one of `roots`; null otherwise. Links
 * are resolved on both sides first, so neither `..` nor a symlink leads out of a root.
 */
export async function resolveInside(
  path: string,
  roots: readonly string[],
): Promise<string | null> {
  if (!isAbsolute(path)) return null;
  const resolved = await canonical(path);
  if (resolved === null) return null;
  for (const root of new Set(roots)) {
    const realRoot = await canonical(root);
    if (realRoot !== null && contains(realRoot, resolved)) return resolved;
  }
  return null;
}
