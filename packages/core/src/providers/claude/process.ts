/**
 * Spawning Claude Code in its own process group, and making sure the group is gone.
 *
 * Why not the SDK's default spawn: its `close()` signals only the CLI itself. Children the
 * CLI started (MCP servers, a shell still running a command) can outlive it. Started as a
 * group leader (`detached`), the CLI and everything it spawned can be signalled together
 * through the negative pid once the CLI has exited or refuses to.
 *
 * The CLI still exits on its own when the app dies, because its stdin pipe closes.
 */
import { spawn as nodeSpawn } from "node:child_process";
import type { Readable } from "node:stream";
import type { SpawnedProcess, SpawnOptions } from "./sdk.ts";

/** Enough stderr to explain a failed start, small enough to show in the UI. */
const STDERR_TAIL_CHARS = 2_048;
/** How long a group that was sent SIGKILL gets to be reaped before we stop waiting. */
const KILL_CONFIRM_MS = 1_000;

export type TrackedChild = SpawnedProcess & { readonly pid?: number | undefined; stderr: Readable };

export interface ProcessDeps {
  /** Starts the CLI as the leader of a new process group, with all three stdio pipes. */
  spawnGroupLeader(options: SpawnOptions): TrackedChild;
  /** Sends a signal to a pid, or to a whole process group when the pid is negative. */
  kill(pid: number, signal: NodeJS.Signals): void;
}

export const systemProcessDeps: ProcessDeps = {
  spawnGroupLeader: (options) =>
    nodeSpawn(options.command, options.args, {
      ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
      env: options.env,
      signal: options.signal,
      stdio: ["pipe", "pipe", "pipe"],
      detached: true,
      windowsHide: true,
    }),
  kill: (pid, signal) => {
    process.kill(pid, signal);
  },
};

export interface ProcessTracker {
  /** Pass to the SDK as `spawnClaudeCodeProcess`. */
  readonly spawn: (options: SpawnOptions) => SpawnedProcess;
  /** Pid of the CLI once spawned. Safe to log: it identifies nothing about the user. */
  readonly pid: number | null;
  /** Last stderr output of the CLI. For error messages shown to the user, never for logs. */
  stderrTail(): string;
  /**
   * Resolves when the CLI has exited, at once if it never started. If it is still running
   * after `graceMs` its whole process group is killed.
   */
  ensureGone(graceMs: number): Promise<void>;
}

export function createProcessTracker(deps: ProcessDeps = systemProcessDeps): ProcessTracker {
  let pid: number | null = null;
  let stderr = "";
  let exited = true;
  let onExit: Promise<void> = Promise.resolve();

  const killGroup = () => {
    if (pid === null) return;
    try {
      deps.kill(-pid, "SIGKILL");
    } catch {
      // ESRCH: nothing is left in the group, which is the goal.
    }
  };

  const waitFor = async (ms: number) => {
    let timer: NodeJS.Timeout | undefined;
    const timedOut = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, ms);
    });
    await Promise.race([onExit, timedOut]);
    clearTimeout(timer);
  };

  return {
    get pid() {
      return pid;
    },
    spawn(options) {
      const child = deps.spawnGroupLeader(options);
      pid = child.pid ?? null;
      exited = false;
      onExit = new Promise((resolve) => {
        const settle = () => {
          if (exited) return;
          exited = true;
          // Whatever the CLI left running in its group goes with it.
          killGroup();
          resolve();
        };
        child.once("exit", settle);
        // A failed spawn reports "error" and never "exit".
        child.once("error", settle);
      });
      // Always drained, so a chatty CLI cannot block on a full pipe.
      child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
        stderr = (stderr + chunk).slice(-STDERR_TAIL_CHARS);
      });
      return child;
    },
    stderrTail() {
      return stderr.trim();
    },
    async ensureGone(graceMs) {
      if (exited) return;
      await waitFor(graceMs);
      if (exited) return;
      killGroup();
      await waitFor(KILL_CONFIRM_MS);
    },
  };
}
