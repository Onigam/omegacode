/**
 * The one place the engine starts short-lived child processes (git, the editor). Always an
 * argv array, never a shell string, so paths and user input cannot be reinterpreted.
 */
import { spawn } from "node:child_process";

export interface RunOptions {
  cwd?: string;
  env: Record<string, string>;
  /** The process is killed when it runs longer than this. */
  timeoutMs: number;
  /** Stdout beyond this many bytes is dropped and the process is killed. */
  maxOutputBytes: number;
}

export interface RunResult {
  /** Null when the process was killed by a signal. */
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  /** True when stdout hit `maxOutputBytes`. */
  truncated: boolean;
}

export interface LaunchOptions {
  cwd?: string;
  env: Record<string, string>;
}

export interface ProcessRunner {
  /** Runs to completion and collects output. Rejects only when the process cannot start. */
  run(command: string, args: readonly string[], options: RunOptions): Promise<RunResult>;
  /** Starts a process the engine does not wait for. Rejects when it cannot start. */
  launch(command: string, args: readonly string[], options: LaunchOptions): Promise<void>;
}

/** Stderr is diagnostics only; a small cap keeps a chatty process from growing memory. */
const MAX_STDERR_BYTES = 64 * 1024;

export function createNodeProcessRunner(): ProcessRunner {
  return {
    run(command, args, options) {
      return new Promise<RunResult>((resolve, reject) => {
        const child = spawn(command, [...args], {
          cwd: options.cwd,
          env: options.env,
          stdio: ["ignore", "pipe", "pipe"],
        });
        const stdout: Buffer[] = [];
        const stderr: Buffer[] = [];
        let stdoutBytes = 0;
        let stderrBytes = 0;
        let timedOut = false;
        let truncated = false;

        const timer = setTimeout(() => {
          timedOut = true;
          child.kill("SIGKILL");
        }, options.timeoutMs);

        child.stdout.on("data", (chunk: Buffer) => {
          if (truncated) return;
          const room = options.maxOutputBytes - stdoutBytes;
          if (chunk.length > room) {
            stdout.push(chunk.subarray(0, room));
            stdoutBytes += room;
            truncated = true;
            child.kill("SIGKILL");
            return;
          }
          stdout.push(chunk);
          stdoutBytes += chunk.length;
        });
        child.stderr.on("data", (chunk: Buffer) => {
          if (stderrBytes >= MAX_STDERR_BYTES) return;
          stderr.push(chunk);
          stderrBytes += chunk.length;
        });
        child.on("error", (error) => {
          clearTimeout(timer);
          reject(error);
        });
        child.on("close", (exitCode) => {
          clearTimeout(timer);
          resolve({
            exitCode,
            stdout: Buffer.concat(stdout).toString("utf8"),
            stderr: Buffer.concat(stderr).toString("utf8"),
            timedOut,
            truncated,
          });
        });
      });
    },

    launch(command, args, options) {
      return new Promise<void>((resolve, reject) => {
        const child = spawn(command, [...args], {
          cwd: options.cwd,
          env: options.env,
          stdio: "ignore",
          // Its own process group: the editor must outlive the app.
          detached: true,
        });
        child.once("error", reject);
        child.once("spawn", () => {
          child.unref();
          resolve();
        });
      });
    },
  };
}
