// @vitest-environment node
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
  it("makes every host name unresolvable in production", () => {
    expect(applied(production)).toEqual([
      ["host-resolver-rules", "MAP * ~NOTFOUND"],
      ["no-proxy-server", undefined],
      ["disable-speech-api", undefined],
    ]);
  });

  it("exempts only the dev server host in development", () => {
    expect(applied(development)[0]).toEqual([
      "host-resolver-rules",
      "MAP * ~NOTFOUND, EXCLUDE localhost",
    ]);
  });

  it("says what each switch prevents", () => {
    for (const entry of privacySwitches(production)) {
      expect(entry.prevents.length).toBeGreaterThan(20);
    }
  });
});
