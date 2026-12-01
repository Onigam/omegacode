/**
 * The engine's ambient collaborators, as interfaces. `createEngine` supplies the real ones;
 * tests supply fakes so time and identifiers are deterministic.
 */
import { randomUUID } from "node:crypto";

export interface Clock {
  /** Epoch milliseconds. */
  now(): number;
}

export interface IdGenerator {
  /** A new unique, non-empty identifier. */
  next(): string;
}

export type CancelTimer = () => void;

export interface Timers {
  /** Runs `callback` once after `ms`. The returned function cancels it; calling it late is safe. */
  setTimeout(callback: () => void, ms: number): CancelTimer;
}

export const systemClock: Clock = { now: () => Date.now() };

export const randomIds: IdGenerator = { next: () => randomUUID() };

export const systemTimers: Timers = {
  setTimeout(callback, ms) {
    const handle = setTimeout(callback, ms);
    return () => clearTimeout(handle);
  },
};
