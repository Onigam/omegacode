/**
 * The provider port: the only thing the engine knows about an agent backend.
 *
 * An adapter translates one agent CLI's protocol into `ProviderEvent`s and back. It holds no
 * persistent state and knows nothing about the database, the UI or other providers. The
 * engine (ThreadRuntime) owns ids, ordering, persistence, coalescing and the message queue.
 *
 * Keys: adapters identify things with their own stable strings (`key`), derived from the
 * provider's native ids. The engine maps keys to `ItemId`s. The same key must always refer
 * to the same logical item within a session, so that replayed or duplicated provider
 * messages update an item instead of creating a second one.
 */
import type {
  Attachment,
  PermissionMode,
  ProviderId,
  ProviderInfo,
  Question,
  ReasoningEffort,
  RequestResponse,
  TokenUsage,
  ToolCallStatus,
  ToolDetail,
} from "@omegacode/contracts";
import type { Logger } from "../logger.ts";

export interface ProviderAdapter {
  readonly id: ProviderId;
  /**
   * Finds the binary and reports version, sign-in state and models. Must not throw and must
   * not send a prompt to the model: problems are described in `ProviderInfo.problem`.
   */
  probe(options: ProbeOptions): Promise<ProviderInfo>;
  /** Opens a session bound to one thread. Cheap: the agent process may start lazily. */
  openSession(options: SessionOptions): ProviderSession;
}

export interface ProbeOptions {
  /** User-configured binary path; null means "find it on PATH". */
  binaryPath: string | null;
  env: Record<string, string>;
}

export interface SessionConfig {
  model: string | null;
  effort: ReasoningEffort | null;
  permissionMode: PermissionMode;
}

export interface SessionOptions extends SessionConfig {
  cwd: string;
  binaryPath: string | null;
  /** Environment for the agent process, already including any telemetry opt-outs. */
  env: Record<string, string>;
  /** Opaque value from an earlier `session.cursor` event; null starts a new conversation. */
  resumeCursor: string | null;
  /** Called for every event, in order. Must not be called after `close()` resolves. */
  emit: (event: ProviderEvent) => void;
}

export interface TurnInput {
  text: string;
  attachments: readonly Attachment[];
}

export interface ProviderSession {
  /**
   * Starts a turn. The engine calls this only while no turn is running; it queues user
   * messages itself. Resolves once the message is handed to the agent; the turn's outcome
   * arrives as a `turn.finished` event. Rejects only if the turn could not start at all.
   */
  startTurn(input: TurnInput): Promise<void>;
  /** Asks the running turn to stop. A `turn.finished` event with `interrupted` follows. */
  interrupt(): Promise<void>;
  /** Answers a request previously announced with `request.opened`. */
  respond(requestKey: string, response: RequestResponse): Promise<void>;
  /** Applies new settings to the live session, restarting the agent only if it has to. */
  configure(config: SessionConfig): Promise<void>;
  /** Stops the agent process and releases everything. Idempotent. */
  close(): Promise<void>;
}

export type ProviderRequest =
  | {
      kind: "approval";
      /** Key of the tool call this is about, when it was already announced. */
      toolKey: string | null;
      toolName: string;
      detail: ToolDetail;
      reason: string | null;
      /** What "always allow" would cover, in words; null when it cannot be offered. */
      alwaysAllowScope: string | null;
    }
  | { kind: "question"; toolKey: string | null; questions: Question[] }
  | { kind: "plan"; toolKey: string | null; plan: string };

export type TurnOutcome =
  | { status: "completed" }
  | { status: "interrupted" }
  | {
      status: "failed";
      /** Message safe to show to the user. */
      error: string;
      cause: "auth_required" | "rate_limited" | "context_full" | "provider_error";
    };

export type ProviderEvent =
  /** The conversation can now be resumed with this cursor. Persist the latest one. */
  | { type: "session.cursor"; cursor: string }
  /** Streamed text. The first delta for a key creates the item. */
  | { type: "text.delta"; key: string; channel: "assistant" | "reasoning"; delta: string }
  /** Final text for a key. May arrive without any prior delta (non-streamed message). */
  | { type: "text.done"; key: string; channel: "assistant" | "reasoning"; text: string }
  | {
      type: "tool.started";
      key: string;
      toolName: string;
      detail: ToolDetail;
      /** Key of the sub-agent tool call this one runs inside, if any. */
      parentKey: string | null;
    }
  /** Appends to the output of a running `command` tool call. */
  | { type: "tool.output"; key: string; delta: string }
  | {
      type: "tool.updated";
      key: string;
      status?: ToolCallStatus;
      detail?: ToolDetail;
      error?: string | null;
    }
  | { type: "request.opened"; requestKey: string; request: ProviderRequest }
  /** The provider withdrew a request before the user answered. */
  | { type: "request.withdrawn"; requestKey: string }
  | {
      type: "notice";
      level: "info" | "warning" | "error";
      code: "provider_error" | "auth_required" | "context_compacted" | "rate_limited" | "generic";
      text: string;
    }
  | { type: "usage"; usage: TokenUsage }
  | { type: "turn.finished"; outcome: TurnOutcome; usage: TokenUsage | null }
  /**
   * The agent process is gone and the session can no longer be used. If a turn was running
   * the adapter emits `turn.finished` (failed) first.
   */
  | { type: "session.closed"; error: string | null };

export interface ProviderAdapterDeps {
  log: Logger;
}
