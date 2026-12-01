import type { ProviderId, RequestId, ThreadId } from "@omegacode/contracts";
import type { Timers } from "../deps.ts";
import { ThreadRuntime, type ThreadRuntimeDeps } from "./thread-runtime.ts";

export interface ThreadManager {
  /** The thread's runtime, created on first use. Throws `not_found` for an unknown thread. */
  runtime(threadId: ThreadId): ThreadRuntime;
  /** The runtime if the thread was used since the engine started. */
  existing(threadId: ThreadId): ThreadRuntime | null;
  /** The runtime holding an open request. */
  findByRequest(requestId: RequestId): ThreadRuntime | null;
  /** Records which thread the UI shows; the others collect `unread`. */
  setOnScreen(threadId: ThreadId): void;
  /**
   * Forgets the runtime of a thread that is being removed. Its turn is ended and its
   * session let go before this returns, so the caller can delete the thread at once; the
   * promise settles when the agent process has closed, which can take seconds.
   */
  discard(threadId: ThreadId): Promise<void>;
  /**
   * Has the open sessions of a provider reopen with the current settings: at once when
   * idle, otherwise when their turn ends.
   */
  refreshSessions(provider: ProviderId): void;
  /** Stops everything, waiting at most `timeoutMs` for sessions to close. */
  disposeAll(timeoutMs: number): Promise<void>;
}

export type ThreadManagerDeps = Omit<ThreadRuntimeDeps, "threadId" | "isOnScreen">;

/**
 * Runtimes are kept for the life of the engine once created: a thread's `seq` lives in its
 * runtime and must not restart while a UI may hold a snapshot of it. They are cheap when idle.
 */
export function createThreadManager(deps: ThreadManagerDeps): ThreadManager {
  const runtimes = new Map<ThreadId, ThreadRuntime>();
  let onScreen: ThreadId | null = null;

  function after(ms: number, timers: Timers): { done: Promise<void>; cancel: () => void } {
    let cancel = () => {};
    const done = new Promise<void>((resolve) => {
      cancel = timers.setTimeout(resolve, ms);
    });
    return { done, cancel };
  }

  return {
    runtime(threadId) {
      const existing = runtimes.get(threadId);
      if (existing) return existing;
      deps.threads.require(threadId);
      const runtime = new ThreadRuntime({
        ...deps,
        threadId,
        isOnScreen: () => onScreen === threadId,
      });
      runtimes.set(threadId, runtime);
      return runtime;
    },
    existing: (threadId) => runtimes.get(threadId) ?? null,
    findByRequest(requestId) {
      for (const runtime of runtimes.values()) {
        if (runtime.hasRequest(requestId)) return runtime;
      }
      return null;
    },
    setOnScreen(threadId) {
      onScreen = threadId;
    },
    discard(threadId) {
      if (onScreen === threadId) onScreen = null;
      const runtime = runtimes.get(threadId);
      runtimes.delete(threadId);
      return runtime?.dispose() ?? Promise.resolve();
    },
    refreshSessions(provider) {
      for (const [threadId, runtime] of runtimes) {
        if (deps.store.threads.get(threadId)?.provider === provider) runtime.refreshSession();
      }
    },
    async disposeAll(timeoutMs) {
      const all = [...runtimes.values()];
      runtimes.clear();
      // `dispose` settles turns in the database synchronously; only closing the agent
      // processes is awaited, and a process that will not die must not hold up quitting.
      const closing = Promise.all(all.map((runtime) => runtime.dispose()));
      const timeout = after(timeoutMs, deps.timers);
      await Promise.race([closing, timeout.done]);
      timeout.cancel();
    },
  };
}
