// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  contentSecurityPolicy,
  createOriginPolicy,
  externalLinkTarget,
  followsUserAction,
  isAllowedNavigation,
  isAllowedPermission,
  isAllowedRequest,
  isTrustedSender,
  type OriginPolicy,
  parseDevServerUrl,
  rendererUrl,
} from "./origin-policy.ts";

const production: OriginPolicy = { devServer: null };
const development = createOriginPolicy({
  isPackaged: false,
  devServerUrl: "http://localhost:5173",
});

describe("createOriginPolicy", () => {
  it("uses the dev server only when the app is not packaged", () => {
    expect(development.devServer).toEqual({
      url: "http://localhost:5173/",
      origin: "http://localhost:5173",
      wsOrigin: "ws://localhost:5173",
    });
    expect(createOriginPolicy({ isPackaged: true, devServerUrl: "http://localhost:5173" })).toEqual(
      production,
    );
    expect(createOriginPolicy({ isPackaged: false, devServerUrl: undefined })).toEqual(production);
  });

  it.each([
    ["https://localhost:5173", "not plain http"],
    ["http://example.com:5173", "not this machine"],
    ["http://localhost.example.com", "only looks local"],
    ["http://user:pw@localhost:5173", "carries credentials"],
    ["file:///etc/passwd", "not http"],
    ["not a url", "unparsable"],
    ["", "empty"],
  ])("rejects %s as a dev server (%s)", (url) => {
    expect(parseDevServerUrl(url)).toBeNull();
  });

  it.each(["http://127.0.0.1:5173/", "http://[::1]:3000/"])("accepts %s", (url) => {
    expect(parseDevServerUrl(url)?.url).toBe(url);
  });
});

describe("rendererUrl", () => {
  it("is the bundled page in production and the dev server in development", () => {
    expect(rendererUrl(production)).toBe("app://omega/index.html");
    expect(rendererUrl(development)).toBe("http://localhost:5173/");
  });
});

describe("isAllowedRequest", () => {
  it.each([
    ["app://omega/index.html", true],
    ["app://omega/assets/index-abc123.js", true],
    ["app://omega/", true],
    ["data:image/png;base64,AAAA", true],
    ["blob:app://omega/2f1c7a9e-0000-4000-8000-000000000000", true],
    ["devtools://devtools/bundled/devtools_app.html", true],
    ["app://evil/index.html", false],
    ["app://omega.evil.example/index.html", false],
    ["app://omega@evil.example/index.html", false],
    ["https://example.com/", false],
    ["http://example.com/", false],
    ["https://omega/", false],
    ["http://localhost:5173/", false],
    ["http://127.0.0.1:8080/", false],
    ["ws://localhost:5173/", false],
    ["wss://example.com/socket", false],
    ["file:///etc/passwd", false],
    ["ftp://example.com/file", false],
    ["chrome://gpu", false],
    ["chrome-extension://abcdefghijklmnop/page.html", false],
    ["about:blank", false],
    ["javascript:alert(1)", false],
    ["//example.com/x", false],
    ["", false],
    ["not a url", false],
  ])("production: %s → %s", (url, allowed) => {
    expect(isAllowedRequest(url, production)).toBe(allowed);
  });

  it.each([
    ["http://localhost:5173/", true],
    ["http://localhost:5173/src/main.tsx?t=1700000000000", true],
    ["http://localhost:5173/@vite/client", true],
    ["ws://localhost:5173/?token=abc", true],
    ["data:text/css,body{}", true],
    ["blob:http://localhost:5173/2f1c7a9e-0000-4000-8000-000000000000", true],
    ["devtools://devtools/bundled/inspector.html", true],
    ["http://localhost:5174/", false],
    ["http://127.0.0.1:5173/", false],
    ["https://localhost:5173/", false],
    ["ws://localhost:5174/", false],
    ["wss://localhost:5173/", false],
    ["http://localhost:5173.evil.example/", false],
    ["http://localhost:5173@evil.example/", false],
    ["http://evil.example/?http://localhost:5173/", false],
    // Nothing loads the bundled page while the dev server is in use.
    ["app://omega/index.html", false],
    ["https://fonts.example/css2?family=Inter", false],
    ["https://registry.example/react", false],
    ["file:///Users/ada/project/index.html", false],
  ])("development: %s → %s", (url, allowed) => {
    expect(isAllowedRequest(url, development)).toBe(allowed);
  });
});

describe("isAllowedNavigation", () => {
  it.each([
    ["app://omega/index.html", production, true],
    ["app://omega/index.html#settings", production, true],
    ["https://example.com/", production, false],
    ["data:text/html,<h1>hi</h1>", production, false],
    ["blob:app://omega/2f1c7a9e", production, false],
    ["devtools://devtools/bundled/inspector.html", production, false],
    ["file:///etc/passwd", production, false],
    ["javascript:alert(1)", production, false],
    ["http://localhost:5173/", development, true],
    ["http://localhost:5173/index.html", development, true],
    ["ws://localhost:5173/", development, false],
    ["http://localhost:9999/", development, false],
    ["app://omega/index.html", development, false],
  ])("%s → %s", (url, policy, allowed) => {
    expect(isAllowedNavigation(url, policy)).toBe(allowed);
  });
});

describe("externalLinkTarget", () => {
  it.each([
    ["https://example.com/docs?q=1#top", "https://example.com/docs?q=1#top"],
    ["http://example.com", "http://example.com/"],
    ["HTTPS://EXAMPLE.COM/Path", "https://example.com/Path"],
  ])("opens %s", (url, target) => {
    expect(externalLinkTarget(url)).toBe(target);
  });

  it.each([
    "file:///Applications/Calculator.app",
    "javascript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "vscode://file/etc/passwd",
    "x-apple.systempreferences:com.apple.preference.security",
    "smb://server/share",
    "mailto:someone@example.com",
    "app://omega/index.html",
    "/relative/path",
    "",
  ])("drops %s", (url) => {
    expect(externalLinkTarget(url)).toBeNull();
  });
});

describe("followsUserAction", () => {
  it.each([
    [null, 10_000, false, "no input yet"],
    [10_000, 10_000, true, "same instant"],
    [10_000, 10_040, true, "a click, then the navigation it caused"],
    [10_000, 11_500, true, "the edge of the window"],
    [10_000, 11_501, false, "just outside the window"],
    [10_000, 70_000, false, "input a minute ago"],
    [10_000, 9_000, false, "a clock that went backwards"],
  ])("last input %s, now %s → %s (%s)", (lastInputAt, now, expected, _why) => {
    expect(followsUserAction(lastInputAt, now)).toBe(expected);
  });
});

describe("isTrustedSender", () => {
  it.each([
    [{ origin: "app://omega", isTopLevel: true }, production, true],
    [{ origin: "app://omega", isTopLevel: false }, production, false],
    [{ origin: "https://example.com", isTopLevel: true }, production, false],
    [{ origin: "http://localhost:5173", isTopLevel: true }, production, false],
    [{ origin: "null", isTopLevel: true }, production, false],
    [{ origin: "file://", isTopLevel: true }, production, false],
    [null, production, false],
    [{ origin: "http://localhost:5173", isTopLevel: true }, development, true],
    [{ origin: "http://localhost:5173", isTopLevel: false }, development, false],
    [{ origin: "http://localhost:5174", isTopLevel: true }, development, false],
    [{ origin: "app://omega", isTopLevel: true }, development, false],
  ])("%j → %s", (frame, policy, trusted) => {
    expect(isTrustedSender(frame, policy)).toBe(trusted);
  });
});

describe("contentSecurityPolicy", () => {
  it("is the strict policy in production", () => {
    expect(contentSecurityPolicy(production)).toBe(
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
        "img-src 'self' data: blob:; font-src 'self'; connect-src 'none'; object-src 'none'; " +
        "base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    );
  });

  it("relaxes only scripts and connections for the dev server", () => {
    const strict = contentSecurityPolicy(production).split("; ");
    const relaxed = contentSecurityPolicy(development).split("; ");
    const changed = relaxed.filter((directive, index) => directive !== strict[index]);
    expect(changed).toEqual([
      "script-src 'self' 'unsafe-inline'",
      "connect-src 'self' ws://localhost:5173",
    ]);
    expect(contentSecurityPolicy(development)).not.toContain("unsafe-eval");
  });
});

describe("isAllowedPermission", () => {
  it.each([
    ["clipboard-sanitized-write", "app://omega/", true, production, true],
    ["clipboard-sanitized-write", "app://omega", true, production, true],
    ["clipboard-sanitized-write", "http://localhost:5173/", true, development, true],
    // Only the app's own page, and only its top-level frame.
    ["clipboard-sanitized-write", "http://localhost:5173/", true, production, false],
    ["clipboard-sanitized-write", "https://example.com/", true, production, false],
    ["clipboard-sanitized-write", "app://omega/", false, production, false],
    ["clipboard-sanitized-write", null, true, production, false],
    ["clipboard-sanitized-write", "not a url", true, production, false],
    // Nothing else is ever granted, even to the app page.
    ["clipboard-read", "app://omega/", true, production, false],
    ["notifications", "app://omega/", true, production, false],
    ["media", "app://omega/", true, production, false],
    ["geolocation", "app://omega/", true, production, false],
    ["openExternal", "app://omega/", true, production, false],
  ] as const)("%s from %s (top level: %s)", (permission, origin, isTopLevel, policy, expected) => {
    expect(isAllowedPermission(permission, origin, isTopLevel, policy)).toBe(expected);
  });
});
