/**
 * `window.omega`: the two channels of the contract and nothing else.
 */
import type {
  IPC_EVENT_CHANNEL as ContractEventChannel,
  IPC_RPC_CHANNEL as ContractRpcChannel,
  OmegaBridge,
} from "@omegacode/contracts";

// Typed copies of the contract's channel names. Importing the values would bundle zod and
// every schema into the sandboxed preload script; the literal types make the compiler
// reject these lines the moment the contract's names change.
const RPC_CHANNEL: typeof ContractRpcChannel = "omega:rpc";
const EVENT_CHANNEL: typeof ContractEventChannel = "omega:event";

/** The slice of Electron's `ipcRenderer` the bridge uses. */
export interface BridgeIpc {
  invoke(channel: string, payload: unknown): Promise<unknown>;
  on(channel: string, listener: (event: unknown, payload: unknown) => void): unknown;
  removeListener(channel: string, listener: (event: unknown, payload: unknown) => void): unknown;
}

export function createBridge(ipc: BridgeIpc): OmegaBridge {
  return {
    // The main process always answers with an RpcEnvelope (see main/rpc.ts); the renderer's
    // client validates it, so the shape is asserted here rather than parsed twice.
    invoke: (method, params) =>
      ipc.invoke(RPC_CHANNEL, { method, params }) as ReturnType<OmegaBridge["invoke"]>,
    onEvent(listener) {
      // The page never sees the IPC event object, only the payload.
      const forward = (_event: unknown, payload: unknown): void => listener(payload);
      ipc.on(EVENT_CHANNEL, forward);
      return () => {
        ipc.removeListener(EVENT_CHANNEL, forward);
      };
    },
  };
}
