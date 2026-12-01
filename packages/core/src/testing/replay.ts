/**
 * A minimal UI cache: what the renderer does with a snapshot and the events after it.
 * Tests replay the engine's events through it and compare with a fresh snapshot — if the two
 * differ, a real UI would be showing something the engine does not hold.
 */
import type {
  EngineEvent,
  ThreadEvent,
  ThreadSnapshot,
  TimelineItem,
  ToolDetail,
} from "@omegacode/contracts";
import { isThreadEvent } from "@omegacode/contracts";
import { assertNever } from "../assert-never.ts";
import { appendCapped } from "../threads/output-cap.ts";

function updateItem(
  snapshot: ThreadSnapshot,
  itemId: string,
  update: (item: TimelineItem) => TimelineItem,
): TimelineItem[] {
  if (!snapshot.items.some((item) => item.id === itemId)) {
    throw new Error(`Event for an item that was never added: ${itemId}`);
  }
  return snapshot.items.map((item) => (item.id === itemId ? update(item) : item));
}

type CommandDetail = Extract<ToolDetail, { type: "command" }>;

/**
 * Output deltas are complete, but the item keeps only a bounded tail. A cache that applies
 * the same bound holds exactly what the engine holds, at every moment.
 */
function appendOutput(detail: CommandDetail, delta: string): CommandDetail {
  const capped = appendCapped(detail.output, delta);
  return {
    ...detail,
    output: capped.output,
    outputTruncated: detail.outputTruncated || capped.truncated,
  };
}

/**
 * A patch leaves command output out when the cache already has it from the deltas: an empty
 * `output` means "unchanged", never "cleared" (the engine never blanks output it has kept).
 */
function patchedDetail(current: ToolDetail, patched: ToolDetail): ToolDetail {
  return patched.type === "command" && patched.output === "" && current.type === "command"
    ? { ...patched, output: current.output }
    : patched;
}

function applyThreadEvent(snapshot: ThreadSnapshot, event: ThreadEvent): ThreadSnapshot {
  if (event.seq !== snapshot.seq + 1) {
    throw new Error(`Sequence gap: at ${snapshot.seq}, received ${event.seq} (${event.type})`);
  }
  const next = { ...snapshot, seq: event.seq };
  switch (event.type) {
    case "turn.started":
      return { ...next, turns: [...next.turns, event.turn] };
    case "turn.finished":
      return {
        ...next,
        turns: next.turns.map((turn) => (turn.id === event.turn.id ? event.turn : turn)),
      };
    case "item.added":
      return { ...next, items: [...next.items, event.item] };
    case "item.text_delta":
      return {
        ...next,
        items: updateItem(next, event.itemId, (item) =>
          item.kind === "assistant_message" || item.kind === "reasoning"
            ? { ...item, text: item.text + event.delta }
            : item,
        ),
      };
    case "item.text_done":
      return {
        ...next,
        items: updateItem(next, event.itemId, (item) =>
          item.kind === "assistant_message" || item.kind === "reasoning"
            ? { ...item, text: event.text, streaming: false }
            : item,
        ),
      };
    case "item.output_delta":
      return {
        ...next,
        items: updateItem(next, event.itemId, (item) =>
          item.kind === "tool_call" && item.detail.type === "command"
            ? { ...item, detail: appendOutput(item.detail, event.delta) }
            : item,
        ),
      };
    case "item.tool_updated":
      return {
        ...next,
        items: updateItem(next, event.itemId, (item) => {
          if (item.kind !== "tool_call") return item;
          const { status, detail, error, completedAt } = event.patch;
          return {
            ...item,
            status: status ?? item.status,
            detail: detail === undefined ? item.detail : patchedDetail(item.detail, detail),
            error: error === undefined ? item.error : error,
            completedAt: completedAt === undefined ? item.completedAt : completedAt,
          };
        }),
      };
    case "request.opened":
      return { ...next, pendingRequests: [...next.pendingRequests, event.request] };
    case "request.closed":
      return {
        ...next,
        pendingRequests: next.pendingRequests.filter((request) => request.id !== event.requestId),
      };
    default:
      return assertNever(event);
  }
}

/** Applies one engine event to a thread's cached snapshot. Other threads' events are ignored. */
export function applyEvent(snapshot: ThreadSnapshot, event: EngineEvent): ThreadSnapshot {
  if (isThreadEvent(event)) {
    return event.threadId === snapshot.thread.id ? applyThreadEvent(snapshot, event) : snapshot;
  }
  if (event.type === "thread.upserted" && event.thread.id === snapshot.thread.id) {
    return { ...snapshot, thread: event.thread };
  }
  return snapshot;
}
