/**
 * Typed client over `window.omega`, the only door between the UI and the engine.
 * Everything that crosses it is validated here, so the rest of the renderer trusts its types.
 */
import {
  EngineEvent,
  type OmegaBridge,
  RpcEnvelope,
  type RpcErrorCode,
  type RpcMethod,
  type RpcParams,
  type RpcResult,
  rpc,
} from "@omegacode/contracts";

declare global {
  interface Window {
    /** Set by the preload script in Electron; installed by the mock in a plain browser. */
    omega?: OmegaBridge;
  }
}

/** A failed RPC call. `message` is safe to show to the user. */
export class RpcCallError extends Error {
  readonly code: RpcErrorCode;

  constructor(code: RpcErrorCode, message: string) {
    super(message);
    this.name = "RpcCallError";
    this.code = code;
  }
}

function requireBridge(): OmegaBridge {
  const bridge = window.omega;
  if (!bridge) throw new RpcCallError("internal", "The engine is not connected.");
  return bridge;
}

async function call<M extends RpcMethod>(method: M, params: RpcParams<M>): Promise<RpcResult<M>> {
  let raw: unknown;
  try {
    raw = await requireBridge().invoke(method, params);
  } catch (error) {
    if (error instanceof RpcCallError) throw error;
    throw new RpcCallError("internal", error instanceof Error ? error.message : String(error));
  }
  const envelope = RpcEnvelope.safeParse(raw);
  if (!envelope.success) {
    throw new RpcCallError("internal", `The engine sent an unreadable reply to ${method}.`);
  }
  if (!envelope.data.ok) {
    throw new RpcCallError(envelope.data.error.code, envelope.data.error.message);
  }
  const result = rpc[method].result.safeParse(envelope.data.result);
  if (!result.success) {
    throw new RpcCallError("internal", `The engine sent an unexpected result for ${method}.`);
  }
  // Validated against the schema for exactly this method; TypeScript cannot follow the
  // generic lookup through the table, so the cast states what the parse just proved.
  return result.data as RpcResult<M>;
}

/** Subscribes to engine events. Invalid payloads are dropped, never thrown into the UI. */
function subscribe(listener: (event: EngineEvent) => void): () => void {
  return requireBridge().onEvent((payload) => {
    const parsed = EngineEvent.safeParse(payload);
    if (!parsed.success) {
      console.warn("Dropped an engine event that does not match the contract.", parsed.error);
      return;
    }
    listener(parsed.data);
  });
}

export const api = { call, subscribe };

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}
