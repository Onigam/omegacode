/**
 * Applies the privacy and security rules to Electron. The decisions themselves live in
 * origin-policy.ts (pure, tested); this file only wires them to the session, the protocol
 * and every webContents.
 */
import { readFile } from "node:fs/promises";
import type { App, Protocol, Session, Shell, WebContents } from "electron";
import { APP_SCHEME_REGISTRATION, createAppProtocolHandler } from "./app-protocol.ts";
import type { Logger } from "./logger.ts";
import {
  APP_SCHEME,
  contentSecurityPolicy,
  externalLinkTarget,
  followsUserAction,
  isAllowedNavigation,
  isAllowedPermission,
  isAllowedRequest,
  type OriginPolicy,
} from "./origin-policy.ts";

/** Must run before the app is ready: schemes cannot be made privileged afterwards. */
export function registerAppScheme(protocol: Pick<Protocol, "registerSchemesAsPrivileged">): void {
  protocol.registerSchemesAsPrivileged([APP_SCHEME_REGISTRATION]);
}

/** Serves the built renderer at `app://omega`, with the policy header on every response. */
export function serveRenderer(
  protocol: Pick<Protocol, "handle">,
  options: { root: string; policy: OriginPolicy },
): void {
  const handler = createAppProtocolHandler({
    root: options.root,
    csp: contentSecurityPolicy(options.policy),
    // Electron's fs reads transparently from inside app.asar.
    readFile,
  });
  protocol.handle(APP_SCHEME, (request) => handler(request));
}

/** Scheme and host only: enough to see what was blocked without recording a full URL. */
function describeTarget(rawUrl: string): string {
  try {
    const url = new URL(rawUrl);
    return `${url.protocol}//${url.host}`;
  } catch {
    return "unparsable";
  }
}

/**
 * Hardens every session Electron ever creates, not only the default one: a window opened
 * with a `partition`, or anything else that asks for its own session, gets the same rules
 * the moment the session exists. Register before the app is ready.
 */
export function hardenAllSessions(
  app: Pick<App, "on">,
  policy: OriginPolicy,
  logger: Logger,
): void {
  app.on("session-created", (session) => hardenSession(session, policy, logger));
}

/**
 * Locks down a session before any window uses it:
 * - every permission request and check is denied, except clipboard writes by the app page;
 * - every request that is not to the app's own origin is cancelled — the filter is the
 *   session's, so it also sees requests made by workers and service workers (which the
 *   `app:` scheme cannot register anyway: it is not given that privilege);
 * - in development, the dev server's pages get the Content-Security-Policy as a header
 *   (in production the `app://` handler sends it).
 */
export function hardenSession(
  session: Pick<
    Session,
    | "setPermissionRequestHandler"
    | "setPermissionCheckHandler"
    | "setDevicePermissionHandler"
    | "webRequest"
  >,
  policy: OriginPolicy,
  logger: Logger,
): void {
  session.setPermissionRequestHandler((_contents, permission, callback, details) => {
    const allowed = isAllowedPermission(
      permission,
      details.requestingUrl ?? null,
      details.isMainFrame,
      policy,
    );
    if (!allowed) {
      logger.warn("permission request denied", { permission });
    }
    callback(allowed);
  });
  session.setPermissionCheckHandler((_contents, permission, requestingOrigin, details) =>
    isAllowedPermission(permission, requestingOrigin, details.isMainFrame ?? false, policy),
  );
  session.setDevicePermissionHandler(() => false);

  session.webRequest.onBeforeRequest((details, callback) => {
    if (isAllowedRequest(details.url, policy)) {
      callback({});
      return;
    }
    logger.warn("request blocked", {
      target: describeTarget(details.url),
      type: details.resourceType,
    });
    callback({ cancel: true });
  });

  const devServer = policy.devServer;
  if (devServer !== null) {
    const csp = contentSecurityPolicy(policy);
    session.webRequest.onHeadersReceived((details, callback) => {
      if (details.resourceType !== "mainFrame" || !details.url.startsWith(`${devServer.origin}/`)) {
        callback({});
        return;
      }
      callback({
        responseHeaders: { ...details.responseHeaders, "Content-Security-Policy": [csp] },
      });
    });
  }
}

/**
 * Stops Chromium's resolver from upgrading to DNS-over-HTTPS by itself: with some system
 * DNS servers it otherwise probes the provider's DoH endpoint in the background.
 */
export function hardenResolver(app: Pick<App, "configureHostResolver">): void {
  app.configureHostResolver({ secureDnsMode: "off" });
}

export interface WebContentsGuardOptions {
  policy: OriginPolicy;
  shell: Pick<Shell, "openExternal">;
  logger: Logger;
  /** Milliseconds from a monotonic clock. */
  now(): number;
}

const USER_INPUT_TYPES = new Set(["mouseDown", "mouseUp", "rawKeyDown", "keyDown", "gestureTap"]);

/**
 * Applies the navigation rules to every webContents the app ever creates:
 * - a frame may only navigate within the app's own origin;
 * - nothing may open a window;
 * - no `<webview>` may be attached;
 * - WebRTC may not send UDP. ICE, STUN and TURN traffic is invisible to the request filter
 *   and to `connect-src`; with this policy a peer connection gathers no candidates and
 *   sends no datagram. It would still reach a TURN server over TCP — that half is closed
 *   by the proxy switches in privacy-switches.ts. Both halves were measured against a
 *   listener on this machine.
 * A web link the user follows is handed to the default browser instead — that is the user
 * going somewhere, not the app making a request. It has to be the user: a navigation that
 * no click or key press preceded is dropped.
 */
export function guardAllWebContents(app: Pick<App, "on">, options: WebContentsGuardOptions): void {
  const { logger, policy } = options;

  app.on("web-contents-created", (_event, contents: WebContents) => {
    contents.setWebRTCIPHandlingPolicy("disable_non_proxied_udp");

    let lastInputAt: number | null = null;
    contents.on("input-event", (_inputEvent, input) => {
      if (USER_INPUT_TYPES.has(input.type)) {
        lastInputAt = options.now();
      }
    });

    const openInBrowser = (rawUrl: string): void => {
      const target = externalLinkTarget(rawUrl);
      if (target === null) {
        logger.warn("link dropped: not a web link", { target: describeTarget(rawUrl) });
        return;
      }
      if (!followsUserAction(lastInputAt, options.now())) {
        logger.warn("link dropped: no user action", { target: describeTarget(rawUrl) });
        return;
      }
      options.shell.openExternal(target).catch((error: unknown) => {
        logger.error("could not open link in browser", error);
      });
    };

    // Fires for the main frame and for subframes, unlike `will-navigate`.
    contents.on("will-frame-navigate", (event) => {
      if (isAllowedNavigation(event.url, policy)) {
        return;
      }
      event.preventDefault();
      if (event.isMainFrame) {
        openInBrowser(event.url);
      }
    });

    contents.setWindowOpenHandler(({ url }) => {
      openInBrowser(url);
      return { action: "deny" };
    });

    contents.on("will-attach-webview", (event) => {
      event.preventDefault();
      logger.warn("webview attachment blocked");
    });
  });
}
