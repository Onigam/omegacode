import type { Clock, Timers } from "../deps.ts";

export interface FakeTime extends Clock, Timers {
  /** Moves time forward, running the timers that come due, in order. */
  advance(ms: number): void;
  /** Timers waiting to fire. */
  readonly pending: number;
}

/** A clock and timers that only move when the test says so. */
export function createFakeTime(start = 1_750_000_000_000): FakeTime {
  let now = start;
  let nextId = 0;
  const timers = new Map<number, { at: number; callback: () => void }>();

  function nextDue(limit: number): [number, { at: number; callback: () => void }] | null {
    let best: [number, { at: number; callback: () => void }] | null = null;
    for (const entry of timers) {
      if (entry[1].at <= limit && (best === null || entry[1].at < best[1].at)) best = entry;
    }
    return best;
  }

  return {
    now: () => now,
    setTimeout(callback, ms) {
      const id = nextId;
      nextId += 1;
      timers.set(id, { at: now + ms, callback });
      return () => {
        timers.delete(id);
      };
    },
    advance(ms) {
      const target = now + ms;
      for (let due = nextDue(target); due !== null; due = nextDue(target)) {
        timers.delete(due[0]);
        now = due[1].at;
        due[1].callback();
      }
      now = target;
    },
    get pending() {
      return timers.size;
    },
  };
}
