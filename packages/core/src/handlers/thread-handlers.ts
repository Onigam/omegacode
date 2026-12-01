import type { RpcHandlers, Thread } from "@omegacode/contracts";
import { EngineError } from "../errors.ts";
import type { ThreadChanges } from "../threads/thread-writer.ts";
import { DEFAULT_THREAD_TITLE } from "../threads/title.ts";
import type { HandlerContext } from "./context.ts";

type ThreadHandlers = Pick<
  RpcHandlers,
  | "threads.create"
  | "threads.open"
  | "threads.update"
  | "threads.remove"
  | "turns.send"
  | "turns.interrupt"
  | "requests.respond"
>;

export function createThreadHandlers(context: HandlerContext): ThreadHandlers {
  const { store, bus, clock, threads, runtimes } = context;

  /** Records that the user went to this project, for "recent projects" ordering. */
  function touchProject(thread: Thread): void {
    const project = store.projects.get(thread.projectId);
    if (!project) return;
    const touched = { ...project, lastOpenedAt: clock.now() };
    store.projects.update(touched);
    bus.emit({ type: "project.upserted", project: touched });
  }

  return {
    "threads.create": async (params) => {
      const project = store.projects.get(params.projectId);
      if (!project) throw new EngineError("not_found", "This project no longer exists.");
      const settings = store.settings.get();
      const provider = params.provider ?? settings.defaultProvider;
      const now = clock.now();
      const thread: Thread = {
        id: context.ids.thread(),
        projectId: project.id,
        title: DEFAULT_THREAD_TITLE,
        provider,
        // An explicit null asks for the provider's default; only an omitted model falls
        // back to the user's preference.
        model:
          params.model === undefined ? settings.providers[provider].defaultModel : params.model,
        effort: params.effort ?? null,
        permissionMode: params.permissionMode ?? settings.defaultPermissionMode,
        status: "idle",
        unread: false,
        cwd: project.path,
        createdAt: now,
        updatedAt: now,
        archivedAt: null,
      };
      store.threads.insert(thread);
      bus.emit({ type: "thread.upserted", thread });
      touchProject(thread);
      return thread;
    },

    "threads.open": async ({ threadId }) => {
      const runtime = runtimes.runtime(threadId);
      runtimes.setOnScreen(threadId);
      // Read before the snapshot is taken, so the snapshot already says so.
      touchProject(threads.patch(threadId, { unread: false }));
      return runtime.snapshot();
    },

    "threads.update": async ({ threadId, archived, ...fields }) => {
      const before = threads.require(threadId);
      // An archived thread runs nothing: end its turn, its agent and its shells. The turn
      // is ended and the thread marked archived before anything is awaited — closing the
      // agent takes seconds, and a message sent in that time must already be refused.
      let stopping: Promise<void> | undefined;
      if (archived === true && before.archivedAt === null) {
        context.terminals.closeForThread(threadId);
        stopping = runtimes.existing(threadId)?.stop();
      }
      const changes: ThreadChanges = {
        ...fields,
        ...(archived === undefined
          ? {}
          : { archivedAt: archived ? (before.archivedAt ?? clock.now()) : null }),
      };
      const after = threads.patch(threadId, changes, { touch: true });
      await stopping;
      const reconfigured =
        after.model !== before.model ||
        after.effort !== before.effort ||
        after.permissionMode !== before.permissionMode;
      if (reconfigured) await runtimes.existing(threadId)?.applyConfig();
      return threads.require(threadId);
    },

    "threads.remove": async ({ threadId }) => {
      threads.require(threadId);
      context.terminals.closeForThread(threadId);
      // The row goes, and the UI is told, before the agent's closing is awaited: while it
      // closes (seconds) nothing must be able to start a new agent on this thread.
      const closing = runtimes.discard(threadId);
      store.threads.remove(threadId);
      bus.emit({ type: "thread.removed", threadId });
      await closing;
      return null;
    },

    "turns.send": async ({ threadId, text, attachments }) => {
      const { provider } = threads.require(threadId);
      if (text.trim() === "" && attachments.length === 0) {
        throw new EngineError("invalid_params", "The message is empty.");
      }
      // Right after launch the first probe may still be running; wait for its answer
      // rather than failing on "Checking…".
      await context.providers.whenProbed(provider);
      // Read after the wait, and nothing is awaited between here and the send: the thread
      // may have been archived or removed in the meantime.
      if (threads.require(threadId).archivedAt !== null) {
        throw new EngineError("conflict", "Unarchive this thread to continue it.");
      }
      context.providers.requireAdapter(provider);
      runtimes.runtime(threadId).send({ text, attachments });
      return null;
    },

    "turns.interrupt": async ({ threadId }) => {
      threads.require(threadId);
      await runtimes.existing(threadId)?.interrupt();
      return null;
    },

    "requests.respond": async ({ requestId, response }) => {
      const runtime = runtimes.findByRequest(requestId);
      if (!runtime) throw new EngineError("not_found", "This request is no longer open.");
      await runtime.respond(requestId, response);
      return null;
    },
  };
}
