import type { TimelineItem } from "@omegacode/contracts";
import { assertNever } from "../assert-never.ts";
import type { Clock } from "../deps.ts";
import type { IdFactory } from "../ids.ts";
import type { Logger } from "../logger.ts";
import type { Store } from "../store/store.ts";
import { INTERRUPTED_TOOL_ERROR } from "./timeline.ts";

function settle(item: TimelineItem, now: number): TimelineItem {
  switch (item.kind) {
    case "assistant_message":
    case "reasoning":
      return { ...item, streaming: false };
    case "tool_call":
      return item.status === "running"
        ? { ...item, status: "failed", error: INTERRUPTED_TOOL_ERROR, completedAt: now }
        : item;
    case "user_message":
    case "notice":
      return item;
    default:
      return assertNever(item);
  }
}

export const RECOVERED_TURN_TEXT = "This turn was interrupted when the app closed.";

/**
 * Repairs what a quit or crash in the middle of a turn left behind. No agent process survives
 * the app, so at start nothing can be running: such turns become `interrupted`, their
 * half-written items are settled, and their threads go back to `idle`. Each such turn gets a
 * notice at its end, so that the timeline says why it stops where it does.
 */
export function recoverInterruptedWork(deps: {
  store: Store;
  clock: Clock;
  ids: IdFactory;
  log: Logger;
}): void {
  const { store, clock, ids, log } = deps;
  const turns = store.turns.listRunning();
  const threads = store.threads.listInProgress();
  if (turns.length === 0 && threads.length === 0) return;

  const now = clock.now();
  const threadIds = new Set([...turns.map((turn) => turn.threadId), ...threads.map((t) => t.id)]);
  store.transaction(() => {
    for (const turn of turns) {
      store.turns.update({ ...turn, status: "interrupted", completedAt: now });
    }
    for (const threadId of threadIds) {
      for (const item of store.items.listUnsettled(threadId)) {
        store.items.update(settle(item, now));
      }
    }
    // After the items are settled, so that the notice is the last thing in its turn.
    for (const turn of turns) {
      store.items.insert({
        id: ids.item(),
        threadId: turn.threadId,
        turnId: turn.id,
        position: store.threads.takePosition(turn.threadId),
        createdAt: now,
        kind: "notice",
        level: "info",
        code: "interrupted",
        text: RECOVERED_TURN_TEXT,
      });
    }
    for (const thread of threads) store.threads.update({ ...thread, status: "idle" });
  });
  log.info("recovered interrupted work", { turns: turns.length, threads: threadIds.size });
}
