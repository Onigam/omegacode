import type { TimelineItem } from "@omegacode/contracts";
import { assertNever } from "../assert-never.ts";
import type { Clock } from "../deps.ts";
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

/**
 * Repairs what a quit or crash in the middle of a turn left behind. No agent process survives
 * the app, so at start nothing can be running: such turns become `interrupted`, their
 * half-written items are settled, and their threads go back to `idle`.
 */
export function recoverInterruptedWork(deps: { store: Store; clock: Clock; log: Logger }): void {
  const { store, clock, log } = deps;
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
    for (const thread of threads) store.threads.update({ ...thread, status: "idle" });
  });
  log.info("recovered interrupted work", { turns: turns.length, threads: threadIds.size });
}
