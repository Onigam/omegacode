// @vitest-environment node
import { describe, expect, it } from "vitest";
import { forbiddenLaunchSwitches } from "./launch-switches.ts";

const APP = "/Applications/Omega Code.app/Contents/MacOS/Omega Code";

describe("forbiddenLaunchSwitches", () => {
  it.each<[string, string[]]>([
    ["--remote-debugging-port=9222", ["remote-debugging-port"]],
    ["--remote-debugging-port", ["remote-debugging-port"]],
    ["--remote-debugging-pipe", ["remote-debugging-pipe"]],
    ["--remote-debugging-address=0.0.0.0", ["remote-debugging-address"]],
    ["--inspect", ["inspect"]],
    ["--inspect=127.0.0.1:9229", ["inspect"]],
    ["--inspect-brk", ["inspect-brk"]],
    ["--inspect-brk=9229", ["inspect-brk"]],
    ["--inspect_brk", ["inspect-brk"]],
    ["--inspect-port=9229", ["inspect-port"]],
    ["--inspect-wait", ["inspect-wait"]],
    ["--js-flags=--expose-gc", ["js-flags"]],
    // Chromium also accepts a single dash, and a debugger does not care about case.
    ["-remote-debugging-port=9222", ["remote-debugging-port"]],
    ["--Remote-Debugging-Port=9222", ["remote-debugging-port"]],
  ])("refuses %s", (argument, names) => {
    expect(forbiddenLaunchSwitches([APP, argument])).toEqual(names);
  });

  it.each([
    [[APP]],
    [[APP, "--user-data-dir=/tmp/profile"]],
    [[APP, "--inspector"]],
    [[APP, "--no-remote-debugging"]],
    [[APP, "inspect"]],
    [[APP, "/Users/ada/--inspect"]],
    [[APP, "--user-data-dir=--inspect"]],
  ])("accepts %j", (argv) => {
    expect(forbiddenLaunchSwitches(argv)).toEqual([]);
  });

  it("finds a switch anywhere, reports each name once and never its value", () => {
    const found = forbiddenLaunchSwitches([
      APP,
      "--user-data-dir=/tmp/profile",
      "--",
      "--remote-debugging-port=9222",
      "--remote-debugging-port=9333",
      "--js-flags=--secret",
    ]);
    expect(found).toEqual(["remote-debugging-port", "js-flags"]);
  });
});
