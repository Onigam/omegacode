/**
 * The process and file system behind shell-env.ts. Kept apart so the resolution logic stays
 * pure and this file stays too small to hide a bug.
 */
import { spawn } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import type { FsProbe, RunShell } from "./shell-env.ts";

/** A profile that ignores SIGTERM is killed this long after the timeout. */
const KILL_GRACE_MS = 1000;
/** How long to keep reading after the shell exited while something still holds its stdout. */
const DRAIN_MS = 200;
/** A login shell prints its banner and our capture; far more than this is a runaway profile. */
const MAX_OUTPUT_BYTES = 4 * 1024 * 1024;

export const runShell: RunShell = (file, args, options) =>
  new Promise((resolve, reject) => {
    const child = spawn(file, [...args], {
      env: options.env,
      // Its own session: an interactive shell otherwise tries to take over the terminal the
      // app was started from, which suspends the app in development.
      detached: true,
      stdio: ["ignore", "pipe", "ignore"],
    });

    const chunks: Buffer[] = [];
    let received = 0;
    let settled = false;

    const signalGroup = (signal: NodeJS.Signals): void => {
      if (child.pid === undefined) {
        return;
      }
      try {
        // Negative pid: the whole process group, so helpers started by the profile die too.
        process.kill(-child.pid, signal);
      } catch {
        // Already gone.
      }
    };

    const finish = (exitCode: number | null, timedOut: boolean): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      child.stdout.destroy();
      resolve({ stdout: Buffer.concat(chunks).toString("utf8"), exitCode, timedOut });
    };

    const stop = (): void => {
      signalGroup("SIGTERM");
      setTimeout(() => signalGroup("SIGKILL"), KILL_GRACE_MS).unref();
      finish(null, true);
    };

    const timer = setTimeout(stop, options.timeoutMs);

    child.stdout.on("data", (chunk: Buffer) => {
      received += chunk.length;
      if (received > MAX_OUTPUT_BYTES) {
        stop();
        return;
      }
      chunks.push(chunk);
    });
    child.on("error", (error) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(error);
      }
    });
    // `close` waits for stdout to end, which never happens while a daemon started by the
    // profile keeps the pipe open; after `exit` we only wait briefly for the rest.
    child.on("exit", (code) => {
      setTimeout(() => finish(code, false), DRAIN_MS).unref();
    });
    child.on("close", (code) => finish(code, false));
  });

export const fsProbe: FsProbe = {
  listDir(path) {
    try {
      return readdirSync(path);
    } catch {
      return [];
    }
  },
  readText(path) {
    try {
      return readFileSync(path, "utf8").trim();
    } catch {
      return null;
    }
  },
};
