// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQuitHandler, settleWithin } from "./shutdown.ts";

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

describe("createQuitHandler", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function setup(dispose: () => Promise<void>) {
    const steps: string[] = [];
    const record = (level: string) => (message: string, detail?: unknown) => {
      steps.push(
        detail === undefined
          ? `${level} ${message}`
          : `${level} ${message} ${JSON.stringify(detail)}`,
      );
    };
    const onBeforeQuit = createQuitHandler({
      dispose,
      timeoutMs: 4000,
      quit: () => steps.push("quit"),
      log: { info: record("info"), warn: record("warn"), error: record("error") },
    });
    /** Delivers a quit request; true when the handler held it back. */
    const request = (): boolean => {
      let prevented = false;
      onBeforeQuit({
        preventDefault() {
          prevented = true;
        },
      });
      return prevented;
    };
    return { request, steps };
  }

  it("holds the first request back until the engine has shut down, then quits", async () => {
    let finish: () => void = () => {};
    const { request, steps } = setup(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );

    expect(request()).toBe(true);
    await vi.advanceTimersByTimeAsync(1000);
    expect(steps).toEqual([]);

    finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(steps).toEqual(['info quitting {"engineDispose":"completed"}', "quit"]);
    // The quit it asked for arrives as another request, which must go through.
    expect(request()).toBe(false);
    expect(steps).toHaveLength(2);
  });

  it("gives up on a shutdown that takes longer than the bound", async () => {
    const { request, steps } = setup(() => new Promise<void>(() => {}));

    expect(request()).toBe(true);
    await vi.advanceTimersByTimeAsync(3999);
    expect(steps).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(steps).toEqual(['info quitting {"engineDispose":"timed_out"}', "quit"]);
  });

  it("lets a second request through at once instead of making the user wait", async () => {
    const { request, steps } = setup(() => new Promise<void>(() => {}));

    expect(request()).toBe(true);
    await vi.advanceTimersByTimeAsync(500);
    expect(request()).toBe(false);
    expect(steps).toEqual(["warn quit requested again: not waiting for shutdown to finish"]);
  });

  it("quits even when the shutdown fails", async () => {
    const { request, steps } = setup(async () => {
      throw new Error("database is locked");
    });

    expect(request()).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(steps).toEqual([
      "error engine dispose failed {}",
      'info quitting {"engineDispose":"failed"}',
      "quit",
    ]);
  });
});
