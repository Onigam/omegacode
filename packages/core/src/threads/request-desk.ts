/**
 * The requests on which a thread's agent is blocked: approvals, questions, plans. They live
 * in memory only — a request cannot outlive its turn, and a turn cannot outlive the app.
 */
import type {
  ItemId,
  PendingRequest,
  PermissionMode,
  RequestId,
  RequestResponse,
  ThreadId,
  TurnId,
} from "@omegacode/contracts";
import type { Clock } from "../deps.ts";
import { EngineError } from "../errors.ts";
import type { IdFactory } from "../ids.ts";
import type { ProviderRequest, ProviderResponse, ProviderSession } from "../providers/port.ts";
import { toPendingRequest } from "./requests.ts";
import type { ThreadEmitter } from "./thread-events.ts";
import type { ThreadWriter } from "./thread-writer.ts";

export interface RequestDeskDeps {
  threadId: ThreadId;
  events: ThreadEmitter;
  threads: ThreadWriter;
  ids: IdFactory;
  clock: Clock;
  /** While a turn runs, closing the last request puts the thread back to `running`. */
  turnIsActive: () => boolean;
}

/** The mode a thread in plan mode continues in when its plan is approved without a choice. */
export const MODE_AFTER_PLAN: PermissionMode = "ask";

interface OpenRequest {
  request: PendingRequest;
  /** The adapter's name for the request. */
  key: string;
  /** True while the adapter is taking the answer, so a double click cannot answer twice. */
  responding: boolean;
}

export class RequestDesk {
  private readonly deps: RequestDeskDeps;
  private readonly open = new Map<RequestId, OpenRequest>();

  constructor(deps: RequestDeskDeps) {
    this.deps = deps;
  }

  pending(): PendingRequest[] {
    return [...this.open.values()].map((entry) => entry.request);
  }

  has(requestId: RequestId): boolean {
    return this.open.has(requestId);
  }

  /** Records a request of the running turn and marks the thread as waiting for the user. */
  announce(key: string, request: ProviderRequest, turnId: TurnId, itemId: ItemId | null): void {
    // A provider may announce the same request twice; it is still one request.
    for (const entry of this.open.values()) if (entry.key === key) return;
    const { threadId, events, threads, ids, clock } = this.deps;
    const pending = toPendingRequest(request, {
      id: ids.request(),
      threadId,
      turnId,
      itemId,
      createdAt: clock.now(),
    });
    this.open.set(pending.id, { request: pending, key, responding: false });
    events.emit({ type: "request.opened", request: pending });
    threads.patch(threadId, { status: "awaiting_input" });
  }

  /** The provider took the request back before the user answered. */
  withdraw(key: string): void {
    for (const [requestId, entry] of this.open) {
      if (entry.key === key) this.close(requestId, "cancelled");
    }
  }

  /** The turn is over: nothing can be answered any more. */
  cancelAll(): void {
    for (const requestId of [...this.open.keys()]) this.close(requestId, "cancelled");
  }

  /**
   * Hands the user's answer to the agent. The request closes only once the adapter has taken
   * it; if that fails the request stays open and the user can answer again.
   */
  async respond(
    session: ProviderSession | null,
    requestId: RequestId,
    response: RequestResponse,
  ): Promise<void> {
    const entry = this.open.get(requestId);
    if (!entry || !session) throw new EngineError("not_found", "This request is no longer open.");
    if (entry.request.kind !== response.kind) {
      throw new EngineError("invalid_params", "The response does not match the request.");
    }
    if (entry.responding) throw new EngineError("conflict", "This request is being answered.");
    const resolved = this.resolve(response);
    entry.responding = true;
    try {
      await session.respond(entry.key, resolved);
    } finally {
      entry.responding = false;
    }
    // The turn may have ended while the adapter took the answer; the request is then closed.
    if (this.open.get(requestId) !== entry) return;
    if (resolved.kind === "plan" && resolved.approved) {
      // The adapter switched the live session as part of the answer; the same mode goes on
      // the thread, so the UI and the next session agree with it.
      const { threads, threadId } = this.deps;
      threads.patch(threadId, { permissionMode: resolved.continueIn }, { touch: true });
    }
    this.close(requestId, "answered");
  }

  /**
   * The answer as the adapter gets it, with the one default there is filled in here and
   * nowhere else: the mode an approved plan continues in. A mode the user picked stands.
   * With none picked, a thread in plan mode goes back to asking, the cautious choice, and
   * any other thread (the agent planned on its own) keeps the mode it is in.
   */
  private resolve(response: RequestResponse): ProviderResponse {
    if (response.kind !== "plan") return response;
    if (!response.approved) return { ...response, approved: false, continueIn: null };
    const current = this.deps.threads.require(this.deps.threadId).permissionMode;
    const continueIn = response.continueIn ?? (current === "plan" ? MODE_AFTER_PLAN : current);
    return { ...response, approved: true, continueIn };
  }

  private close(requestId: RequestId, outcome: "answered" | "cancelled"): void {
    if (!this.open.delete(requestId)) return;
    this.deps.events.emit({ type: "request.closed", requestId, outcome });
    // Back to running once the agent is no longer blocked on anything.
    if (this.open.size === 0 && this.deps.turnIsActive()) {
      this.deps.threads.patch(this.deps.threadId, { status: "running" });
    }
  }
}
