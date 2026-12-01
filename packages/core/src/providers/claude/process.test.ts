import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { createFakeTime } from "../../testing/fake-time.ts";
import {
  createProcessGroups,
  createProcessTracker,
  KILL_CONFIRM_MS,
  systemProcessGroups,
  type TrackedChild,
} from "./process.ts";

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
  const time = createFakeTime();
  const kill = (target: number, signal: string) => {
    kills.push([target, signal]);
  };
  const groups = createProcessGroups(kill);
  const tracker = createProcessTracker({
    spawnGroupLeader: (): TrackedChild => child,
    kill,
    timers: time,
    groups,
  });
  const spawned = tracker.spawn({
    command: "/bin/claude",
    args: [],
    env: {},
    signal: new AbortController().signal,
  });
  return { child, kills, tracker, spawned, time, groups };
}

const settle = async () => {
  for (let round = 0; round < 10; round += 1) await Promise.resolve();
};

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
    const { kills, tracker, time } = setup();
    let gone = false;
    void tracker.ensureGone(1_500).then(() => {
      gone = true;
    });
    time.advance(1_499);
    await settle();
    expect(kills).toEqual([]);
    time.advance(1);
    await settle();
    expect(kills).toEqual([[-4242, "SIGKILL"]]);
    // It stops waiting even if the exit is never reported.
    expect(gone).toBe(false);
    time.advance(KILL_CONFIRM_MS);
    await settle();
    expect(gone).toBe(true);
    expect(time.pending).toBe(0);
  });

  it("leaves no timer behind when the CLI exits within its grace period", async () => {
    const { child, tracker, time } = setup();
    const gone = tracker.ensureGone(1_500);
    child.exit(0);
    await gone;
    expect(time.pending).toBe(0);
  });

  it("resolves at once when no process was ever started, or it failed to start", async () => {
    const time = createFakeTime();
    await createProcessTracker({
      spawnGroupLeader: () => new FakeChild(1),
      kill: () => {},
      timers: time,
      groups: createProcessGroups(() => {}),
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

describe("process groups", () => {
  it("a group still alive when the app exits is killed there and then, no timer needed", () => {
    const { kills, groups, tracker } = setup();
    void tracker.ensureGone(1_500);
    // The app exits before any grace period has run out.
    groups.killAll();
    expect(kills).toEqual([[-4242, "SIGKILL"]]);
    // Once is enough: the pid may belong to something else by now.
    groups.killAll();
    expect(kills).toHaveLength(1);
  });

  it("forgets a group once it is gone, so a recycled pid is never signalled", async () => {
    const exited = setup(100);
    exited.child.exit(0);
    exited.kills.length = 0;
    exited.groups.killAll();
    expect(exited.kills).toEqual([]);

    const killed = setup(200);
    void killed.tracker.ensureGone(1_500);
    killed.time.advance(1_500);
    await settle();
    killed.kills.length = 0;
    killed.groups.killAll();
    expect(killed.kills).toEqual([]);
  });

  it("goes on to the other groups when one cannot be signalled", () => {
    const kills: number[] = [];
    const groups = createProcessGroups((pid) => {
      kills.push(pid);
      if (pid === -1) throw new Error("ESRCH");
    });
    groups.add(1);
    groups.add(2);
    groups.killAll();
    expect(kills).toEqual([-1, -2]);
  });

  it("the app's own registry is one object with one exit hook, however often it is asked for", () => {
    const before = process.listenerCount("exit");
    const first = systemProcessGroups();
    expect(systemProcessGroups()).toBe(first);
    expect(process.listenerCount("exit") - before).toBeLessThanOrEqual(1);
    expect(process.listenerCount("exit")).toBeGreaterThan(0);
  });
});
