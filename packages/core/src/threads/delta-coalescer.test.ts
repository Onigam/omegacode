import { ItemId } from "@omegacode/contracts";
import { describe, expect, test } from "vitest";
import { createFakeTime } from "../testing/fake-time.ts";
import { type CoalescedDelta, createDeltaCoalescer } from "./delta-coalescer.ts";

const a = ItemId.parse("a");
const b = ItemId.parse("b");

function setup() {
  const time = createFakeTime();
  const flushes: CoalescedDelta[][] = [];
  const coalescer = createDeltaCoalescer({
    timers: time,
    intervalMs: 50,
    onFlush: (deltas) => flushes.push(deltas),
  });
  return { time, flushes, coalescer };
}

describe("delta coalescer", () => {
  test("releases nothing until the interval has passed", () => {
    const { time, flushes, coalescer } = setup();
    coalescer.push(a, "text", "Hel");
    coalescer.push(a, "text", "lo");
    time.advance(49);
    expect(flushes).toEqual([]);
    time.advance(1);
    expect(flushes).toEqual([[{ itemId: a, kind: "text", delta: "Hello" }]]);
  });

  test("one entry per item and kind, in the order each first appeared", () => {
    const { time, flushes, coalescer } = setup();
    coalescer.push(b, "output", "1");
    coalescer.push(a, "text", "x");
    coalescer.push(b, "output", "2");
    coalescer.push(b, "text", "t");
    coalescer.push(a, "text", "y");
    time.advance(50);
    expect(flushes).toEqual([
      [
        { itemId: b, kind: "output", delta: "12" },
        { itemId: a, kind: "text", delta: "xy" },
        { itemId: b, kind: "text", delta: "t" },
      ],
    ]);
  });

  test("a continuous stream flushes once per interval, not once at the end", () => {
    const { time, flushes, coalescer } = setup();
    for (let tick = 0; tick < 20; tick += 1) {
      coalescer.push(a, "text", "x");
      time.advance(10);
    }
    // 200 ms of deltas every 10 ms: four full intervals.
    expect(flushes).toHaveLength(4);
    expect(
      flushes
        .flat()
        .map((delta) => delta.delta)
        .join(""),
    ).toBe("x".repeat(20));
  });

  test("flush releases immediately and disarms the timer", () => {
    const { time, flushes, coalescer } = setup();
    coalescer.push(a, "text", "now");
    coalescer.flush();
    expect(flushes).toHaveLength(1);
    expect(time.pending).toBe(0);
    time.advance(1000);
    expect(flushes).toHaveLength(1);
  });

  test("flushing an empty buffer does nothing", () => {
    const { flushes, coalescer } = setup();
    coalescer.flush();
    expect(flushes).toEqual([]);
  });

  test("empty deltas are ignored", () => {
    const { time, flushes, coalescer } = setup();
    coalescer.push(a, "text", "");
    expect(time.pending).toBe(0);
    time.advance(100);
    expect(flushes).toEqual([]);
  });

  test("cancel drops what is buffered", () => {
    const { time, flushes, coalescer } = setup();
    coalescer.push(a, "text", "lost");
    coalescer.cancel();
    time.advance(100);
    expect(flushes).toEqual([]);
  });

  test("a push made while flushing lands in the next batch", () => {
    const time = createFakeTime();
    const flushes: CoalescedDelta[][] = [];
    const coalescer = createDeltaCoalescer({
      timers: time,
      onFlush: (deltas) => {
        flushes.push(deltas);
        if (flushes.length === 1) coalescer.push(a, "text", "second");
      },
    });
    coalescer.push(a, "text", "first");
    time.advance(50);
    time.advance(50);
    expect(flushes.map((batch) => batch.map((delta) => delta.delta))).toEqual([
      ["first"],
      ["second"],
    ]);
  });
});
