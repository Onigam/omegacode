import type { Thread, ThreadId } from "@omegacode/contracts";
import type { Clock } from "../deps.ts";
import { EngineError } from "../errors.ts";
import type { EventBus } from "../event-bus.ts";
import type { Store } from "../store/store.ts";

type ChangeableField =
  | "title"
  | "model"
  | "effort"
  | "permissionMode"
  | "status"
  | "unread"
  | "archivedAt";

/** A field that is absent or `undefined` is left as it is; `null` is a value. */
export type ThreadChanges = { [Field in ChangeableField]?: Thread[Field] | undefined };

export interface ThreadWriter {
  /** The stored thread. Throws `not_found` for an unknown id. */
  require(threadId: ThreadId): Thread;
  /**
   * Persists the changes, then announces the thread. Nothing happens when nothing changes.
   * `touch` moves `updatedAt`, which the sidebar sorts by: pass it for activity (a turn, an
   * edit by the user), not for bookkeeping such as marking a thread read.
   */
  patch(threadId: ThreadId, changes: ThreadChanges, options?: { touch?: boolean }): Thread;
}

export interface ThreadWriterDeps {
  store: Store;
  bus: EventBus;
  clock: Clock;
}

/** `changes` laid over `thread`, skipping the fields that are not being changed. */
function apply(thread: Thread, changes: ThreadChanges): Thread {
  return {
    ...thread,
    title: changes.title ?? thread.title,
    model: changes.model === undefined ? thread.model : changes.model,
    effort: changes.effort === undefined ? thread.effort : changes.effort,
    permissionMode: changes.permissionMode ?? thread.permissionMode,
    status: changes.status ?? thread.status,
    unread: changes.unread ?? thread.unread,
    archivedAt: changes.archivedAt === undefined ? thread.archivedAt : changes.archivedAt,
  };
}

function same(a: Thread, b: Thread): boolean {
  return (
    a.title === b.title &&
    a.model === b.model &&
    a.effort === b.effort &&
    a.permissionMode === b.permissionMode &&
    a.status === b.status &&
    a.unread === b.unread &&
    a.archivedAt === b.archivedAt
  );
}

export function createThreadWriter({ store, bus, clock }: ThreadWriterDeps): ThreadWriter {
  function requireThread(threadId: ThreadId): Thread {
    const thread = store.threads.get(threadId);
    if (!thread) throw new EngineError("not_found", "This thread no longer exists.");
    return thread;
  }

  return {
    require: requireThread,
    patch(threadId, changes, options) {
      const thread = requireThread(threadId);
      const changed = apply(thread, changes);
      if (same(thread, changed)) return thread;
      const next: Thread = options?.touch ? { ...changed, updatedAt: clock.now() } : changed;
      store.threads.update(next);
      bus.emit({ type: "thread.upserted", thread: next });
      return next;
    },
  };
}
