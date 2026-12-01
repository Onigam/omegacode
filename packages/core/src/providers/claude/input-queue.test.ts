import { describe, expect, it } from "vitest";
import { createInputQueue } from "./input-queue.ts";

describe("input queue", () => {
  it("delivers values in order to a waiting or a late reader, then ends", async () => {
    const queue = createInputQueue<string>();
    const iterator = queue[Symbol.asyncIterator]();
    const waiting = iterator.next();
    queue.push("a");
    queue.push("b");
    expect(await waiting).toEqual({ done: false, value: "a" });
    expect(await iterator.next()).toEqual({ done: false, value: "b" });

    const pending = iterator.next();
    queue.end();
    queue.push("dropped");
    expect(await pending).toEqual({ done: true, value: undefined });
    expect(await iterator.next()).toEqual({ done: true, value: undefined });
    expect(queue.ended).toBe(true);
  });

  it("still delivers what was queued before the end", async () => {
    const queue = createInputQueue<number>();
    queue.push(1);
    queue.end();
    const seen: number[] = [];
    for await (const value of queue) seen.push(value);
    expect(seen).toEqual([1]);
  });
});
