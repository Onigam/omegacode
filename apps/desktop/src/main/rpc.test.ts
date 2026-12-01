// @vitest-environment node
import {
  type EngineEvent,
  IPC_EVENT_CHANNEL,
  type RpcHandlers,
  rpc,
  type ThreadId,
} from "@omegacode/contracts";
import type { IpcMainInvokeEvent } from "electron";
import { describe, expect, it } from "vitest";
import type { Logger } from "./logger.ts";
import { createOriginPolicy } from "./origin-policy.ts";
import {
  createEventFanout,
  createFailedDispatcher,
  createRpcDispatcher,
  type RegisterRpcOptions,
  registerRpc,
} from "./rpc.ts";

interface LogEntry {
  level: "debug" | "info" | "warn" | "error";
  message: string;
  detail: unknown;
}

function recordingLogger(): { logger: Logger; entries: LogEntry[] } {
  const entries: LogEntry[] = [];
  const at = (level: LogEntry["level"]) => (message: string, detail?: unknown) => {
    entries.push({ level, message, detail });
  };
  return {
    logger: { debug: at("debug"), info: at("info"), warn: at("warn"), error: at("error") },
    entries,
  };
}

function fakeHandlers(overrides: Partial<RpcHandlers>): RpcHandlers {
  const unexpected = () => {
    throw new Error("handler called unexpectedly");
  };
  const all = Object.fromEntries(Object.keys(rpc).map((method) => [method, unexpected]));
  // Test double: every method exists, the ones a test cares about are overridden.
  return { ...all, ...overrides } as RpcHandlers;
}

function setup(overrides: Partial<RpcHandlers>, validateResults = true) {
  const { logger, entries } = recordingLogger();
  const dispatch = createRpcDispatcher(fakeHandlers(overrides), { validateResults, logger });
  return { dispatch, entries };
}

class CodedError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

describe("createRpcDispatcher", () => {
  it("returns the handler's result", async () => {
    const { dispatch, entries } = setup({ "app.pickFolder": async () => "/Users/ada/project" });

    expect(await dispatch({ method: "app.pickFolder", params: {} })).toEqual({
      ok: true,
      result: "/Users/ada/project",
    });
    expect(entries).toEqual([]);
  });

  it("passes validated params, with defaults applied, to the handler", async () => {
    const seen: unknown[] = [];
    const { dispatch } = setup({
      "turns.send": (params) => {
        seen.push(params);
        return null;
      },
    });

    const response = await dispatch({
      method: "turns.send",
      params: { threadId: "t1", text: "hello", extra: "stripped" },
    });

    expect(response).toEqual({ ok: true, result: null });
    expect(seen).toEqual([{ threadId: "t1", text: "hello", attachments: [] }]);
  });

  it("rejects an unknown method without calling anything", async () => {
    const { dispatch } = setup({});

    expect(await dispatch({ method: "app.selfDestruct", params: {} })).toEqual({
      ok: false,
      error: { code: "invalid_params", message: 'Unknown method "app.selfDestruct".' },
    });
  });

  it.each(["toString", "constructor", "__proto__", "hasOwnProperty"])(
    "does not mistake the inherited property %s for a method",
    async (method) => {
      const { dispatch } = setup({});
      const response = await dispatch({ method, params: {} });
      expect(response).toMatchObject({ ok: false, error: { code: "invalid_params" } });
    },
  );

  it.each([undefined, null, "app.bootstrap", 42, [], {}, { method: 7, params: {} }])(
    "rejects the malformed request %j",
    async (request) => {
      const { dispatch } = setup({});
      expect(await dispatch(request)).toEqual({
        ok: false,
        error: { code: "invalid_params", message: "Malformed request." },
      });
    },
  );

  it("rejects invalid params and says which field is wrong", async () => {
    const { dispatch } = setup({});

    const response = await dispatch({ method: "app.revealInFinder", params: { path: 42 } });

    expect(response).toMatchObject({ ok: false, error: { code: "invalid_params" } });
    expect(response.ok === false && response.error.message).toMatch(/^Invalid params: path: /);
  });

  it("rejects missing params", async () => {
    const { dispatch } = setup({});
    const response = await dispatch({ method: "threads.open", params: undefined });
    expect(response).toMatchObject({ ok: false, error: { code: "invalid_params" } });
  });

  it("honours an error that carries a contract error code", async () => {
    const { dispatch, entries } = setup({
      "threads.open": async () => {
        throw new CodedError("not_found", "This thread no longer exists.");
      },
    });

    expect(await dispatch({ method: "threads.open", params: { threadId: "gone" } })).toEqual({
      ok: false,
      error: { code: "not_found", message: "This thread no longer exists." },
    });
    // An expected failure is not worth a log line.
    expect(entries).toEqual([]);
  });

  it("hides an unexpected error behind a generic message and logs the real one", async () => {
    const bug = new TypeError("Cannot read properties of undefined (reading 'rows')");
    const { dispatch, entries } = setup({
      "git.diff": () => {
        throw bug;
      },
    });

    const response = await dispatch({ method: "git.diff", params: { threadId: "t1" } });

    expect(response).toEqual({
      ok: false,
      error: {
        code: "internal",
        message: "Something went wrong. The details are in the app's log.",
      },
    });
    expect(entries).toEqual([{ level: "error", message: "rpc git.diff failed", detail: bug }]);
  });

  it("treats an unknown error code as an unexpected error", async () => {
    const { dispatch, entries } = setup({
      "git.diff": async () => {
        throw new CodedError("ENOENT", "no such file or directory, open '/Users/ada/secret'");
      },
    });

    const response = await dispatch({ method: "git.diff", params: { threadId: "t1" } });

    expect(response).toMatchObject({ ok: false, error: { code: "internal" } });
    expect(JSON.stringify(response)).not.toContain("secret");
    expect(entries).toHaveLength(1);
  });

  it("survives a handler that throws something that is not an error", async () => {
    const { dispatch } = setup({
      "app.pickFolder": () => {
        throw "plain string";
      },
    });
    const response = await dispatch({ method: "app.pickFolder", params: {} });
    expect(response).toMatchObject({ ok: false, error: { code: "internal" } });
  });

  it("logs loudly, but still answers, when a result breaks the contract in development", async () => {
    // Deliberately wrong: the contract says string or null.
    const broken = (() => 42) as unknown as RpcHandlers["app.pickFolder"];
    const { dispatch, entries } = setup({ "app.pickFolder": broken });

    expect(await dispatch({ method: "app.pickFolder", params: {} })).toEqual({
      ok: true,
      result: 42,
    });
    expect(entries).toHaveLength(1);
    expect(entries[0]?.level).toBe("error");
    expect(entries[0]?.message).toContain("CONTRACT VIOLATION");
    expect(entries[0]?.message).toContain("app.pickFolder");
  });

  it("does not check results in production", async () => {
    const broken = (() => 42) as unknown as RpcHandlers["app.pickFolder"];
    const { dispatch, entries } = setup({ "app.pickFolder": broken }, false);

    await dispatch({ method: "app.pickFolder", params: {} });

    expect(entries).toEqual([]);
  });
});

describe("createFailedDispatcher", () => {
  it("answers every call with the startup failure", async () => {
    const dispatch = createFailedDispatcher("Engine not implemented yet");

    for (const request of [{ method: "app.bootstrap", params: {} }, "garbage"]) {
      expect(await dispatch(request)).toEqual({
        ok: false,
        error: { code: "internal", message: "Engine failed to start: Engine not implemented yet" },
      });
    }
  });
});

describe("registerRpc", () => {
  const production = createOriginPolicy({ isPackaged: true, devServerUrl: undefined });
  const REJECTED = {
    ok: false,
    error: { code: "internal", message: "This page may not talk to the engine." },
  };

  type Handler = (event: IpcMainInvokeEvent, request: unknown) => Promise<unknown>;
  interface Frame {
    origin: string;
    parent: Frame | null;
  }

  function setup() {
    const { logger, entries } = recordingLogger();
    const handlers = new Map<string, Handler>();
    const dispatched: unknown[] = [];
    const ipcMain: RegisterRpcOptions["ipcMain"] = {
      handle: (channel, listener) => {
        handlers.set(channel, listener);
      },
    };
    registerRpc({
      ipcMain,
      dispatcher: Promise.resolve(async (request) => {
        dispatched.push(request);
        return { ok: true, result: "dispatched" };
      }),
      policy: production,
      logger,
    });
    const call = (senderFrame: Frame | null, request: unknown): Promise<unknown> => {
      const handler = handlers.get("omega:rpc");
      if (handler === undefined) {
        throw new Error("no handler was registered on the RPC channel");
      }
      // Test double: the handler reads nothing but `senderFrame` from the event.
      return handler({ senderFrame } as IpcMainInvokeEvent, request);
    };
    return { call, handlers, dispatched, entries };
  }

  const appFrame: Frame = { origin: "app://omega", parent: null };
  const request = { method: "app.bootstrap", params: {} };

  it("listens on the one RPC channel of the contract", () => {
    expect([...setup().handlers.keys()]).toEqual(["omega:rpc"]);
  });

  it("dispatches a call from the app's own top-level page", async () => {
    const { call, dispatched, entries } = setup();

    expect(await call(appFrame, request)).toEqual({ ok: true, result: "dispatched" });
    expect(dispatched).toEqual([request]);
    expect(entries).toEqual([]);
  });

  it.each<[string, Frame | null, string | null]>([
    [
      "a page from another origin",
      { origin: "https://evil.example", parent: null },
      "https://evil.example",
    ],
    ["a file page", { origin: "file://", parent: null }, "file://"],
    [
      "the dev server, in a packaged app",
      { origin: "http://localhost:5173", parent: null },
      "http://localhost:5173",
    ],
    [
      "a sub-frame, even of the app's origin",
      { origin: "app://omega", parent: appFrame },
      "app://omega",
    ],
    [
      "a foreign sub-frame",
      { origin: "https://evil.example", parent: appFrame },
      "https://evil.example",
    ],
    ["a frame that no longer exists", null, null],
  ])("rejects %s without reaching the engine", async (_name, frame, loggedOrigin) => {
    const { call, dispatched, entries } = setup();

    expect(await call(frame, request)).toEqual(REJECTED);
    expect(dispatched).toEqual([]);
    expect(entries).toEqual([
      {
        level: "warn",
        message: "rpc call from an untrusted frame rejected",
        detail: { origin: loggedOrigin },
      },
    ]);
  });
});

describe("createEventFanout", () => {
  it("sends each event to every window that is still alive", () => {
    const sent: [string, string, unknown][] = [];
    const target = (name: string, destroyed: boolean) => ({
      isDestroyed: () => destroyed,
      send: (channel: string, payload: unknown) => sent.push([name, channel, payload]),
    });
    const fanout = createEventFanout(() => [
      target("a", false),
      target("gone", true),
      target("b", false),
    ]);
    // Branded at a test boundary; the fan-out never looks inside the event.
    const event: EngineEvent = { type: "thread.removed", threadId: "t1" as ThreadId };

    fanout(event);

    expect(sent).toEqual([
      ["a", IPC_EVENT_CHANNEL, event],
      ["b", IPC_EVENT_CHANNEL, event],
    ]);
  });
});
