// @vitest-environment node
import { afterEach, describe, expect, it } from "vitest";
import { removeGlobals, WEBRTC_GLOBALS } from "./remove-globals.ts";

describe("removeGlobals", () => {
  const planted = ["OmegaTestPeerConnection", "OmegaTestDataChannel", "OmegaTestKept"];

  afterEach(() => {
    for (const name of planted) {
      Reflect.deleteProperty(globalThis, name);
    }
  });

  it("deletes the named globals and nothing else", () => {
    for (const name of planted) {
      Reflect.set(globalThis, name, class {});
    }

    removeGlobals(["OmegaTestPeerConnection", "OmegaTestDataChannel", "OmegaTestNeverThere"]);

    expect(Reflect.has(globalThis, "OmegaTestPeerConnection")).toBe(false);
    expect(Reflect.has(globalThis, "OmegaTestDataChannel")).toBe(false);
    expect(Reflect.has(globalThis, "OmegaTestKept")).toBe(true);
  });

  it("still works when rebuilt from its source text, which is how it reaches the page", () => {
    Reflect.set(globalThis, "OmegaTestPeerConnection", class {});
    const rebuilt: unknown = new Function(`return (${removeGlobals.toString()});`)();
    if (typeof rebuilt !== "function") {
      throw new Error("the source text did not evaluate to a function");
    }

    rebuilt(["OmegaTestPeerConnection"]);

    expect(Reflect.has(globalThis, "OmegaTestPeerConnection")).toBe(false);
  });

  it("names every way a page can open a peer connection", () => {
    expect(WEBRTC_GLOBALS).toEqual([
      "RTCPeerConnection",
      "webkitRTCPeerConnection",
      "RTCDataChannel",
    ]);
  });
});
