// @vitest-environment node
import { describe, expect, it } from "vitest";
import { contentTypeFor, createAppProtocolHandler, resolveAppFile } from "./app-protocol.ts";

const ROOT = "/Applications/Omega Code.app/Contents/Resources/app.asar/out/renderer";

describe("resolveAppFile", () => {
  it.each([
    ["app://omega/index.html", `${ROOT}/index.html`],
    ["app://omega/", `${ROOT}/index.html`],
    ["app://omega", `${ROOT}/index.html`],
    ["app://omega/assets/index-abc123.js", `${ROOT}/assets/index-abc123.js`],
    ["app://omega/assets/", `${ROOT}/assets/index.html`],
    ["app://omega/assets/a%20b.svg", `${ROOT}/assets/a b.svg`],
    ["app://omega/index.html?v=1#top", `${ROOT}/index.html`],
    // Dot segments that stay inside the root are fine.
    ["app://omega/assets/../index.html", `${ROOT}/index.html`],
    ["app://omega/assets/%2e%2e/index.html", `${ROOT}/index.html`],
  ])("serves %s", (url, file) => {
    expect(resolveAppFile(url, ROOT)).toBe(file);
  });

  it.each([
    // The URL parser collapses dot segments (plain or as %2e) before we see the path.
    ["app://omega/../../../../etc/passwd", `${ROOT}/etc/passwd`],
    ["app://omega/%2e%2e/%2e%2e/secret.txt", `${ROOT}/secret.txt`],
    ["app://omega/%2e%2e", `${ROOT}/index.html`],
  ])("keeps %s inside the root", (url, file) => {
    expect(resolveAppFile(url, ROOT)).toBe(file);
  });

  it.each([
    ["app://omega/..%2f..%2f..%2fetc%2fpasswd", "encoded slashes hide the dot segments"],
    ["app://omega/%2e%2e%2f%2e%2e%2f%2e%2e%2f%2e%2e%2f%2e%2e%2f%2e%2e%2fetc/passwd", "all encoded"],
    ["app://omega/assets/..%2f..%2f..%2fmain/index.js", "the main process bundle next door"],
    ["app://omega/..%2frenderer-evil%2fx.js", "a sibling directory sharing the root's prefix"],
    ["app://omega/..%2f", "the parent directory"],
    ["app://omega/..%5c..%5cetc%5cpasswd", "backslashes"],
    ["app://omega/index.html%00.png", "NUL byte"],
    ["app://omega/%E0%A4%A", "malformed escape"],
    ["app://evil/index.html", "another host"],
    ["app://omega.evil.example/index.html", "host suffix"],
    ["app://omega@evil.example/index.html", "host in the user part"],
    ["file:///etc/passwd", "another scheme"],
    ["https://omega/index.html", "another scheme, same host"],
    ["not a url", "unparsable"],
  ])("refuses %s (%s)", (url) => {
    expect(resolveAppFile(url, ROOT)).toBeNull();
  });
});

describe("contentTypeFor", () => {
  it("knows what a Vite build emits and falls back to a download type", () => {
    expect(contentTypeFor("/r/index.html")).toBe("text/html; charset=utf-8");
    expect(contentTypeFor("/r/assets/index-abc.JS")).toBe("text/javascript; charset=utf-8");
    expect(contentTypeFor("/r/assets/font.woff2")).toBe("font/woff2");
    expect(contentTypeFor("/r/assets/unknown.bin")).toBe("application/octet-stream");
  });
});

describe("createAppProtocolHandler", () => {
  const csp = "default-src 'self'";
  const files = new Map([[`${ROOT}/index.html`, "<!doctype html>"]]);
  const reads: string[] = [];
  const handler = createAppProtocolHandler({
    root: ROOT,
    csp,
    readFile: async (path) => {
      reads.push(path);
      const content = files.get(path);
      if (content === undefined) {
        throw new Error("ENOENT");
      }
      return new TextEncoder().encode(content);
    },
  });

  it("serves a bundled file with its type and the policy header", async () => {
    const response = await handler({ url: "app://omega/index.html", method: "GET" });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(response.headers.get("content-security-policy")).toBe(csp);
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await response.text()).toBe("<!doctype html>");
  });

  it("answers HEAD without a body", async () => {
    const response = await handler({ url: "app://omega/index.html", method: "HEAD" });
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("");
  });

  it("answers 404 for a missing file", async () => {
    const response = await handler({ url: "app://omega/missing.js", method: "GET" });
    expect(response.status).toBe(404);
  });

  it("never touches the disk for a refused path or method", async () => {
    reads.length = 0;
    const traversal = await handler({ url: "app://omega/..%2f..%2fmain/index.js", method: "GET" });
    const post = await handler({ url: "app://omega/index.html", method: "POST" });
    expect(traversal.status).toBe(404);
    expect(post.status).toBe(405);
    expect(reads).toEqual([]);
  });
});
