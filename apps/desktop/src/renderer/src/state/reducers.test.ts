import {
  type AppEvent,
  DEFAULT_SETTINGS,
  EngineEvent,
  isThreadEvent,
  type ThreadEvent,
} from "@omegacode/contracts";
import { describe, expect, it } from "vitest";
import { MockEngine } from "@/mock/engine";
import { defaultReply } from "@/mock/scenarios/conversations";
import { buildScenario } from "@/mock/scenarios/index";
import { claudeReady } from "@/mock/scenarios/providers";
import { edit, hunks, type ScriptStep, say, sh, think } from "@/mock/script";
import type { MockTimers } from "@/mock/thread-runtime";
import {
  applyAppEvent,
  applyBootstrap,
  applyThreadEvent,
  applyThreadSnapshot,
  type EngineState,
  initialEngineState,
  type ThreadCache,
} from "./reducers";

/** Timers the test advances by hand, so scripted turns play deterministically. */
function manualTimers() {
  let now = 0;
  let nextHandle = 0;
  const pending = new Map<number, { at: number; callback: () => void }>();
  const timers: MockTimers = {
    set(callback, ms) {
      nextHandle += 1;
      pending.set(nextHandle, { at: now + ms, callback });
      return nextHandle;
    },
    clear(handle) {
      pending.delete(Number(handle));
    },
  };
  /** Runs every timer, including ones scheduled meanwhile, until none is left. */
  function drain(): void {
    while (pending.size > 0) {
      const [handle, next] = [...pending.entries()].sort((a, b) => a[1].at - b[1].at)[0] ?? [];
      if (handle === undefined || next === undefined) return;
      pending.delete(handle);
      now = next.at;
      next.callback();
    }
  }
  return { timers, drain, now: () => 1_800_000_000_000 + now };
}

const REPLY: ScriptStep[] = [
  think("Look first."),
  sh("pnpm test", { output: "line one\nline two\nline three\n", approval: { scope: "pnpm test" } }),
  edit("/repo/a.ts", hunks("a.ts", [{ oldStart: 1, newStart: 1, lines: ["-a", "+b"] }]), {
    approval: true,
  }),
  {
    type: "question",
    questions: [{ header: null, question: "Go on?", options: [], multiSelect: false }],
  },
  { type: "plan", plan: "1. Do it" },
  say("All done, with **markdown**."),
];

function engineWithThread() {
  const clock = manualTimers();
  const engine = new MockEngine(
    {
      providers: [claudeReady],
      projects: [
        {
          id: "p1",
          name: "repo",
          path: "/repo",
          git: null,
          files: [],
          threads: [{ id: "t1", title: "New thread", ageMs: 0, reply: REPLY }],
        },
      ],
    },
    { timers: clock.timers, now: clock.now },
  );
  const events: EngineEvent[] = [];
  engine.bridge.onEvent((payload) => events.push(EngineEvent.parse(payload)));
  return { engine, events, clock };
}

async function call(engine: MockEngine, method: string, params: unknown): Promise<unknown> {
  const envelope = await engine.bridge.invoke(method, params);
  if (!envelope.ok) throw new Error(envelope.error.message);
  return envelope.result;
}

/** Plays the whole reply script, answering each request as it opens. */
async function playTurn(setup: ReturnType<typeof engineWithThread>): Promise<ThreadEvent[]> {
  const { engine, events, clock } = setup;
  await call(engine, "turns.send", { threadId: "t1", text: "Please fix it" });
  for (let round = 0; round < 10; round += 1) {
    clock.drain();
    const [request] = engine.snapshot("t1").pendingRequests;
    if (!request) break;
    const response =
      request.kind === "approval"
        ? { kind: "approval", decision: "allow_once", feedback: null }
        : request.kind === "question"
          ? { kind: "question", answers: [["Yes"]] }
          : { kind: "plan", approved: true, continueIn: "accept_edits", feedback: null };
    await call(engine, "requests.respond", { requestId: request.id, response });
  }
  return events.filter(isThreadEvent);
}

function replay(cache: ThreadCache, events: readonly ThreadEvent[]): ThreadCache {
  return events.reduce(applyThreadEvent, cache);
}

describe("thread reducers", () => {
  it("replaying a turn's events over the earlier snapshot equals the engine's own snapshot", async () => {
    const setup = engineWithThread();
    const before = applyThreadSnapshot(undefined, setup.engine.snapshot("t1"));
    const events = await playTurn(setup);
    const after = setup.engine.snapshot("t1");

    // The script must have exercised every kind of thread event for this to mean anything.
    expect(new Set(events.map((event) => event.type))).toEqual(
      new Set([
        "turn.started",
        "turn.finished",
        "item.added",
        "item.text_delta",
        "item.text_done",
        "item.output_delta",
        "item.tool_updated",
        "request.opened",
        "request.closed",
      ]),
    );

    const cache = replay(before, events);
    expect(cache.status).toBe("ready");
    expect(cache.seq).toBe(after.seq);
    expect(cache.items).toEqual(after.items);
    expect(cache.turns).toEqual(after.turns);
    expect(cache.pendingRequests).toEqual(after.pendingRequests);
    expect(after.turns.at(-1)?.status).toBe("completed");
  });

  it("matches the engine at every intermediate point, not only at the end", async () => {
    const setup = engineWithThread();
    let cache = applyThreadSnapshot(undefined, setup.engine.snapshot("t1"));
    await call(setup.engine, "turns.send", { threadId: "t1", text: "Go" });
    setup.clock.drain();
    cache = replay(cache, setup.events.filter(isThreadEvent));
    const blocked = setup.engine.snapshot("t1");
    expect(blocked.pendingRequests).toHaveLength(1);
    expect(cache.pendingRequests).toEqual(blocked.pendingRequests);
    expect(cache.items).toEqual(blocked.items);
  });

  it("appends text deltas and lets text_done replace them with the authoritative text", () => {
    const setup = engineWithThread();
    const base = applyThreadSnapshot(undefined, setup.engine.snapshot("t1"));
    const item = {
      id: "i1",
      threadId: "t1",
      turnId: null,
      position: 1,
      createdAt: 1,
      kind: "assistant_message",
      text: "",
      streaming: true,
    };
    const events = [
      { type: "item.added", threadId: "t1", seq: 1, item },
      { type: "item.text_delta", threadId: "t1", seq: 2, itemId: "i1", delta: "Hel" },
      { type: "item.text_delta", threadId: "t1", seq: 3, itemId: "i1", delta: "lo" },
    ]
      .map((event) => EngineEvent.parse(event))
      .filter(isThreadEvent);
    const streamed = replay(base, events);
    expect(streamed.items[0]).toMatchObject({ text: "Hello", streaming: true });

    const done = EngineEvent.parse({
      type: "item.text_done",
      threadId: "t1",
      seq: 4,
      itemId: "i1",
      text: "Hello, world.",
    });
    if (!isThreadEvent(done)) throw new Error("expected a thread event");
    expect(applyThreadEvent(streamed, done).items[0]).toMatchObject({
      text: "Hello, world.",
      streaming: false,
    });
  });

  it("ignores events the snapshot already contains", async () => {
    const setup = engineWithThread();
    const events = await playTurn(setup);
    const cache = applyThreadSnapshot(undefined, setup.engine.snapshot("t1"));
    expect(replay(cache, events)).toBe(cache);
  });

  it("turns stale on a seq gap, buffers what follows, and recovers from a new snapshot", async () => {
    const setup = engineWithThread();
    const before = applyThreadSnapshot(undefined, setup.engine.snapshot("t1"));
    const events = await playTurn(setup);
    const [first, _lost, third, ...rest] = events;
    if (!first || !third) throw new Error("the script produced too few events");

    let cache = applyThreadEvent(before, first);
    expect(cache.status).toBe("ready");
    cache = applyThreadEvent(cache, third);
    expect(cache.status).toBe("stale");
    // What was on screen stays on screen while the snapshot is fetched.
    expect(cache.items).toHaveLength(before.items.length + (first.type === "item.added" ? 1 : 0));
    cache = replay(cache, rest);
    expect(cache.status).toBe("stale");
    expect(cache.buffered).toHaveLength(rest.length + 1);

    const recovered = applyThreadSnapshot(cache, setup.engine.snapshot("t1"));
    expect(recovered.status).toBe("ready");
    expect(recovered.items).toEqual(setup.engine.snapshot("t1").items);
    expect(recovered.buffered).toEqual([]);
  });

  it("replays events that arrived while the snapshot was loading", async () => {
    const setup = engineWithThread();
    const early = setup.engine.snapshot("t1");
    const events = await playTurn(setup);
    const loading: ThreadCache = {
      status: "loading",
      seq: 0,
      items: [],
      turns: [],
      pendingRequests: [],
      latestPlan: null,
      buffered: [],
    };
    const buffered = replay(loading, events);
    expect(buffered.items).toEqual([]);
    const ready = applyThreadSnapshot(buffered, early);
    expect(ready.seq).toBe(setup.engine.snapshot("t1").seq);
    expect(ready.items).toEqual(setup.engine.snapshot("t1").items);
  });

  it("turns stale when an event refers to an item it has never seen", () => {
    const setup = engineWithThread();
    const cache = applyThreadSnapshot(undefined, setup.engine.snapshot("t1"));
    const orphan = EngineEvent.parse({
      type: "item.text_delta",
      threadId: "t1",
      seq: 1,
      itemId: "missing",
      delta: "x",
    });
    if (!isThreadEvent(orphan)) throw new Error("expected a thread event");
    expect(applyThreadEvent(cache, orphan).status).toBe("stale");
  });

  it("remembers the latest plan after its request closes", async () => {
    const setup = engineWithThread();
    const before = applyThreadSnapshot(undefined, setup.engine.snapshot("t1"));
    const cache = replay(before, await playTurn(setup));
    expect(cache.pendingRequests).toEqual([]);
    expect(cache.latestPlan).toBe("1. Do it");
  });

  it("builds every scenario's history without leaving the contract", () => {
    const scenario = buildScenario("idle");
    const clock = manualTimers();
    const engine = new MockEngine(scenario.seed, {
      timers: clock.timers,
      now: clock.now,
      defaultReply,
    });
    const snapshot = engine.snapshot("thread-flaky");
    expect(snapshot.turns.map((turn) => turn.status)).toEqual([
      "completed",
      "completed",
      "interrupted",
      "completed",
    ]);
    expect(engine.snapshot("thread-node").pendingRequests).toHaveLength(2);
    expect(engine.snapshot("thread-secrets").thread.status).toBe("error");
    engine.dispose();
  });
});

describe("app reducers", () => {
  const bootstrap = {
    app: {
      name: "Omega Code",
      version: "0.1.0",
      platform: "darwin",
      arch: "arm64",
      dataDir: "/data",
      electronVersion: null,
    },
    settings: DEFAULT_SETTINGS,
    projects: [],
    threads: [],
    providers: [claudeReady],
  };

  async function seeded(): Promise<{ state: EngineState; engine: MockEngine; events: AppEvent[] }> {
    const { engine, events } = engineWithThread();
    const result = await engine.bridge.invoke("app.bootstrap", {});
    if (!result.ok) throw new Error("bootstrap failed");
    const state = applyBootstrap(initialEngineState, result.result as typeof bootstrap);
    const appEvents: AppEvent[] = [];
    engine.bridge.onEvent((payload) => {
      const event = EngineEvent.parse(payload);
      if (!isThreadEvent(event)) appEvents.push(event);
    });
    void events;
    return { state, engine, events: appEvents };
  }

  it("indexes the bootstrap by id", () => {
    const state = applyBootstrap(initialEngineState, bootstrap);
    expect(state.app?.name).toBe("Omega Code");
    expect(state.providers).toHaveLength(1);
  });

  it("applies every app event type", async () => {
    const { state: initial, engine, events } = await seeded();
    await call(engine, "projects.add", { path: "/other" });
    await call(engine, "projects.rename", { projectId: "p1", name: "renamed" });
    await call(engine, "threads.update", {
      threadId: "t1",
      title: "Renamed thread",
      model: "opus",
    });
    await call(engine, "settings.update", { theme: "dark" });
    await call(engine, "providers.refresh", {});
    const { terminalId } = (await call(engine, "terminal.open", {
      threadId: "t1",
      cols: 80,
      rows: 24,
    })) as {
      terminalId: string;
    };
    await call(engine, "terminal.write", { terminalId, data: "ls\r" });
    await call(engine, "terminal.close", { terminalId });

    let state = events.reduce(applyAppEvent, initial);
    expect(new Set(events.map((event) => event.type))).toEqual(
      new Set([
        "project.upserted",
        "thread.upserted",
        "settings.changed",
        "providers.changed",
        "terminal.data",
        "terminal.exited",
      ]),
    );
    expect(
      Object.values(state.projects)
        .map((project) => project.name)
        .sort(),
    ).toEqual(["other", "renamed"]);
    expect(state.threads.t1).toMatchObject({ title: "Renamed thread", model: "opus" });
    expect(state.settings.theme).toBe("dark");

    events.length = 0;
    state = { ...state, caches: { t1: applyThreadSnapshot(undefined, engine.snapshot("t1")) } };
    await call(engine, "projects.remove", { projectId: "p1" });
    state = events.reduce(applyAppEvent, state);
    expect(events.map((event) => event.type)).toEqual(["thread.removed", "project.removed"]);
    expect(state.threads.t1).toBeUndefined();
    expect(state.caches.t1).toBeUndefined();
    expect(Object.keys(state.projects)).toHaveLength(1);
  });
});
