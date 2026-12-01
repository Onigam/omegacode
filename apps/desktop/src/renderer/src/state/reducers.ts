/**
 * Pure reducers for the UI's cache of engine state. The engine owns the truth; these only
 * fold its snapshots and events into plain data. No I/O, no clocks, no store access.
 */
import {
  type AppEvent,
  type AppInfo,
  appendCapped,
  type Bootstrap,
  DEFAULT_SETTINGS,
  type PendingRequest,
  type Project,
  type ProviderInfo,
  type Settings,
  type Thread,
  type ThreadEvent,
  type ThreadSnapshot,
  type TimelineItem,
  type ToolCallPatch,
  type ToolDetail,
  type Turn,
} from "@omegacode/contracts";

/**
 * One thread's timeline as the UI knows it.
 * - `loading`: no snapshot yet; events are buffered.
 * - `ready`: `seq` is the last event applied.
 * - `stale`: an event was missed. The effect layer reloads the snapshot; events are buffered
 *   until it arrives, and the old content stays on screen meanwhile.
 */
export interface ThreadCache {
  status: "loading" | "ready" | "stale";
  seq: number;
  /** Sorted by `position`. */
  items: readonly TimelineItem[];
  turns: readonly Turn[];
  pendingRequests: readonly PendingRequest[];
  /** The most recent plan proposal seen, kept after its request closes (for the Plan tab). */
  latestPlan: string | null;
  buffered: readonly ThreadEvent[];
}

export interface EngineState {
  app: AppInfo | null;
  settings: Settings;
  projects: Readonly<Record<string, Project>>;
  threads: Readonly<Record<string, Thread>>;
  providers: readonly ProviderInfo[];
  caches: Readonly<Record<string, ThreadCache>>;
}

export const initialEngineState: EngineState = {
  app: null,
  settings: DEFAULT_SETTINGS,
  projects: {},
  threads: {},
  providers: [],
  caches: {},
};

export const loadingThreadCache: ThreadCache = {
  status: "loading",
  seq: 0,
  items: [],
  turns: [],
  pendingRequests: [],
  latestPlan: null,
  buffered: [],
};

function indexById<T extends { id: string }>(values: readonly T[]): Record<string, T> {
  const record: Record<string, T> = {};
  for (const value of values) record[value.id] = value;
  return record;
}

function omitKey<T>(record: Readonly<Record<string, T>>, key: string): Record<string, T> {
  const { [key]: _removed, ...rest } = record;
  return rest;
}

export function applyBootstrap(state: EngineState, bootstrap: Bootstrap): EngineState {
  return {
    ...state,
    app: bootstrap.app,
    settings: bootstrap.settings,
    projects: indexById(bootstrap.projects),
    threads: indexById(bootstrap.threads),
    providers: bootstrap.providers,
  };
}

export function applyAppEvent(state: EngineState, event: AppEvent): EngineState {
  switch (event.type) {
    case "project.upserted":
      return { ...state, projects: { ...state.projects, [event.project.id]: event.project } };
    case "project.removed":
      return { ...state, projects: omitKey(state.projects, event.projectId) };
    case "thread.upserted":
      return { ...state, threads: { ...state.threads, [event.thread.id]: event.thread } };
    case "thread.removed":
      return {
        ...state,
        threads: omitKey(state.threads, event.threadId),
        caches: omitKey(state.caches, event.threadId),
      };
    case "providers.changed":
      return { ...state, providers: event.providers };
    case "settings.changed":
      return { ...state, settings: event.settings };
    // Terminal output goes straight to the terminal emulator; it is not UI state.
    case "terminal.data":
    case "terminal.exited":
      return state;
    default:
      return assertNever(event);
  }
}

function latestPlanOf(requests: readonly PendingRequest[], fallback: string | null): string | null {
  for (let index = requests.length - 1; index >= 0; index -= 1) {
    const request = requests[index];
    if (request?.kind === "plan") return request.plan;
  }
  return fallback;
}

/**
 * Replaces the cache with an authoritative snapshot, then replays the events that arrived
 * while it was being fetched and are newer than it.
 */
export function applyThreadSnapshot(
  previous: ThreadCache | undefined,
  snapshot: ThreadSnapshot,
): ThreadCache {
  let cache: ThreadCache = {
    status: "ready",
    seq: snapshot.seq,
    items: [...snapshot.items].sort((a, b) => a.position - b.position),
    turns: snapshot.turns,
    pendingRequests: snapshot.pendingRequests,
    latestPlan: latestPlanOf(snapshot.pendingRequests, previous?.latestPlan ?? null),
    buffered: [],
  };
  const pending = [...(previous?.buffered ?? [])].sort((a, b) => a.seq - b.seq);
  for (const event of pending) cache = applyThreadEvent(cache, event);
  return cache;
}

/**
 * Folds one thread event into the cache. Events carry a per-thread `seq` that rises by one:
 * an older event is already part of the snapshot and is ignored; a jump means one was lost,
 * so the cache turns `stale` and waits for a fresh snapshot rather than guessing.
 */
export function applyThreadEvent(cache: ThreadCache, event: ThreadEvent): ThreadCache {
  if (cache.status !== "ready") return { ...cache, buffered: [...cache.buffered, event] };
  if (event.seq <= cache.seq) return cache;
  if (event.seq !== cache.seq + 1) return { ...cache, status: "stale", buffered: [event] };

  const next = reduceThreadEvent(cache, event);
  // An event about an item this cache has never seen means the cache is wrong.
  if (next === null) return { ...cache, status: "stale", buffered: [event] };
  return { ...next, seq: event.seq };
}

function reduceThreadEvent(cache: ThreadCache, event: ThreadEvent): ThreadCache | null {
  switch (event.type) {
    case "turn.started":
    case "turn.finished":
      return { ...cache, turns: upsertById(cache.turns, event.turn) };
    case "item.added":
      return { ...cache, items: insertItem(cache.items, event.item) };
    case "item.text_delta":
      return updateItem(cache, event.itemId, (item) =>
        item.kind === "assistant_message" || item.kind === "reasoning"
          ? { ...item, text: item.text + event.delta }
          : item,
      );
    case "item.text_done":
      return updateItem(cache, event.itemId, (item) =>
        item.kind === "assistant_message" || item.kind === "reasoning"
          ? { ...item, text: event.text, streaming: false }
          : item,
      );
    case "item.output_delta":
      return updateItem(cache, event.itemId, (item) =>
        item.kind === "tool_call" && item.detail.type === "command"
          ? { ...item, detail: appendOutput(item.detail, event.delta) }
          : item,
      );
    case "item.tool_updated":
      return updateItem(cache, event.itemId, (item) =>
        item.kind === "tool_call" ? patchToolCall(item, event.patch) : item,
      );
    case "request.opened":
      return {
        ...cache,
        pendingRequests: upsertById(cache.pendingRequests, event.request),
        latestPlan: event.request.kind === "plan" ? event.request.plan : cache.latestPlan,
      };
    case "request.closed":
      return {
        ...cache,
        pendingRequests: cache.pendingRequests.filter((request) => request.id !== event.requestId),
      };
    default:
      return assertNever(event);
  }
}

type ToolCall = Extract<TimelineItem, { kind: "tool_call" }>;

function patchToolCall(item: ToolCall, patch: ToolCallPatch): ToolCall {
  return {
    ...item,
    status: patch.status ?? item.status,
    detail: patch.detail ? mergeDetail(item.detail, patch.detail) : item.detail,
    error: patch.error === undefined ? item.error : patch.error,
    completedAt: patch.completedAt === undefined ? item.completedAt : patch.completedAt,
  };
}

type CommandDetail = Extract<ToolDetail, { type: "command" }>;

/** Applies the engine's own bound, so the cache holds exactly the text the engine keeps. */
function appendOutput(detail: CommandDetail, delta: string): CommandDetail {
  const capped = appendCapped(detail.output, delta);
  return {
    ...detail,
    output: capped.output,
    outputTruncated: detail.outputTruncated || capped.truncated,
  };
}

/**
 * The engine leaves command output out of a patch when the deltas already delivered it:
 * an empty `output` means "unchanged", never "cleared".
 */
function mergeDetail(current: ToolDetail, patched: ToolDetail): ToolDetail {
  return patched.type === "command" && patched.output === "" && current.type === "command"
    ? { ...patched, output: current.output }
    : patched;
}

function upsertById<T extends { id: string }>(values: readonly T[], value: T): T[] {
  const index = values.findIndex((existing) => existing.id === value.id);
  if (index < 0) return [...values, value];
  const copy = [...values];
  copy[index] = value;
  return copy;
}

function insertItem(items: readonly TimelineItem[], item: TimelineItem): TimelineItem[] {
  const existing = items.findIndex((candidate) => candidate.id === item.id);
  if (existing >= 0) {
    const copy = [...items];
    copy[existing] = item;
    return copy;
  }
  const last = items.at(-1);
  if (!last || last.position < item.position) return [...items, item];
  const index = items.findIndex((candidate) => candidate.position > item.position);
  return [...items.slice(0, index), item, ...items.slice(index)];
}

function updateItem(
  cache: ThreadCache,
  itemId: string,
  update: (item: TimelineItem) => TimelineItem,
): ThreadCache | null {
  // Streaming touches the newest items, so search from the end.
  for (let index = cache.items.length - 1; index >= 0; index -= 1) {
    const item = cache.items[index];
    if (item?.id !== itemId) continue;
    const copy = [...cache.items];
    copy[index] = update(item);
    return { ...cache, items: copy };
  }
  return null;
}

export function assertNever(value: never): never {
  throw new Error(`Unhandled variant: ${JSON.stringify(value)}`);
}
