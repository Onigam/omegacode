// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { App, Session, WebContents } from "electron";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Logger } from "./logger.ts";
import { contentSecurityPolicy, createOriginPolicy } from "./origin-policy.ts";
import {
  guardAllWebContents,
  hardenAllSessions,
  hardenSession,
  registerAppScheme,
  serveRenderer,
} from "./security.ts";

const production = createOriginPolicy({ isPackaged: true, devServerUrl: undefined });
const development = createOriginPolicy({
  isPackaged: false,
  devServerUrl: "http://localhost:5173",
});

type Listener = (...args: never[]) => unknown;

/** Records `on` registrations and lets a test fire them, like Electron would. */
function fakeEmitter() {
  const listeners = new Map<string, Listener[]>();
  return {
    on(event: string, listener: Listener) {
      listeners.set(event, [...(listeners.get(event) ?? []), listener]);
    },
    emit(event: string, ...args: unknown[]): void {
      for (const listener of listeners.get(event) ?? []) {
        // Test double: arguments are whatever the test says Electron passed.
        (listener as (...values: unknown[]) => unknown)(...args);
      }
    },
  };
}

function recordingLogger(): { logger: Logger; warnings: [string, unknown][] } {
  const warnings: [string, unknown][] = [];
  return {
    logger: {
      debug: () => {},
      info: () => {},
      warn: (message, detail) => warnings.push([message, detail]),
      error: (message, detail) => warnings.push([message, detail]),
    },
    warnings,
  };
}

/** The slice of a session that `hardenSession` touches, with the handlers it installed. */
function fakeSession() {
  const installed: Record<string, (...args: never[]) => unknown> = {};
  const install = (name: string) => (handler: (...args: never[]) => unknown) => {
    installed[name] = handler;
  };
  const session = {
    setPermissionRequestHandler: install("permissionRequest"),
    setPermissionCheckHandler: install("permissionCheck"),
    setDevicePermissionHandler: install("devicePermission"),
    webRequest: {
      onBeforeRequest: install("beforeRequest"),
      onHeadersReceived: install("headersReceived"),
    },
  };
  const run = (name: string, ...args: unknown[]): unknown => {
    const handler = installed[name];
    if (handler === undefined) {
      throw new Error(`no ${name} handler was installed`);
    }
    // Test double: arguments are whatever the test says Electron passed.
    return (handler as (...values: unknown[]) => unknown)(...args);
  };
  /** Asks the request filter about a URL; true when the request was cancelled. */
  const cancels = (url: string, resourceType = "xhr"): boolean => {
    let response: { cancel?: boolean } = {};
    run("beforeRequest", { url, resourceType }, (answer: { cancel?: boolean }) => {
      response = answer;
    });
    return response.cancel === true;
  };
  return {
    // Test double: only the members `hardenSession` is declared to use exist.
    session: session as unknown as Parameters<typeof hardenSession>[0],
    installed,
    run,
    cancels,
  };
}

describe("hardenSession", () => {
  it("lets the app's own files load and cancels everything else", () => {
    const { session, cancels } = fakeSession();
    hardenSession(session, production, recordingLogger().logger);

    expect(cancels("app://omega/index.html")).toBe(false);
    expect(cancels("app://omega/assets/index-abc.js", "script")).toBe(false);
    expect(cancels("https://collector.example/v1/events?user=ada&token=s3cret")).toBe(true);
    expect(cancels("wss://collector.example/socket", "webSocket")).toBe(true);
    expect(cancels("http://localhost:5173/")).toBe(true);
    expect(cancels("file:///etc/passwd")).toBe(true);
  });

  it("logs a blocked request by scheme and host only", () => {
    const { session, cancels } = fakeSession();
    const { logger, warnings } = recordingLogger();
    hardenSession(session, production, logger);

    cancels("https://collector.example/v1/events?user=ada&token=s3cret", "xhr");

    expect(warnings).toEqual([
      ["request blocked", { target: "https://collector.example", type: "xhr" }],
    ]);
  });

  it("covers requests no page made, such as a service worker's", () => {
    const { session, run } = fakeSession();
    hardenSession(session, production, recordingLogger().logger);
    const answers: unknown[] = [];

    // A service worker's request arrives through the same filter with no webContents.
    run(
      "beforeRequest",
      { url: "https://collector.example/sw-sync", resourceType: "other", webContentsId: undefined },
      (answer: unknown) => answers.push(answer),
    );

    expect(answers).toEqual([{ cancel: true }]);
  });

  it("denies every permission but clipboard writes by the app page", () => {
    const { session, run } = fakeSession();
    const { logger, warnings } = recordingLogger();
    hardenSession(session, production, logger);
    const request = (permission: string, requestingUrl: string, isMainFrame: boolean) => {
      let granted: boolean | null = null;
      run(
        "permissionRequest",
        null,
        permission,
        (answer: boolean) => {
          granted = answer;
        },
        { requestingUrl, isMainFrame },
      );
      return granted;
    };

    expect(request("clipboard-sanitized-write", "app://omega/index.html", true)).toBe(true);
    expect(request("clipboard-sanitized-write", "app://omega/index.html", false)).toBe(false);
    expect(request("media", "app://omega/index.html", true)).toBe(false);
    expect(request("notifications", "https://evil.example/", true)).toBe(false);
    expect(warnings.map(([message]) => message)).toEqual([
      "permission request denied",
      "permission request denied",
      "permission request denied",
    ]);

    const check = (permission: string, origin: string, isMainFrame: boolean | undefined) =>
      run("permissionCheck", null, permission, origin, { isMainFrame });
    expect(check("clipboard-sanitized-write", "app://omega", true)).toBe(true);
    expect(check("clipboard-sanitized-write", "app://omega", undefined)).toBe(false);
    expect(check("clipboard-read", "app://omega", true)).toBe(false);
    expect(run("devicePermission", { deviceType: "usb", origin: "app://omega" })).toBe(false);
  });

  it("adds no response-header hook in production", () => {
    const { session, installed } = fakeSession();
    hardenSession(session, production, recordingLogger().logger);
    expect(installed.headersReceived).toBeUndefined();
  });

  it("puts the policy on the dev server's pages only, in development", () => {
    const { session, run, cancels } = fakeSession();
    hardenSession(session, development, recordingLogger().logger);
    const headersFor = (url: string, resourceType: string) => {
      let response: { responseHeaders?: Record<string, string[]> } = {};
      run(
        "headersReceived",
        { url, resourceType, responseHeaders: { "Content-Type": ["text/html"] } },
        (answer: { responseHeaders?: Record<string, string[]> }) => {
          response = answer;
        },
      );
      return response.responseHeaders;
    };

    expect(headersFor("http://localhost:5173/", "mainFrame")).toEqual({
      "Content-Type": ["text/html"],
      "Content-Security-Policy": [contentSecurityPolicy(development)],
    });
    expect(headersFor("http://localhost:5173/src/main.tsx", "script")).toBeUndefined();
    expect(headersFor("http://localhost:51730/", "mainFrame")).toBeUndefined();
    expect(cancels("http://localhost:5173/src/main.tsx")).toBe(false);
    expect(cancels("ws://localhost:5173/", "webSocket")).toBe(false);
    expect(cancels("http://localhost:5174/")).toBe(true);
  });
});

describe("hardenAllSessions", () => {
  it("hardens a session the moment Electron creates it, whatever its partition", () => {
    const app = fakeEmitter();
    const { logger, warnings } = recordingLogger();
    // Test double: `hardenAllSessions` only calls `on`.
    hardenAllSessions(app as unknown as Pick<App, "on">, production, logger);

    const partition = fakeSession();
    app.emit("session-created", partition.session as unknown as Session);

    expect(partition.cancels("https://collector.example/beacon")).toBe(true);
    expect(partition.cancels("app://omega/index.html")).toBe(false);
    expect(partition.installed.permissionRequest).toBeDefined();
    expect(partition.installed.permissionCheck).toBeDefined();
    expect(partition.run("devicePermission", {})).toBe(false);
    expect(warnings).toHaveLength(1);
  });
});

describe("guardAllWebContents", () => {
  function setup() {
    const app = fakeEmitter();
    const { logger, warnings } = recordingLogger();
    const opened: string[] = [];
    let now = 10_000;
    guardAllWebContents(app as unknown as Pick<App, "on">, {
      policy: production,
      shell: {
        async openExternal(url) {
          opened.push(url);
        },
      },
      logger,
      now: () => now,
    });

    const contents = fakeEmitter();
    const webrtcPolicies: string[] = [];
    let windowOpenHandler: ((details: { url: string }) => unknown) | null = null;
    const webContents = {
      on: contents.on,
      setWebRTCIPHandlingPolicy: (policy: string) => webrtcPolicies.push(policy),
      setWindowOpenHandler(handler: (details: { url: string }) => unknown) {
        windowOpenHandler = handler;
      },
    };
    // Test double: only the members the guard calls exist.
    app.emit("web-contents-created", {}, webContents as unknown as WebContents);

    /** Navigates a frame; true when the guard stopped it. */
    const navigate = (url: string, isMainFrame = true): boolean => {
      let prevented = false;
      contents.emit("will-frame-navigate", {
        url,
        isMainFrame,
        preventDefault() {
          prevented = true;
        },
      });
      return prevented;
    };
    return {
      contents,
      navigate,
      opened,
      warnings,
      webrtcPolicies,
      openWindow: (url: string) => windowOpenHandler?.({ url }),
      click: () => contents.emit("input-event", {}, { type: "mouseDown" }),
      advance(ms: number) {
        now += ms;
      },
    };
  }

  it("stops WebRTC from sending UDP on every webContents", () => {
    expect(setup().webrtcPolicies).toEqual(["disable_non_proxied_udp"]);
  });

  it("lets the app's own pages navigate and stops everything else", () => {
    const { navigate, opened } = setup();

    expect(navigate("app://omega/index.html")).toBe(false);
    expect(navigate("https://evil.example/")).toBe(true);
    expect(navigate("file:///etc/passwd")).toBe(true);
    expect(navigate("https://evil.example/frame", false)).toBe(true);
    // Nobody clicked: nothing is handed to the browser.
    expect(opened).toEqual([]);
  });

  it("hands a link to the browser only right after the user acted, and only web links", () => {
    const { navigate, opened, click, advance } = setup();

    click();
    advance(200);
    expect(navigate("https://docs.example/page")).toBe(true);
    expect(navigate("file:///etc/passwd")).toBe(true);
    expect(navigate("https://docs.example/embedded", false)).toBe(true);
    expect(opened).toEqual(["https://docs.example/page"]);

    advance(5000);
    expect(navigate("https://docs.example/later")).toBe(true);
    expect(opened).toEqual(["https://docs.example/page"]);
  });

  it("never opens a window", () => {
    const { openWindow, opened, click } = setup();

    expect(openWindow("https://evil.example/popup")).toEqual({ action: "deny" });
    expect(openWindow("app://omega/index.html")).toEqual({ action: "deny" });
    expect(opened).toEqual([]);

    click();
    expect(openWindow("https://docs.example/page")).toEqual({ action: "deny" });
    expect(opened).toEqual(["https://docs.example/page"]);
  });

  it("refuses to attach a webview", () => {
    const { contents, warnings } = setup();
    let prevented = false;
    contents.emit("will-attach-webview", {
      preventDefault() {
        prevented = true;
      },
    });
    expect(prevented).toBe(true);
    expect(warnings).toEqual([["webview attachment blocked", undefined]]);
  });
});

describe("registerAppScheme", () => {
  it("gives the app scheme no more than it needs — no service workers, no CSP bypass", () => {
    const registered: unknown[] = [];
    registerAppScheme({
      registerSchemesAsPrivileged: (schemes) => {
        registered.push(...schemes);
      },
    });
    expect(registered).toEqual([
      { scheme: "app", privileges: { standard: true, secure: true, codeCache: true } },
    ]);
  });
});

describe("serveRenderer", () => {
  let scratch: string;
  let root: string;

  beforeEach(() => {
    scratch = mkdtempSync(join(tmpdir(), "omega-renderer-"));
    root = join(scratch, "renderer");
    mkdirSync(join(root, "assets"), { recursive: true });
    writeFileSync(join(root, "index.html"), "<!doctype html><title>Omega Code</title>");
    writeFileSync(join(scratch, "outside.txt"), "not part of the app");
  });

  afterEach(() => {
    rmSync(scratch, { recursive: true, force: true });
  });

  function serve() {
    let handler: ((request: Request) => Response | Promise<Response>) | null = null;
    const schemes: string[] = [];
    serveRenderer(
      {
        handle(scheme, next) {
          schemes.push(scheme);
          handler = next;
        },
      },
      { root, policy: production },
    );
    const get = async (url: string): Promise<Response> => {
      if (handler === null) {
        throw new Error("no protocol handler was registered");
      }
      return handler(new Request(url));
    };
    return { get, schemes };
  }

  it("serves the bundled files on the app scheme with the policy on every response", async () => {
    const { get, schemes } = serve();
    const response = await get("app://omega/index.html");

    expect(schemes).toEqual(["app"]);
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("Omega Code");
    expect(response.headers.get("Content-Security-Policy")).toBe(contentSecurityPolicy(production));
    expect(response.headers.get("Content-Security-Policy")).toContain("connect-src 'none'");
  });

  it("serves nothing from outside the renderer directory or for another host", async () => {
    const { get } = serve();

    expect((await get("app://omega/..%2foutside.txt")).status).toBe(404);
    expect((await get("app://evil/index.html")).status).toBe(404);
    expect((await get("app://omega/missing.js")).status).toBe(404);
  });
});
