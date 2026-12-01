import { realpath, stat } from "node:fs/promises";
import { basename } from "node:path";
import type { Project, ProjectId, RpcHandlers } from "@omegacode/contracts";
import { EngineError } from "../errors.ts";
import type { HandlerContext } from "./context.ts";

type ProjectHandlers = Pick<RpcHandlers, "projects.add" | "projects.rename" | "projects.remove">;

/** The canonical path of an existing folder, or null. Symlinks resolve to their target. */
async function existingFolder(path: string): Promise<string | null> {
  try {
    const resolved = await realpath(path);
    return (await stat(resolved)).isDirectory() ? resolved : null;
  } catch {
    return null;
  }
}

export function createProjectHandlers(context: HandlerContext): ProjectHandlers {
  const { store, bus, clock } = context;

  function requireProject(projectId: ProjectId): Project {
    const project = store.projects.get(projectId);
    if (!project) throw new EngineError("not_found", "This project no longer exists.");
    return project;
  }

  return {
    "projects.add": async ({ path }) => {
      const folder = await existingFolder(path);
      if (folder === null) throw new EngineError("conflict", "That folder does not exist.");
      if (store.projects.findByPath(folder)) {
        throw new EngineError("conflict", "That folder is already a project.");
      }
      const now = clock.now();
      const project: Project = {
        id: context.ids.project(),
        // `basename` is empty only for the filesystem root.
        name: basename(folder) || folder,
        path: folder,
        createdAt: now,
        lastOpenedAt: now,
      };
      store.projects.insert(project);
      bus.emit({ type: "project.upserted", project });
      return project;
    },

    "projects.rename": async ({ projectId, name }) => {
      const project = { ...requireProject(projectId), name };
      store.projects.update(project);
      bus.emit({ type: "project.upserted", project });
      return project;
    },

    "projects.remove": async ({ projectId }) => {
      requireProject(projectId);
      const threads = store.threads.listByProject(projectId);
      // Agents and shells first: nothing may keep writing to rows that are about to go.
      // Their turns end and their sessions are let go here and now; the rows go, and the UI
      // is told, before the agents' closing is awaited — it takes seconds, in which nothing
      // must be able to start a new agent in this project.
      for (const thread of threads) context.terminals.closeForThread(thread.id);
      const closing = threads.map((thread) => context.runtimes.discard(thread.id));
      store.projects.remove(projectId);
      for (const thread of threads) bus.emit({ type: "thread.removed", threadId: thread.id });
      bus.emit({ type: "project.removed", projectId });
      await Promise.all(closing);
      return null;
    },
  };
}
