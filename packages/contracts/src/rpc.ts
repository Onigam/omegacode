/**
 * The typed request/response API between the UI and the engine.
 *
 * One table, `rpc`, is the single source of truth: the engine implements every method,
 * the transport validates params and results against it at the process boundary, and the
 * UI derives its client types from it. Adding a capability means adding one entry here.
 */
import { z } from "zod";
import {
  AppInfo,
  Attachment,
  GitStatus,
  PendingRequest,
  PermissionMode,
  Project,
  ProjectId,
  ProviderId,
  ProviderInfo,
  ReasoningEffort,
  RequestId,
  RequestResponse,
  Settings,
  TerminalId,
  Thread,
  ThreadId,
  TimelineItem,
  Turn,
} from "./domain.ts";

const none = z.object({});
const nothing = z.null();

/** Everything needed to render a thread from scratch. */
export const ThreadSnapshot = z.object({
  thread: Thread,
  items: z.array(TimelineItem),
  turns: z.array(Turn),
  pendingRequests: z.array(PendingRequest),
  /** Last `seq` included in this snapshot; live events continue from `seq + 1`. */
  seq: z.number().int().nonnegative(),
});
export type ThreadSnapshot = z.infer<typeof ThreadSnapshot>;

export const Bootstrap = z.object({
  app: AppInfo,
  settings: Settings,
  projects: z.array(Project),
  threads: z.array(Thread),
  providers: z.array(ProviderInfo),
});
export type Bootstrap = z.infer<typeof Bootstrap>;

function method<P extends z.ZodType, R extends z.ZodType>(params: P, result: R) {
  return { params, result };
}

export const rpc = {
  /** One call that returns everything the UI needs to paint its first frame. */
  "app.bootstrap": method(none, Bootstrap),
  /** Opens the native folder picker. Null when the user cancels. */
  "app.pickFolder": method(none, z.string().nullable()),
  "app.revealInFinder": method(z.object({ path: z.string() }), nothing),
  "app.openInEditor": method(
    z.object({ path: z.string(), line: z.number().int().positive().optional() }),
    nothing,
  ),

  "settings.update": method(Settings.partial(), Settings),

  "providers.refresh": method(none, z.array(ProviderInfo)),

  "projects.add": method(z.object({ path: z.string() }), Project),
  "projects.rename": method(z.object({ projectId: ProjectId, name: z.string().min(1) }), Project),
  /** Removes the project and its threads from the app. Never touches files on disk. */
  "projects.remove": method(z.object({ projectId: ProjectId }), nothing),

  "threads.create": method(
    z.object({
      projectId: ProjectId,
      provider: ProviderId.optional(),
      model: z.string().nullable().optional(),
      effort: ReasoningEffort.nullable().optional(),
      permissionMode: PermissionMode.optional(),
    }),
    Thread,
  ),
  /** Loads the snapshot and marks the thread read. */
  "threads.open": method(z.object({ threadId: ThreadId }), ThreadSnapshot),
  "threads.update": method(
    z.object({
      threadId: ThreadId,
      title: z.string().min(1).optional(),
      model: z.string().nullable().optional(),
      effort: ReasoningEffort.nullable().optional(),
      permissionMode: PermissionMode.optional(),
      archived: z.boolean().optional(),
    }),
    Thread,
  ),
  "threads.remove": method(z.object({ threadId: ThreadId }), nothing),

  /**
   * Sends a user message. Starts a turn, or — if one is running — queues the message: it
   * starts as the next turn when the running one ends. Interrupting discards the queue.
   */
  "turns.send": method(
    z.object({
      threadId: ThreadId,
      text: z.string(),
      attachments: z.array(Attachment).default([]),
    }),
    nothing,
  ),
  /** Stops the running turn. A no-op when the thread is idle. */
  "turns.interrupt": method(z.object({ threadId: ThreadId }), nothing),

  "requests.respond": method(
    z.object({ requestId: RequestId, response: RequestResponse }),
    nothing,
  ),

  "git.status": method(z.object({ threadId: ThreadId }), GitStatus),
  /** Unified diff of the working tree against HEAD, for one file or for everything. */
  "git.diff": method(z.object({ threadId: ThreadId, path: z.string().optional() }), z.string()),

  /** Fuzzy file search inside the thread's working directory, for @-mentions. */
  "files.search": method(
    z.object({
      threadId: ThreadId,
      query: z.string(),
      limit: z.number().int().positive().max(100),
    }),
    z.array(z.string()),
  ),

  "terminal.open": method(
    z.object({
      threadId: ThreadId,
      cols: z.number().int().positive(),
      rows: z.number().int().positive(),
    }),
    z.object({ terminalId: TerminalId }),
  ),
  "terminal.write": method(z.object({ terminalId: TerminalId, data: z.string() }), nothing),
  "terminal.resize": method(
    z.object({
      terminalId: TerminalId,
      cols: z.number().int().positive(),
      rows: z.number().int().positive(),
    }),
    nothing,
  ),
  "terminal.close": method(z.object({ terminalId: TerminalId }), nothing),
} as const;

export type RpcMethod = keyof typeof rpc;
/** What a caller passes: fields with defaults are optional. */
export type RpcParams<M extends RpcMethod> = z.input<(typeof rpc)[M]["params"]>;
/** What a handler receives after validation: defaults applied. */
export type RpcParsedParams<M extends RpcMethod> = z.output<(typeof rpc)[M]["params"]>;
export type RpcResult<M extends RpcMethod> = z.output<(typeof rpc)[M]["result"]>;

/** The engine implements this; the transport dispatches into it. */
export type RpcHandlers = {
  [M in RpcMethod]: (params: RpcParsedParams<M>) => Promise<RpcResult<M>> | RpcResult<M>;
};

/**
 * Errors cross the process boundary as data, never as thrown exceptions with stacks.
 * `code` lets the UI react; `message` is safe to show to the user.
 */
export const RpcErrorCode = z.enum([
  "invalid_params",
  "not_found",
  "conflict",
  "provider_unavailable",
  "internal",
]);
export type RpcErrorCode = z.infer<typeof RpcErrorCode>;

export const RpcError = z.object({ code: RpcErrorCode, message: z.string() });
export type RpcError = z.infer<typeof RpcError>;

export const RpcEnvelope = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), result: z.unknown() }),
  z.object({ ok: z.literal(false), error: RpcError }),
]);
export type RpcEnvelope = z.infer<typeof RpcEnvelope>;

/** IPC channel names. The preload script exposes exactly these two, nothing else. */
export const IPC_RPC_CHANNEL = "omega:rpc";
export const IPC_EVENT_CHANNEL = "omega:event";

/**
 * The object the preload script exposes as `window.omega`. The renderer wraps it in a typed
 * client; in a plain browser (UI development, tests) a mock implements the same shape.
 */
export interface OmegaBridge {
  invoke(method: string, params: unknown): Promise<RpcEnvelope>;
  /** Subscribes to engine events. Returns an unsubscribe function. */
  onEvent(listener: (event: unknown) => void): () => void;
}
