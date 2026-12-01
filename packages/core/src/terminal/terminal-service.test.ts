import { type EngineEvent, TerminalId, ThreadId } from "@omegacode/contracts";
import { describe, expect, test } from "vitest";
import { createEventBus } from "../event-bus.ts";
import { createIdFactory } from "../ids.ts";
import { silentLogger } from "../logger.ts";
import { createFakePtyFactory } from "../testing/fake-pty.ts";
import { createFakeTime } from "../testing/fake-time.ts";
import {
  createTerminalService,
  resolveShell,
  TERMINAL_FLUSH_LENGTH,
  TERMINAL_FLUSH_MS,
  TERMINAL_KILL_GRACE_MS,
} from "./terminal-service.ts";

const threadId = ThreadId.parse("thread-1");
const otherThreadId = ThreadId.parse("thread-2");

function setup(existing: string[] = ["/work", "/bin/zsh", "/bin/sh"]) {
  const time = createFakeTime();
  const ptys = createFakePtyFactory();
  const bus = createEventBus(silentLogger);
  const events: EngineEvent[] = [];
  bus.subscribe((event) => events.push(event));
  let nextId = 0;
  const service = createTerminalService({
    ptyFactory: ptys,
    bus,
    timers: time,
    ids: createIdFactory({
      next: () => {
        nextId += 1;
        return `term-${nextId}`;
      },
    }),
    env: { PATH: "/usr/bin", SHELL: "/opt/fish", ELECTRON_RUN_AS_NODE: "1", TERM: "dumb" },
    log: silentLogger,
    exists: (path) => existing.includes(path),
  });
  const open = (thread = threadId) =>
    service.open({ threadId: thread, cwd: "/work", cols: 80, rows: 24 });
  const pty = (index = 0) => {
    const spawned = ptys.spawned[index];
    if (!spawned) throw new Error(`No pty #${index}`);
    return spawned;
  };
  return { time, ptys, events, service, open, pty };
}

describe("resolveShell", () => {
  test("prefers $SHELL, then zsh, bash and sh, taking the first that exists", () => {
    const only =
      (...paths: string[]) =>
      (path: string) =>
        paths.includes(path);
    expect(resolveShell({ SHELL: "/opt/fish" }, only("/opt/fish", "/bin/zsh"))).toBe("/opt/fish");
    expect(resolveShell({ SHELL: "/gone" }, only("/bin/zsh", "/bin/bash"))).toBe("/bin/zsh");
    expect(resolveShell({}, only("/bin/bash", "/bin/sh"))).toBe("/bin/bash");
    expect(resolveShell({}, only())).toBe("/bin/sh");
  });
});

describe("terminal service", () => {
  test("starts a login shell in the thread's folder with a terminal environment", async () => {
    const { open, pty } = setup();
    await open();
    expect(pty().options).toEqual({
      // $SHELL does not exist in this setup, so the first fallback is used.
      file: "/bin/zsh",
      args: ["-l"],
      cwd: "/work",
      cols: 80,
      rows: 24,
      env: { PATH: "/usr/bin", SHELL: "/opt/fish", TERM: "xterm-256color", COLORTERM: "truecolor" },
    });
  });

  test("refuses to open in a folder that is gone", async () => {
    const { service, ptys } = setup(["/bin/sh"]);
    await expect(
      service.open({ threadId, cwd: "/work", cols: 80, rows: 24 }),
    ).rejects.toMatchObject({ code: "conflict" });
    expect(ptys.spawned).toHaveLength(0);
  });

  test("a shell that cannot be started is reported in plain words", async () => {
    const { open, ptys } = setup();
    ptys.spawn = async () => {
      throw new Error("posix_spawnp failed.");
    };
    await expect(open()).rejects.toMatchObject({
      code: "internal",
      message: "The terminal could not be started.",
    });
  });

  test("batches output into one event per flush interval", async () => {
    const { open, pty, events, time } = setup();
    const terminalId = await open();
    pty().print("a");
    pty().print("b");
    pty().print("c");
    expect(events).toEqual([]);
    time.advance(TERMINAL_FLUSH_MS);
    expect(events).toEqual([{ type: "terminal.data", terminalId, data: "abc" }]);
    pty().print("d");
    time.advance(TERMINAL_FLUSH_MS);
    expect(events).toHaveLength(2);
  });

  test("a large burst is sent at once instead of waiting for the timer", async () => {
    const { open, pty, events, time } = setup();
    await open();
    pty().print("x".repeat(TERMINAL_FLUSH_LENGTH - 1));
    expect(events).toHaveLength(0);
    pty().print("y");
    expect(events).toHaveLength(1);
    expect(time.pending).toBe(0);
  });

  test("forwards input and resizes to the shell", async () => {
    const { service, open, pty } = setup();
    const terminalId = await open();
    service.write(terminalId, "ls\r");
    service.resize(terminalId, 120, 40);
    expect(pty().written).toEqual(["ls\r"]);
    expect(pty().sizes).toEqual([{ cols: 120, rows: 40 }]);
  });

  test("when the shell exits, pending output is delivered first, then the exit", async () => {
    const { service, open, pty, events } = setup();
    const terminalId = await open();
    pty().print("bye");
    pty().exit(3);
    expect(events).toEqual([
      { type: "terminal.data", terminalId, data: "bye" },
      { type: "terminal.exited", terminalId, exitCode: 3 },
    ]);
    // An exited terminal stays addressable until the UI closes it; input goes nowhere.
    service.write(terminalId, "ignored");
    expect(pty().written).toEqual([]);
    service.close(terminalId);
    expect(() => service.close(terminalId)).toThrow(/no longer open/);
  });

  test("close hangs up the shell and is silent afterwards", async () => {
    const { service, open, pty, events, time } = setup();
    const terminalId = await open();
    pty().print("unsent");
    service.close(terminalId);
    expect(pty().signals).toEqual(["SIGHUP"]);
    time.advance(TERMINAL_KILL_GRACE_MS);
    // The shell exited on SIGHUP, so no SIGKILL, and nothing was announced after the close.
    expect(pty().signals).toEqual(["SIGHUP"]);
    expect(events).toEqual([]);
  });

  test("a shell that ignores the hangup is killed after the grace period", async () => {
    const { service, open, pty, ptys, time } = setup();
    ptys.exitOnHangup = false;
    const terminalId = await open();
    service.close(terminalId);
    time.advance(TERMINAL_KILL_GRACE_MS - 1);
    expect(pty().signals).toEqual(["SIGHUP"]);
    time.advance(1);
    expect(pty().signals).toEqual(["SIGHUP", "SIGKILL"]);
  });

  test("unknown terminals are reported as not found", () => {
    const { service } = setup();
    const unknown = TerminalId.parse("nope");
    for (const attempt of [
      () => service.write(unknown, "x"),
      () => service.resize(unknown, 1, 1),
      () => service.close(unknown),
    ]) {
      expect(attempt).toThrow(expect.objectContaining({ code: "not_found" }));
    }
  });

  test("closing a thread's terminals leaves other threads' alone", async () => {
    const { service, open, pty } = setup();
    await open(threadId);
    const kept = await open(otherThreadId);
    service.closeForThread(threadId);
    expect(pty(0).signals).toEqual(["SIGHUP"]);
    expect(pty(1).signals).toEqual([]);
    service.write(kept, "still here");
    expect(pty(1).written).toEqual(["still here"]);
  });

  test("dispose kills every shell and waits for them, within bounds", async () => {
    const { service, open, pty, ptys, time } = setup();
    await open();
    ptys.exitOnHangup = false;
    await open();
    let done = false;
    const disposing = service.dispose().then(() => {
      done = true;
    });
    await Promise.resolve();
    expect(done).toBe(false);
    time.advance(TERMINAL_KILL_GRACE_MS);
    await disposing;
    expect(pty(0).signals).toEqual(["SIGHUP", "SIGKILL"]);
    expect(pty(1).signals).toEqual(["SIGHUP", "SIGKILL"]);
    expect(time.pending).toBe(0);
  });

  test("dispose with nothing open resolves at once", async () => {
    const { service, time } = setup();
    await service.dispose();
    expect(time.pending).toBe(0);
  });
});
