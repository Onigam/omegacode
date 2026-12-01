/**
 * Buffers streamed deltas and releases them in batches, so a model emitting hundreds of
 * tokens per second produces about one event per item per frame instead of one per token.
 */
import type { ItemId } from "@omegacode/contracts";
import type { CancelTimer, Timers } from "../deps.ts";

/** `text` feeds assistant and reasoning items, `output` feeds command tool calls. */
export type DeltaKind = "text" | "output";

export interface CoalescedDelta {
  itemId: ItemId;
  kind: DeltaKind;
  /** Everything pushed for this item and kind since the last flush, concatenated in order. */
  delta: string;
}

export interface DeltaCoalescer {
  push(itemId: ItemId, kind: DeltaKind, delta: string): void;
  /** Releases everything buffered right now. Call before any event that must come after it. */
  flush(): void;
  /** Drops the buffer and the pending timer without releasing anything. */
  cancel(): void;
}

export interface DeltaCoalescerOptions {
  timers: Timers;
  /** Called with one entry per (item, kind), in the order each was first pushed. */
  onFlush: (deltas: CoalescedDelta[]) => void;
  intervalMs?: number;
}

/** A little under four frames at 60 Hz: smooth to the eye, cheap for IPC. */
export const DEFAULT_FLUSH_INTERVAL_MS = 50;

export function createDeltaCoalescer(options: DeltaCoalescerOptions): DeltaCoalescer {
  const intervalMs = options.intervalMs ?? DEFAULT_FLUSH_INTERVAL_MS;
  let buffer = new Map<string, { itemId: ItemId; kind: DeltaKind; parts: string[] }>();
  let cancelTimer: CancelTimer | null = null;

  function clearTimer(): void {
    cancelTimer?.();
    cancelTimer = null;
  }

  function flush(): void {
    clearTimer();
    if (buffer.size === 0) return;
    const entries = [...buffer.values()];
    // Swap first: `onFlush` may push again and must not see a half-released buffer.
    buffer = new Map();
    options.onFlush(
      entries.map(({ itemId, kind, parts }) => ({ itemId, kind, delta: parts.join("") })),
    );
  }

  return {
    push(itemId, kind, delta) {
      if (delta === "") return;
      const key = `${kind}:${itemId}`;
      const entry = buffer.get(key);
      if (entry) entry.parts.push(delta);
      else buffer.set(key, { itemId, kind, parts: [delta] });
      // The timer starts with the first delta of a batch and is not pushed back by later ones,
      // so a continuous stream still flushes every interval.
      cancelTimer ??= options.timers.setTimeout(flush, intervalMs);
    },
    flush,
    cancel() {
      clearTimer();
      buffer = new Map();
    },
  };
}
