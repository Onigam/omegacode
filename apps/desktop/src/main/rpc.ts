/**
 * The IPC transport between the renderer and the engine.
 *
 * `createRpcDispatcher` is the whole protocol and knows nothing about Electron: it takes
 * whatever arrived over IPC and always answers with an `RpcEnvelope`. `registerRpc` and
 * `createEventFanout` are the thin glue to `ipcMain` and the windows.
 */
import {
  type EngineEvent,
  IPC_EVENT_CHANNEL,
  IPC_RPC_CHANNEL,
  type RpcEnvelope,
  type RpcError,
  RpcErrorCode,
  type RpcHandlers,
  type RpcMethod,
  rpc,
} from "@omegacode/contracts";
import type { IpcMain } from "electron";
import { z } from "zod";
import type { Logger } from "./logger.ts";
import { isTrustedSender, type OriginPolicy } from "./origin-policy.ts";

export type RpcDispatcher = (request: unknown) => Promise<RpcEnvelope>;

export interface RpcDispatcherOptions {
  /** Check handler results against the contract. Development only: it costs a full parse. */
  validateResults: boolean;
  logger: Logger;
}

const RpcRequest = z.object({ method: z.string(), params: z.unknown() });
const CodedError = z.object({ code: RpcErrorCode, message: z.string() });

const INTERNAL_MESSAGE = "Something went wrong. The details are in the app's log.";

function failure(code: RpcErrorCode, message: string): RpcEnvelope {
  return { ok: false, error: { code, message } };
}

function isRpcMethod(name: string): name is RpcMethod {
  return Object.hasOwn(rpc, name);
}

function describeIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => `${issue.path.length > 0 ? issue.path.join(".") : "params"}: ${issue.message}`)
    .join("; ");
}

/**
 * Turns whatever a handler threw into an error the UI may show. The engine signals an
 * expected failure by throwing an error with a `code` from the contract; its message was
 * written for the user. Anything else is a bug: the detail goes to the local log only.
 */
function toRpcError(method: RpcMethod, thrown: unknown, logger: Logger): RpcError {
  const coded = CodedError.safeParse(thrown);
  if (coded.success) {
    return coded.data;
  }
  logger.error(`rpc ${method} failed`, thrown);
  return { code: "internal", message: INTERNAL_MESSAGE };
}

export function createRpcDispatcher(
  handlers: RpcHandlers,
  options: RpcDispatcherOptions,
): RpcDispatcher {
  return async (request) => {
    const envelope = RpcRequest.safeParse(request);
    if (!envelope.success) {
      return failure("invalid_params", "Malformed request.");
    }
    const { method, params } = envelope.data;
    if (!isRpcMethod(method)) {
      // A caller bug, not a missing entity: `not_found` is reserved for things the UI can
      // react to, like a thread that no longer exists.
      return failure("invalid_params", `Unknown method "${method}".`);
    }

    const schema = rpc[method];
    const parsed = schema.params.safeParse(params);
    if (!parsed.success) {
      return failure("invalid_params", `Invalid params: ${describeIssues(parsed.error)}`);
    }

    try {
      // `parsed.data` was just validated by the params schema of this very method, but
      // TypeScript cannot correlate `rpc[method]` with `handlers[method]` across the union
      // of methods, so the handler is called through its common shape.
      const handler = handlers[method] as (params: unknown) => unknown;
      const result = await handler(parsed.data);
      if (options.validateResults) {
        const checked = schema.result.safeParse(result);
        if (!checked.success) {
          options.logger.error(
            `CONTRACT VIOLATION: the result of ${method} does not match its schema`,
            describeIssues(checked.error),
          );
        }
      }
      return { ok: true, result };
    } catch (thrown) {
      return { ok: false, error: toRpcError(method, thrown, options.logger) };
    }
  };
}

/** Answers every call with the reason the engine is not running, so the UI can show it. */
export function createFailedDispatcher(reason: string): RpcDispatcher {
  return async () => failure("internal", `Engine failed to start: ${reason}`);
}

export interface RegisterRpcOptions {
  ipcMain: Pick<IpcMain, "handle">;
  /** Resolves once the engine is up (or has failed); calls made earlier simply wait. */
  dispatcher: Promise<RpcDispatcher>;
  policy: OriginPolicy;
  logger: Logger;
}

export function registerRpc(options: RegisterRpcOptions): void {
  options.ipcMain.handle(IPC_RPC_CHANNEL, async (event, request: unknown) => {
    const frame = event.senderFrame;
    const sender =
      frame === null ? null : { origin: frame.origin, isTopLevel: frame.parent === null };
    if (!isTrustedSender(sender, options.policy)) {
      options.logger.warn("rpc call from an untrusted frame rejected", {
        origin: sender?.origin ?? null,
      });
      return failure("internal", "This page may not talk to the engine.");
    }
    const dispatch = await options.dispatcher;
    return dispatch(request);
  });
}

export interface EventTarget {
  isDestroyed(): boolean;
  send(channel: string, payload: unknown): void;
}

/** The listener to pass to `engine.subscribe`: forwards each event to every live window. */
export function createEventFanout(
  targets: () => Iterable<EventTarget>,
): (event: EngineEvent) => void {
  return (event) => {
    for (const target of targets()) {
      if (!target.isDestroyed()) {
        target.send(IPC_EVENT_CHANNEL, event);
      }
    }
  };
}
