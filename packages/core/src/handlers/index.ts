import type { RpcHandlers } from "@omegacode/contracts";
import { createAppHandlers } from "./app-handlers.ts";
import type { HandlerContext } from "./context.ts";
import { createProjectHandlers } from "./project-handlers.ts";
import { createThreadHandlers } from "./thread-handlers.ts";
import { createWorkspaceHandlers } from "./workspace-handlers.ts";

export type { HandlerContext } from "./context.ts";

/**
 * One handler per entry of the `rpc` table. The return type is the proof: leave a method
 * out of every group and this stops compiling.
 *
 * Every handler is an `async` function, so a failure is always a rejected promise, never a
 * synchronous throw: the transport has one path to turn errors into `RpcError`s.
 */
export function createHandlers(context: HandlerContext): RpcHandlers {
  return {
    ...createAppHandlers(context),
    ...createProjectHandlers(context),
    ...createThreadHandlers(context),
    ...createWorkspaceHandlers(context),
  };
}
