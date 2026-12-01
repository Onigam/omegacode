/**
 * Main process entry. Two things happen here before any other code — ours or a
 * dependency's — is loaded:
 *
 * 1. The network guard goes in (network-guard.ts), so nothing that runs later can hold a
 *    reference to an unguarded socket function.
 * 2. A packaged app started with a debugging switch exits. This module runs before Chromium
 *    opens the port `--remote-debugging-port` asks for, so the port never exists.
 *
 * The rest of the app is imported dynamically for that reason: static imports are hoisted,
 * and the bundled dependencies would be evaluated first. Electron holds `ready` back until
 * this module, including the awaited import, has finished.
 */
import { app } from "electron";
import { forbiddenLaunchSwitches } from "./launch-switches.ts";
import { installNetworkGuard } from "./network-guard.ts";

const networkGuard = installNetworkGuard();

// Development keeps its debugger: `electron-vite dev --inspect` is how the main process is
// debugged, and an unpackaged build is not what users run.
const forbidden = app.isPackaged ? forbiddenLaunchSwitches(process.argv) : [];

if (forbidden.length > 0) {
  for (const name of forbidden) {
    app.commandLine.removeSwitch(name);
  }
  const names = forbidden.map((name) => `--${name}`).join(", ");
  process.stderr.write(`Omega Code does not start with debugging switches (${names}).\n`);
  app.exit(1);
} else {
  const { start } = await import("./main.ts");
  start({ networkGuard, mainDir: import.meta.dirname });
}
