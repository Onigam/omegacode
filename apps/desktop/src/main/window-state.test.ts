// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  type Bounds,
  createWindowStateStore,
  DEFAULT_WINDOW_STATE,
  parseWindowState,
  resolveInitialBounds,
} from "./window-state.ts";

const SIZE = { width: 1280, height: 800, minWidth: 960, minHeight: 600 };
const LAPTOP: Bounds = { x: 0, y: 25, width: 1512, height: 919 };
const EXTERNAL_LEFT: Bounds = { x: -2560, y: 25, width: 2560, height: 1415 };

describe("parseWindowState", () => {
  it("reads a saved state", () => {
    const text = JSON.stringify({
      bounds: { x: 10, y: 40, width: 1400, height: 900 },
      theme: "dark",
    });
    expect(parseWindowState(text)).toEqual({
      bounds: { x: 10, y: 40, width: 1400, height: 900 },
      theme: "dark",
    });
  });

  it.each([
    [null, "no file"],
    ["", "empty file"],
    ["{not json", "corrupt file"],
    ["[]", "wrong shape"],
    ['"a string"', "wrong type"],
  ])("falls back to the defaults for %j (%s)", (text, _reason) => {
    expect(parseWindowState(text)).toEqual(DEFAULT_WINDOW_STATE);
  });

  it("keeps the valid half when the other half is invalid", () => {
    const badBounds = JSON.stringify({ bounds: { x: "left", y: 0, width: -5 }, theme: "light" });
    expect(parseWindowState(badBounds)).toEqual({ bounds: null, theme: "light" });

    const badTheme = JSON.stringify({
      bounds: { x: 1, y: 2, width: 1000, height: 700 },
      theme: "neon",
    });
    expect(parseWindowState(badTheme)).toEqual({
      bounds: { x: 1, y: 2, width: 1000, height: 700 },
      theme: "system",
    });
  });

  it("rejects fractional or non-finite numbers", () => {
    for (const width of [1000.5, null, "1e999"]) {
      const text = JSON.stringify({ bounds: { x: 0, y: 0, width, height: 700 }, theme: "system" });
      expect(parseWindowState(text).bounds).toBeNull();
    }
  });
});

describe("resolveInitialBounds", () => {
  it("uses the default size, unpositioned, on first launch", () => {
    expect(resolveInitialBounds(null, [LAPTOP], SIZE)).toEqual({ width: 1280, height: 800 });
  });

  it("restores bounds that are on a display", () => {
    const saved = { x: 100, y: 80, width: 1300, height: 820 };
    expect(resolveInitialBounds(saved, [LAPTOP], SIZE)).toEqual(saved);
  });

  it("restores bounds on a second display with negative coordinates", () => {
    const saved = { x: -2000, y: 200, width: 1300, height: 820 };
    expect(resolveInitialBounds(saved, [LAPTOP, EXTERNAL_LEFT], SIZE)).toEqual(saved);
  });

  it("ignores bounds on a display that is no longer connected", () => {
    const saved = { x: -2000, y: 200, width: 1300, height: 820 };
    expect(resolveInitialBounds(saved, [LAPTOP], SIZE)).toEqual({ width: 1280, height: 800 });
  });

  it.each([
    [{ x: 1500, y: 100, width: 1300, height: 820 }, "only a sliver on the right edge"],
    [{ x: -1250, y: 100, width: 1300, height: 820 }, "only a sliver on the left edge"],
    [{ x: 100, y: 940, width: 1300, height: 820 }, "title strip below the screen"],
    [{ x: 100, y: -40, width: 1300, height: 820 }, "title strip above the screen"],
    [{ x: 50_000, y: 50_000, width: 1300, height: 820 }, "nowhere near a display"],
  ])("ignores %j (%s)", (saved) => {
    expect(resolveInitialBounds(saved, [LAPTOP], SIZE)).toEqual({ width: 1280, height: 800 });
  });

  it("keeps a window that hangs off the edge but can still be grabbed", () => {
    const saved = { x: 1200, y: 600, width: 1300, height: 820 };
    expect(resolveInitialBounds(saved, [LAPTOP], SIZE)).toEqual(saved);
  });

  it("never opens smaller than the minimum size", () => {
    const saved = { x: 100, y: 80, width: 300, height: 200 };
    expect(resolveInitialBounds(saved, [LAPTOP], SIZE)).toEqual({
      x: 100,
      y: 80,
      width: 960,
      height: 600,
    });
  });

  it("falls back to the defaults when no display is reported", () => {
    const saved = { x: 100, y: 80, width: 1300, height: 820 };
    expect(resolveInitialBounds(saved, [], SIZE)).toEqual({ width: 1280, height: 800 });
  });
});

describe("createWindowStateStore", () => {
  function memoryFiles(initial: string | null) {
    const files = {
      text: initial,
      readText: () => files.text,
      writeText: (text: string) => {
        files.text = text;
      },
    };
    return files;
  }

  it("merges updates into the saved state", () => {
    const files = memoryFiles(JSON.stringify({ bounds: null, theme: "dark" }));
    const store = createWindowStateStore(files, () => {});

    store.update({ bounds: { x: 1, y: 2, width: 1000, height: 700 } });

    expect(store.read()).toEqual({
      bounds: { x: 1, y: 2, width: 1000, height: 700 },
      theme: "dark",
    });
    expect(parseWindowState(files.text)).toEqual(store.read());
  });

  it("reports a failed write and keeps working", () => {
    const errors: unknown[] = [];
    const failure = new Error("EACCES");
    const store = createWindowStateStore(
      {
        readText: () => null,
        writeText: () => {
          throw failure;
        },
      },
      (error) => errors.push(error),
    );

    store.update({ theme: "light" });

    expect(errors).toEqual([failure]);
    expect(store.read().theme).toBe("light");
  });
});
