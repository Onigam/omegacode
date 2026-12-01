import type {
  ItemId,
  PendingRequest,
  RequestId,
  ThreadId,
  Timestamp,
  TurnId,
} from "@omegacode/contracts";
import { assertNever } from "../assert-never.ts";
import type { ProviderRequest } from "../providers/port.ts";

export interface RequestContext {
  id: RequestId;
  threadId: ThreadId;
  turnId: TurnId;
  /** The timeline tool call the request is about, when it was announced. */
  itemId: ItemId | null;
  createdAt: Timestamp;
}

/** The contract's view of a provider request: the same content, with engine identifiers. */
export function toPendingRequest(
  request: ProviderRequest,
  context: RequestContext,
): PendingRequest {
  switch (request.kind) {
    case "approval":
      return {
        ...context,
        kind: "approval",
        toolName: request.toolName,
        detail: request.detail,
        reason: request.reason,
        alwaysAllowScope: request.alwaysAllowScope,
      };
    case "question":
      return { ...context, kind: "question", questions: request.questions };
    case "plan":
      return { ...context, kind: "plan", plan: request.plan };
    default:
      return assertNever(request);
  }
}
