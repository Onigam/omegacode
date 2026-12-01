import type { ThreadEvent, ThreadId } from "@omegacode/contracts";
import type { EventBus } from "../event-bus.ts";

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** A thread event before the emitter stamps it with the thread and its sequence number. */
export type ThreadEventBody = DistributiveOmit<ThreadEvent, "threadId" | "seq">;

export interface ThreadEmitter {
  emit(body: ThreadEventBody): void;
  /** The `seq` of the last event emitted; 0 before the first. */
  readonly seq: number;
}

/**
 * Stamps events with a per-thread `seq` that increases by exactly one. The counter lives as
 * long as the engine process: the UI starts from the `seq` of a snapshot, so it must never
 * go backwards while a UI could be holding one.
 */
export function createThreadEmitter(threadId: ThreadId, bus: EventBus): ThreadEmitter {
  let seq = 0;
  return {
    emit(body) {
      seq += 1;
      bus.emit({ ...body, threadId, seq });
    },
    get seq() {
      return seq;
    },
  };
}
