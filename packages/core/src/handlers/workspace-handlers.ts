import type { RpcHandlers } from "@omegacode/contracts";
import type { HandlerContext } from "./context.ts";

type WorkspaceHandlers = Pick<
  RpcHandlers,
  | "git.status"
  | "git.diff"
  | "files.search"
  | "terminal.open"
  | "terminal.write"
  | "terminal.resize"
  | "terminal.close"
>;

/** Git, file search and terminals: everything that works on a thread's folder. */
export function createWorkspaceHandlers(context: HandlerContext): WorkspaceHandlers {
  const { threads, git, files, terminals } = context;

  return {
    "git.status": async ({ threadId }) => git.status(threads.require(threadId).cwd),
    "git.diff": async ({ threadId, path }) => git.diff(threads.require(threadId).cwd, path),
    "files.search": async ({ threadId, query, limit }) =>
      files.search(threads.require(threadId).cwd, query, limit),

    "terminal.open": async ({ threadId, cols, rows }) => {
      const { cwd } = threads.require(threadId);
      return { terminalId: await terminals.open({ threadId, cwd, cols, rows }) };
    },
    "terminal.write": async ({ terminalId, data }) => {
      terminals.write(terminalId, data);
      return null;
    },
    "terminal.resize": async ({ terminalId, cols, rows }) => {
      terminals.resize(terminalId, cols, rows);
      return null;
    },
    "terminal.close": async ({ terminalId }) => {
      terminals.close(terminalId);
      return null;
    },
  };
}
