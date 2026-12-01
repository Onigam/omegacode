/** jsdom lacks a few browser APIs the UI (and Radix) touch; stub them once for all tests. */
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

class ObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

globalThis.ResizeObserver ??= ObserverStub;
globalThis.IntersectionObserver ??= class extends ObserverStub {
  readonly root = null;
  readonly rootMargin = "";
  readonly scrollMargin = "";
  readonly thresholds = [];
  takeRecords(): IntersectionObserverEntry[] {
    return [];
  }
};

window.matchMedia ??= (query: string) => ({
  matches: false,
  media: query,
  onchange: null,
  addEventListener() {},
  removeEventListener() {},
  addListener() {},
  removeListener() {},
  dispatchEvent: () => false,
});

Element.prototype.scrollIntoView ??= () => {};
Element.prototype.scrollTo ??= () => {};
Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => {};
Element.prototype.releasePointerCapture ??= () => {};

// jsdom's 1024px window is narrower than the app's default layout needs; use the real default.
Object.defineProperty(window, "innerWidth", { value: 1280, configurable: true, writable: true });
Object.defineProperty(window, "innerHeight", { value: 800, configurable: true, writable: true });

afterEach(() => {
  cleanup();
});
