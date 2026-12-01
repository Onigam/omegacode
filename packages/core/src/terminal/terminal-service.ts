/**
 * Interactive shells for the terminal panel, one pseudo-terminal each, multiplexed over the
 * engine's event channel as `terminal.data` / `terminal.exited`.
 */
import { existsSync } from "node:fs";
import type { TerminalId, ThreadId } from "@omegacode/contracts";
import { buildUserProcessEnv } from "../agent-env.ts";
import type { CancelTimer, Timers } from "../deps.ts";
import { EngineError } from "../errors.ts";
import { type EventBus, errorMessage } from "../event-bus.ts";
import type { IdFactory } from "../ids.ts";
import type { Logger } from "../logger.ts";
import type { PtyFactory, PtyProcess } from "./pty.ts";

export interface OpenTerminalOptions {
  threadId: ThreadId;
  cwd: string;
  cols: number;
  rows: number;
}

export interface TerminalService {
  open(options: OpenTerminalOptions): Promise<TerminalId>;
  /** These three throw `not_found` for a terminal that was never opened or already closed. */
  write(terminalId: TerminalId, data: string): void;
  resize(terminalId: TerminalId, cols: number, rows: number): void;
  close(terminalId: TerminalId): void;
  /** Closes every terminal of a thread that is going away. */
  closeForThread(threadId: ThreadId): void;
  /** Kills everything and waits (briefly) for the shells to go. */
  dispose(): Promise<void>;
}

export interface TerminalServiceDeps {
  ptyFactory: PtyFactory;
  bus: EventBus;
  timers: Timers;
  ids: IdFactory;
  /** The host environment. */
  env: Record<string, string>;
  log: Logger;
  /** Replaces the filesystem check, in tests. */
  exists?: (path: string) => boolean;
}

/** About half a frame: output feels immediate and a busy build still batches well. */
export const TERMINAL_FLUSH_MS = 8;
/** In UTF-16 code units. Past this the buffer is sent without waiting for the timer. */
export const TERMINAL_FLUSH_LENGTH = 64 * 1024;
/** How long a shell gets to exit after SIGHUP before it is killed. */
export const TERMINAL_KILL_GRACE_MS = 1000;

const FALLBACK_SHELLS = ["/bin/zsh", "/bin/bash", "/bin/sh"];

export function resolveShell(
  env: Readonly<Record<string, string>>,
  exists: (path: string) => boolean,
): string {
  const candidates = env.SHELL ? [env.SHELL, ...FALLBACK_SHELLS] : FALLBACK_SHELLS;
  return candidates.find((candidate) => exists(candidate)) ?? "/bin/sh";
}

interface Terminal {
  id: TerminalId;
  threadId: ThreadId;
  pty: PtyProcess;
  buffer: string[];
  buffered: number;
  cancelFlush: CancelTimer | null;
  cancelKill: CancelTimer | null;
  exited: boolean;
  /** Closed by the UI: no further events are sent for it. */
  closed: boolean;
}

export function createTerminalService(deps: TerminalServiceDeps): TerminalService {
  const { bus, timers, log } = deps;
  const exists = deps.exists ?? existsSync;
  /** Terminals the UI can address. An exited one stays until it is closed. */
  const open = new Map<TerminalId, Terminal>();
  /** Closed terminals whose shell has not exited yet. */
  const closing = new Set<Terminal>();
  let exitWaiters: (() => void)[] = [];
  let disposed = false;

  function flush(terminal: Terminal): void {
    terminal.cancelFlush?.();
    terminal.cancelFlush = null;
    if (terminal.buffer.length === 0) return;
    const data = terminal.buffer.join("");
    terminal.buffer = [];
    terminal.buffered = 0;
    if (!terminal.closed && !disposed)
      bus.emit({ type: "terminal.data", terminalId: terminal.id, data });
  }

  function receive(terminal: Terminal, data: string): void {
    terminal.buffer.push(data);
    terminal.buffered += data.length;
    if (terminal.buffered >= TERMINAL_FLUSH_LENGTH) flush(terminal);
    else terminal.cancelFlush ??= timers.setTimeout(() => flush(terminal), TERMINAL_FLUSH_MS);
  }

  function exitedWith(terminal: Terminal, exitCode: number | null): void {
    flush(terminal);
    terminal.exited = true;
    terminal.cancelKill?.();
    terminal.cancelKill = null;
    closing.delete(terminal);
    if (!terminal.closed && !disposed) {
      bus.emit({ type: "terminal.exited", terminalId: terminal.id, exitCode });
    }
    for (const wake of exitWaiters) wake();
  }

  function signal(terminal: Terminal, name: "SIGHUP" | "SIGKILL"): void {
    if (terminal.exited) return;
    try {
      terminal.pty.kill(name);
    } catch (error) {
      // The process can exit between the check and the signal.
      log.debug("terminal signal failed", { signal: name, error: errorMessage(error) });
    }
  }

  function close(terminal: Terminal): void {
    open.delete(terminal.id);
    terminal.closed = true;
    terminal.cancelFlush?.();
    terminal.cancelFlush = null;
    terminal.buffer = [];
    if (terminal.exited) return;
    closing.add(terminal);
    // SIGHUP is what a closing terminal window sends: shells pass it on to their jobs.
    signal(terminal, "SIGHUP");
    terminal.cancelKill = timers.setTimeout(
      () => signal(terminal, "SIGKILL"),
      TERMINAL_KILL_GRACE_MS,
    );
  }

  async function spawn(options: OpenTerminalOptions): Promise<PtyProcess> {
    try {
      return await deps.ptyFactory.spawn({
        file: resolveShell(deps.env, exists),
        // A login shell, so the user's profile (PATH, version managers) is loaded as in
        // their own terminal.
        args: ["-l"],
        cwd: options.cwd,
        env: {
          ...buildUserProcessEnv(deps.env),
          TERM: "xterm-256color",
          COLORTERM: "truecolor",
        },
        cols: options.cols,
        rows: options.rows,
      });
    } catch (error) {
      // The cause (a native module that did not load, a shell that will not start) goes to
      // the log; the user gets a sentence.
      log.error("terminal could not be started", { error: errorMessage(error) });
      throw new EngineError("internal", "The terminal could not be started.");
    }
  }

  function required(terminalId: TerminalId): Terminal {
    const terminal = open.get(terminalId);
    if (!terminal) throw new EngineError("not_found", "This terminal is no longer open.");
    return terminal;
  }

  return {
    async open(options) {
      if (!exists(options.cwd)) {
        throw new EngineError("conflict", "The thread's folder no longer exists.");
      }
      const pty = await spawn(options);
      const terminal: Terminal = {
        id: deps.ids.terminal(),
        threadId: options.threadId,
        pty,
        buffer: [],
        buffered: 0,
        cancelFlush: null,
        cancelKill: null,
        exited: false,
        closed: false,
      };
      open.set(terminal.id, terminal);
      pty.onData((data) => receive(terminal, data));
      pty.onExit((exitCode) => exitedWith(terminal, exitCode));
      // The engine may have shut down while the shell was starting.
      if (disposed) close(terminal);
      return terminal.id;
    },
    write(terminalId, data) {
      const terminal = required(terminalId);
      if (!terminal.exited) terminal.pty.write(data);
    },
    resize(terminalId, cols, rows) {
      const terminal = required(terminalId);
      if (!terminal.exited) terminal.pty.resize(cols, rows);
    },
    close(terminalId) {
      close(required(terminalId));
    },
    closeForThread(threadId) {
      for (const terminal of [...open.values()]) {
        if (terminal.threadId === threadId) close(terminal);
      }
    },
    async dispose() {
      disposed = true;
      for (const terminal of [...open.values()]) close(terminal);
      if (closing.size === 0) return;
      // Wait for the shells to exit; the SIGKILL scheduled by `close` bounds the wait.
      await new Promise<void>((resolve) => {
        const finish = () => {
          cancelDeadline();
          exitWaiters = [];
          resolve();
        };
        const cancelDeadline = timers.setTimeout(finish, TERMINAL_KILL_GRACE_MS * 2);
        exitWaiters.push(() => {
          if (closing.size === 0) finish();
        });
      });
    },
  };
}
