/**
 * Command-line switches a packaged app refuses to start with.
 *
 * Each of them opens a debugging socket on this machine or changes how code runs: with
 * `--remote-debugging-port` any local process could drive the window, and through its
 * bridge the engine and its terminals. The Electron fuses (electron-builder.yml) already
 * make the Node ones inert; Chromium's have no fuse, so the app checks for them itself,
 * before anything else runs, and exits.
 */

/** A switch is refused when its name is one of these or continues one of them with `-`. */
const FORBIDDEN_FAMILIES = ["inspect", "remote-debugging", "js-flags"];

function switchName(argument: string): string | null {
  const match = /^--?([^=]+)/.exec(argument);
  // Node reads `--inspect_brk` as `--inspect-brk`.
  return match?.[1] === undefined ? null : match[1].toLowerCase().replaceAll("_", "-");
}

/**
 * The names (never the values) of the forbidden switches in `argv`. Every argument is
 * looked at, wherever it stands: the app takes no arguments of its own, so there is nothing
 * a stricter reading could break.
 */
export function forbiddenLaunchSwitches(argv: readonly string[]): string[] {
  const found = new Set<string>();
  for (const argument of argv) {
    const name = switchName(argument);
    if (
      name !== null &&
      FORBIDDEN_FAMILIES.some((family) => name === family || name.startsWith(`${family}-`))
    ) {
      found.add(name);
    }
  }
  return [...found];
}
