import type { RpcErrorCode } from "@omegacode/contracts";

/**
 * An expected failure the UI can act on. The RPC transport turns it into an `RpcError`
 * with the same `code` and `message`; anything else thrown is reported as `internal`.
 */
export class EngineError extends Error {
  readonly code: RpcErrorCode;

  constructor(code: RpcErrorCode, message: string) {
    super(message);
    this.name = "EngineError";
    this.code = code;
  }
}
