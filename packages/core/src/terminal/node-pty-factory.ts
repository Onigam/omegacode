import { chmod } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { errorMessage } from "../event-bus.ts";
import type { Logger } from "../logger.ts";
import type { PtyFactory } from "./pty.ts";

/**
 * On macOS `node-pty` starts shells through a small `spawn-helper` binary next to its native
 * module. Package managers and app packagers routinely drop its executable bit, and the
 * symptom is every terminal failing with "posix_spawnp failed". Restoring the bit is cheap
 * and harmless, so it is done once before the first spawn; failures are ignored because the
 * file may be read-only (a signed app bundle) and already correct.
 */
async function ensureSpawnHelperExecutable(log: Logger): Promise<void> {
  try {
    const packageDir = dirname(createRequire(import.meta.url).resolve("node-pty/package.json"))
      // Inside a packaged Electron app native files live beside the archive, not in it.
      .replace("app.asar", "app.asar.unpacked");
    const candidates = [
      join(packageDir, "build", "Release", "spawn-helper"),
      join(packageDir, "build", "Debug", "spawn-helper"),
      join(packageDir, "prebuilds", `${process.platform}-${process.arch}`, "spawn-helper"),
    ];
    await Promise.allSettled(candidates.map((candidate) => chmod(candidate, 0o755)));
  } catch (error) {
    log.debug("node-pty spawn-helper not found", { error: errorMessage(error) });
  }
}

/**
 * The real pseudo-terminal. `node-pty` is a native module, so it is imported on first use
 * only: the engine and its tests never load it unless a terminal is actually opened.
 */
export function createNodePtyFactory(log: Logger): PtyFactory {
  let loading: Promise<typeof import("node-pty")> | null = null;

  function load(): Promise<typeof import("node-pty")> {
    loading ??= ensureSpawnHelperExecutable(log).then(() => import("node-pty"));
    return loading;
  }

  return {
    async spawn(options) {
      const pty = await load();
      const child = pty.spawn(options.file, options.args, {
        name: "xterm-256color",
        cols: options.cols,
        rows: options.rows,
        cwd: options.cwd,
        env: options.env,
      });
      return {
        write: (data) => child.write(data),
        resize: (cols, rows) => child.resize(cols, rows),
        kill: (signal) => child.kill(signal),
        onData: (listener) => {
          child.onData(listener);
        },
        onExit: (listener) => {
          child.onExit(({ exitCode, signal }) => listener(signal ? null : exitCode));
        },
      };
    },
  };
}
