// @vitest-environment node
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { createOriginPolicy } from "./origin-policy.ts";
import { applyPrivacySwitches, privacySwitches } from "./privacy-switches.ts";

const production = createOriginPolicy({ isPackaged: true, devServerUrl: undefined });
const development = createOriginPolicy({
  isPackaged: false,
  devServerUrl: "http://localhost:5173",
});

function applied(policy: typeof production): [string, string | undefined][] {
  const calls: [string, string | undefined][] = [];
  applyPrivacySwitches({ appendSwitch: (name, value) => calls.push([name, value]) }, policy);
  return calls;
}

describe("privacy switches", () => {
  it("resolves no host name and sends every connection to a closed local port in production", () => {
    expect(applied(production)).toEqual([
      ["host-resolver-rules", "MAP * ~NOTFOUND"],
      ["proxy-server", "socks5://127.0.0.1:1"],
      ["proxy-bypass-list", "<-loopback>"],
      ["disable-speech-api", undefined],
    ]);
  });

  it("exempts only the dev server host in development", () => {
    expect(applied(development)).toEqual([
      ["host-resolver-rules", "MAP * ~NOTFOUND, EXCLUDE localhost"],
      ["proxy-server", "socks5://127.0.0.1:1"],
      ["proxy-bypass-list", "<-loopback>;localhost"],
      ["disable-speech-api", undefined],
    ]);
  });

  it("names the dev server host the way it was given", () => {
    const loopback = createOriginPolicy({ isPackaged: false, devServerUrl: "http://[::1]:5173" });
    expect(applied(loopback).slice(0, 3)).toEqual([
      ["host-resolver-rules", "MAP * ~NOTFOUND, EXCLUDE [::1]"],
      ["proxy-server", "socks5://127.0.0.1:1"],
      ["proxy-bypass-list", "<-loopback>;[::1]"],
    ]);
  });

  it("never turns the proxy off again: that switch would win over the black hole", () => {
    for (const policy of [production, development]) {
      expect(applied(policy).map(([name]) => name)).not.toContain("no-proxy-server");
    }
  });

  // Chromium silently ignores a switch it does not know, so a misspelt or Chrome-only name
  // would be a promise nothing keeps. Switch names sit in the framework binary as C strings.
  const electronDir = dirname(createRequire(import.meta.url).resolve("electron/package.json"));
  const framework = join(
    electronDir,
    "dist/Electron.app/Contents/Frameworks/Electron Framework.framework/Versions/A/Electron Framework",
  );
  // Electron's binary is downloaded on first use; without it there is nothing to check against.
  it.skipIf(!existsSync(framework))("uses only switches this Electron knows", () => {
    const binary = readFileSync(framework);
    const known = (name: string): boolean => binary.includes(Buffer.from(`\0${name}\0`));

    expect(known("omega-code-made-up-switch")).toBe(false);
    for (const { name } of privacySwitches(production)) {
      expect([name, known(name)]).toEqual([name, true]);
    }
  });
});
