// @vitest-environment node
import { IPC_EVENT_CHANNEL, IPC_RPC_CHANNEL } from "@omegacode/contracts";
import { describe, expect, it } from "vitest";
import { type BridgeIpc, createBridge } from "./bridge.ts";

type Listener = (event: unknown, payload: unknown) => void;

function fakeIpc() {
  const invocations: [string, unknown][] = [];
  const listeners = new Map<string, Set<Listener>>();
  const ipc: BridgeIpc = {
    async invoke(channel, payload) {
      invocations.push([channel, payload]);
      return { ok: true, result: "pong" };
    },
    on(channel, listener) {
      const set = listeners.get(channel) ?? new Set<Listener>();
      listeners.set(channel, set.add(listener));
    },
    removeListener(channel, listener) {
      listeners.get(channel)?.delete(listener);
    },
  };
  const emit = (channel: string, payload: unknown): void => {
    for (const listener of listeners.get(channel) ?? []) {
      listener({ sender: "ipc internals" }, payload);
    }
  };
  return { ipc, invocations, emit, listeners };
}

describe("createBridge", () => {
  it("exposes exactly invoke and onEvent", () => {
    expect(Object.keys(createBridge(fakeIpc().ipc)).sort()).toEqual(["invoke", "onEvent"]);
  });

  it("sends an RPC call on the contract's channel and returns the envelope", async () => {
    const { ipc, invocations } = fakeIpc();

    const envelope = await createBridge(ipc).invoke("app.pickFolder", { a: 1 });

    expect(envelope).toEqual({ ok: true, result: "pong" });
    expect(invocations).toEqual([
      [IPC_RPC_CHANNEL, { method: "app.pickFolder", params: { a: 1 } }],
    ]);
  });

  it("delivers event payloads, without the IPC event object, until unsubscribed", () => {
    const { ipc, emit, listeners } = fakeIpc();
    const received: unknown[][] = [];

    const unsubscribe = createBridge(ipc).onEvent((...args) => received.push(args));
    emit(IPC_EVENT_CHANNEL, { type: "thread.removed", threadId: "t1" });
    emit("some:other-channel", "ignored");
    unsubscribe();
    emit(IPC_EVENT_CHANNEL, { type: "thread.removed", threadId: "t2" });

    expect(received).toEqual([[{ type: "thread.removed", threadId: "t1" }]]);
    expect(listeners.get(IPC_EVENT_CHANNEL)?.size).toBe(0);
  });

  it("keeps subscriptions independent", () => {
    const { ipc, emit } = fakeIpc();
    const bridge = createBridge(ipc);
    const first: unknown[] = [];
    const second: unknown[] = [];

    const stopFirst = bridge.onEvent((event) => first.push(event));
    bridge.onEvent((event) => second.push(event));
    stopFirst();
    emit(IPC_EVENT_CHANNEL, "e1");

    expect(first).toEqual([]);
    expect(second).toEqual(["e1"]);
  });
});
