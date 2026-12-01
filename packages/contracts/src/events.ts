/**
 * Events pushed from the engine to the UI.
 *
 * The engine owns the truth and persists it. The UI holds a cache: it loads a snapshot
 * through RPC, then applies these events. Thread-scoped events carry a per-thread `seq`
 * that increases by exactly one; if the UI sees a gap it reloads the thread snapshot
 * instead of trying to repair its cache.
 */
import { z } from "zod";
import {
  ItemId,
  PendingRequest,
  Project,
  ProjectId,
  ProviderInfo,
  RequestId,
  Settings,
  TerminalId,
  Thread,
  ThreadId,
  TimelineItem,
  ToolCallStatus,
  ToolDetail,
  Turn,
} from "./domain.ts";

/** Fields of a tool call that may change after it is first shown. */
export const ToolCallPatch = z.object({
  status: ToolCallStatus.optional(),
  detail: ToolDetail.optional(),
  error: z.string().nullable().optional(),
  completedAt: z.number().int().nullable().optional(),
});
export type ToolCallPatch = z.infer<typeof ToolCallPatch>;

const threadScoped = { threadId: ThreadId, seq: z.number().int().positive() };

export const ThreadEvent = z.discriminatedUnion("type", [
  z.object({ ...threadScoped, type: z.literal("turn.started"), turn: Turn }),
  z.object({ ...threadScoped, type: z.literal("turn.finished"), turn: Turn }),
  z.object({ ...threadScoped, type: z.literal("item.added"), item: TimelineItem }),
  /**
   * Appends text to an assistant message or reasoning item. The engine coalesces provider
   * deltas (roughly one event per animation frame per item), so the UI can apply each one.
   */
  z.object({
    ...threadScoped,
    type: z.literal("item.text_delta"),
    itemId: ItemId,
    delta: z.string(),
  }),
  /** Marks a streaming assistant or reasoning item as final, with its authoritative text. */
  z.object({
    ...threadScoped,
    type: z.literal("item.text_done"),
    itemId: ItemId,
    text: z.string(),
  }),
  /** Appends output to a running `command` tool call. */
  z.object({
    ...threadScoped,
    type: z.literal("item.output_delta"),
    itemId: ItemId,
    delta: z.string(),
  }),
  z.object({
    ...threadScoped,
    type: z.literal("item.tool_updated"),
    itemId: ItemId,
    patch: ToolCallPatch,
  }),
  z.object({ ...threadScoped, type: z.literal("request.opened"), request: PendingRequest }),
  z.object({
    ...threadScoped,
    type: z.literal("request.closed"),
    requestId: RequestId,
    /** `cancelled` when the turn ended before the user answered. */
    outcome: z.enum(["answered", "cancelled"]),
  }),
]);
export type ThreadEvent = z.infer<typeof ThreadEvent>;

/** Events that are not tied to one thread's timeline. */
export const AppEvent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("project.upserted"), project: Project }),
  z.object({ type: z.literal("project.removed"), projectId: ProjectId }),
  /** Any change to a thread's summary: title, status, unread, model, mode… */
  z.object({ type: z.literal("thread.upserted"), thread: Thread }),
  z.object({ type: z.literal("thread.removed"), threadId: ThreadId }),
  z.object({ type: z.literal("providers.changed"), providers: z.array(ProviderInfo) }),
  z.object({ type: z.literal("settings.changed"), settings: Settings }),
  z.object({ type: z.literal("terminal.data"), terminalId: TerminalId, data: z.string() }),
  z.object({
    type: z.literal("terminal.exited"),
    terminalId: TerminalId,
    exitCode: z.number().int().nullable(),
  }),
]);
export type AppEvent = z.infer<typeof AppEvent>;

export const EngineEvent = z.union([ThreadEvent, AppEvent]);
export type EngineEvent = z.infer<typeof EngineEvent>;

export function isThreadEvent(event: EngineEvent): event is ThreadEvent {
  return "seq" in event;
}
