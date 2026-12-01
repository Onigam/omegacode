/** Working-tree status and diff per thread, loaded on demand through the git RPCs. */
import type { GitStatus } from "@omegacode/contracts";
import { create } from "zustand";
import { api, errorMessage } from "@/lib/bridge";

export interface GitEntry {
  status: GitStatus | null;
  /** Full unified diff of the working tree; null until the Changes tab asks for it. */
  diff: string | null;
  loading: boolean;
  error: string | null;
}

interface GitState {
  byThread: Readonly<Record<string, GitEntry>>;
}

const EMPTY: GitEntry = { status: null, diff: null, loading: false, error: null };

export const useGitStore = create<GitState>(() => ({ byThread: {} }));

export function resetGitStore(): void {
  useGitStore.setState({ byThread: {} }, true);
}

function patch(threadId: string, changes: Partial<GitEntry>): void {
  useGitStore.setState((state) => ({
    byThread: {
      ...state.byThread,
      [threadId]: { ...(state.byThread[threadId] ?? EMPTY), ...changes },
    },
  }));
}

// The newest request per thread, so a slow reply never overwrites a newer one.
const latest = new Map<string, number>();
let requestCounter = 0;

/**
 * Reloads status, and the diff too when `withDiff` (the Changes tab is showing). The status
 * alone is cheap and feeds the header's branch name and the tab's change count.
 */
export async function refreshGit(threadId: string, withDiff: boolean): Promise<void> {
  requestCounter += 1;
  const ticket = requestCounter;
  latest.set(threadId, ticket);
  patch(threadId, { loading: true });
  try {
    const status = await api.call("git.status", { threadId });
    const diff = withDiff && status.isRepository ? await api.call("git.diff", { threadId }) : null;
    if (latest.get(threadId) !== ticket) return;
    patch(threadId, {
      status,
      loading: false,
      error: null,
      ...(withDiff ? { diff: diff ?? "" } : {}),
    });
  } catch (error) {
    if (latest.get(threadId) !== ticket) return;
    patch(threadId, { loading: false, error: errorMessage(error) });
  }
}
