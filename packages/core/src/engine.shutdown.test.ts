/**
 * Quitting with an agent in the middle of a turn, end to end on fake time: the engine, the
 * real Claude adapter and a process that never exits by itself. Everything must be dead
 * inside the engine's own bound, which in turn sits inside the four seconds the shell gives
 * the engine on quit.
 */
import { afterEach, describe, expect, test } from "vitest";
import { SESSION_CLOSE_TIMEOUT_MS } from "./engine.ts";
import { CLOSE_BUDGET_MS, EXIT_GRACE_MS } from "./providers/claude/session.ts";
import { init } from "./providers/claude/test-fixtures.ts";
import { type ClaudeTestEngine, createClaudeTestEngine } from "./testing/claude-harness.ts";

const engines: ClaudeTestEngine[] = [];
afterEach(async () => {
  for (const engine of engines.splice(0)) await engine.t.cleanup();
});

/** An engine whose one thread has a turn running in a spawned agent process. */
async function midTurn(): Promise<ClaudeTestEngine> {
  const harness = createClaudeTestEngine();
  engines.push(harness);
  const { t } = harness;
  const { thread } = await t.thread();
  await t.call["turns.send"]({ threadId: thread.id, text: "a long job", attachments: [] });
  await t.settle();
  harness.spawn();
  harness.sdk.current.send(init());
  await t.settle();
  return harness;
}

describe("quitting mid-turn", () => {
  test("the turn is told to stop, the process group is killed, and the engine is done inside its bound", async () => {
    const { t, sdk, signals } = await midTurn();
    const started = t.time.now();
    let disposedAt: number | null = null;
    const disposing = t.engine.dispose().then(() => {
      disposedAt = t.time.now();
    });
    await t.settle();
    // Told to stop first, then closed: the CLI does not work on while it is shut down.
    expect(sdk.current.calls).toEqual(["interrupt", "close"]);
    expect(signals).toEqual([]);

    // The CLI does not go by itself. Time passes in small steps, as it really would.
    for (
      let elapsed = 0;
      elapsed < SESSION_CLOSE_TIMEOUT_MS && disposedAt === null;
      elapsed += 50
    ) {
      t.time.advance(50);
      // Shutting down is a chain of promises several layers deep.
      for (let round = 0; round < 5; round += 1) await t.settle();
    }
    await disposing;

    expect(signals).toEqual([{ at: started + EXIT_GRACE_MS, pid: -7001, signal: "SIGKILL" }]);
    expect(disposedAt).toBe(started + CLOSE_BUDGET_MS);
    // The adapter finished by itself, well before the engine would have stopped waiting…
    expect(CLOSE_BUDGET_MS).toBeLessThanOrEqual(SESSION_CLOSE_TIMEOUT_MS - 500);
    // …and no timer is left that would have to fire after the app has gone.
    expect(t.time.pending).toBe(0);
    expect(() => t.store.projects.list()).toThrow();
  });

  test("a CLI that exits when told to lets the engine finish at once, its group swept", async () => {
    const { t, child, signals } = await midTurn();
    const disposing = t.engine.dispose();
    await t.settle();
    child.exit();
    await disposing;
    expect(signals).toEqual([{ at: t.time.now(), pid: -7001, signal: "SIGKILL" }]);
    expect(t.time.pending).toBe(0);
  });
});
