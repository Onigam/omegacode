import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createProcessTracker, type TrackedChild } from "./process.ts";

/** A child process that only does what the test tells it to. */
class FakeChild extends EventEmitter {
  readonly stdin = new PassThrough();
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  readonly pid: number | undefined;
  killed = false;
  exitCode: number | null = null;

  constructor(pid: number | undefined) {
    super();
    this.pid = pid;
  }

  kill(): boolean {
    this.killed = true;
    return true;
  }

  exit(code: number): void {
    this.exitCode = code;
    this.emit("exit", code, null);
  }
}

/** `pid: null` models a spawn that failed before the process existed. */
function setup(pid: number | null = 4242) {
  const child = new FakeChild(pid ?? undefined);
  const kills: Array<[number, string]> = [];
  const tracker = createProcessTracker({
    spawnGroupLeader: (): TrackedChild => child,
    kill: (target, signal) => {
      kills.push([target, signal]);
    },
  });
  const spawned = tracker.spawn({
    command: "/bin/claude",
    args: [],
    env: {},
    signal: new AbortController().signal,
  });
  return { child, kills, tracker, spawned };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("process tracker", () => {
  it("hands the SDK the child it spawned and remembers its pid", () => {
    const { child, tracker, spawned } = setup();
    expect(spawned).toBe(child);
    expect(tracker.pid).toBe(4242);
  });

  it("kills what is left of the process group as soon as the CLI exits", async () => {
    const { child, kills, tracker } = setup();
    child.exit(0);
    expect(kills).toEqual([[-4242, "SIGKILL"]]);
    await tracker.ensureGone(5_000);
    expect(kills).toHaveLength(1);
  });

  it("kills the whole group when the CLI outstays its grace period", async () => {
    vi.useFakeTimers();
    const { kills, tracker } = setup();
    let gone = false;
    void tracker.ensureGone(5_000).then(() => {
      gone = true;
    });
    await vi.advanceTimersByTimeAsync(4_999);
    expect(kills).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(kills).toEqual([[-4242, "SIGKILL"]]);
    // It stops waiting even if the exit is never reported.
    await vi.advanceTimersByTimeAsync(1_000);
    expect(gone).toBe(true);
  });

  it("resolves at once when no process was ever started, or it failed to start", async () => {
    await createProcessTracker({
      spawnGroupLeader: () => new FakeChild(1),
      kill: () => {},
    }).ensureGone(5_000);

    const { child, kills, tracker } = setup(null);
    child.emit("error", new Error("spawn ENOENT"));
    await tracker.ensureGone(5_000);
    expect(kills).toEqual([]);
  });

  it("keeps only the tail of stderr", () => {
    const { child, tracker } = setup();
    child.stderr.write("x".repeat(5_000));
    child.stderr.write("\nError: something specific\n");
    const tail = tracker.stderrTail();
    expect(tail.length).toBeLessThanOrEqual(2_048);
    expect(tail.endsWith("Error: something specific")).toBe(true);
  });
});
