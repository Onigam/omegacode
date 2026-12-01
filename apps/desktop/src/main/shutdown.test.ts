// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { settleWithin } from "./shutdown.ts";

describe("settleWithin", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("reports completion and leaves no timer behind", async () => {
    const outcome = await settleWithin(
      async () => {},
      3000,
      () => {},
    );
    expect(outcome).toBe("completed");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("reports a failure and hands the error over", async () => {
    const errors: unknown[] = [];
    const failure = new Error("database is locked");
    const outcome = await settleWithin(
      async () => {
        throw failure;
      },
      3000,
      (error) => errors.push(error),
    );
    expect(outcome).toBe("failed");
    expect(errors).toEqual([failure]);
  });

  it("gives up on a task that never finishes", async () => {
    const pending = settleWithin(
      () => new Promise<void>(() => {}),
      3000,
      () => {},
    );
    await vi.advanceTimersByTimeAsync(2999);
    let outcome: string | undefined;
    void pending.then((value) => {
      outcome = value;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(outcome).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(outcome).toBe("timed_out");
  });
});
