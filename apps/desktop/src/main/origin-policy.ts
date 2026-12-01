/**
 * The single definition of "the app's own origin", and every decision derived from it:
 * which requests may leave the renderer, which navigations are allowed, which frame may call
 * the engine, and the Content-Security-Policy. Pure, so the rules are tested as tables.
 */

export const APP_SCHEME = "app";
export const APP_HOST = "omega";
export const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`;

export interface DevServer {
  /** The URL the window loads, as given by electron-vite. */
  url: string;
  /** e.g. `http://localhost:5173` */
  origin: string;
  /** The same host over WebSocket, used by Vite's hot module replacement. */
  wsOrigin: string;
}

export interface OriginPolicy {
  /** Null in production: the renderer is served from `app://omega` only. */
  devServer: DevServer | null;
}

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

function parseUrl(raw: string): URL | null {
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

/** Accepts only a plain-HTTP dev server on this machine; anything else is not a dev server. */
export function parseDevServerUrl(raw: string | undefined): DevServer | null {
  const url = raw === undefined ? null : parseUrl(raw);
  if (url === null || url.protocol !== "http:" || !LOOPBACK_HOSTS.has(url.hostname)) {
    return null;
  }
  if (url.username !== "" || url.password !== "") {
    return null;
  }
  return { url: url.href, origin: url.origin, wsOrigin: `ws://${url.host}` };
}

/**
 * A packaged app never honours the dev server variable: otherwise anyone able to set an
 * environment variable could point the window, and the engine bridge, at their own page.
 */
export function createOriginPolicy(input: {
  isPackaged: boolean;
  devServerUrl: string | undefined;
}): OriginPolicy {
  return { devServer: input.isPackaged ? null : parseDevServerUrl(input.devServerUrl) };
}

/** The URL the main window loads. */
export function rendererUrl(policy: OriginPolicy): string {
  return policy.devServer?.url ?? `${APP_ORIGIN}/index.html`;
}

function isAppUrl(url: URL): boolean {
  // `URL.origin` is "null" for non-special schemes, so compare the parts.
  return url.protocol === `${APP_SCHEME}:` && url.host === APP_HOST;
}

function isOwnDocumentUrl(url: URL, policy: OriginPolicy): boolean {
  if (policy.devServer !== null) {
    return url.protocol === "http:" && url.origin === policy.devServer.origin;
  }
  return isAppUrl(url);
}

/**
 * Whether a request made by web content may proceed. Everything that is not the app's own
 * origin is cancelled; `devtools:` is the bundled inspector, `data:` and `blob:` never
 * leave the process.
 */
export function isAllowedRequest(rawUrl: string, policy: OriginPolicy): boolean {
  const url = parseUrl(rawUrl);
  if (url === null) {
    return false;
  }
  if (url.protocol === "devtools:" || url.protocol === "data:" || url.protocol === "blob:") {
    return true;
  }
  if (isOwnDocumentUrl(url, policy)) {
    return true;
  }
  return (
    policy.devServer !== null &&
    url.protocol === "ws:" &&
    `ws://${url.host}` === policy.devServer.wsOrigin
  );
}

/** Whether a frame may navigate to this URL: only to the app's own pages (e.g. a reload). */
export function isAllowedNavigation(rawUrl: string, policy: OriginPolicy): boolean {
  const url = parseUrl(rawUrl);
  return url !== null && isOwnDocumentUrl(url, policy);
}

/**
 * The URL to hand to the default browser when the user follows a link, or null when the
 * link must be dropped. Only web links qualify — never `file:`, `javascript:` or a custom
 * scheme that could launch another application.
 */
export function externalLinkTarget(rawUrl: string): string | null {
  const url = parseUrl(rawUrl);
  if (url === null || (url.protocol !== "http:" && url.protocol !== "https:")) {
    return null;
  }
  return url.href;
}

/** A click or key press reaches the navigation it causes well within this. */
const USER_ACTION_WINDOW_MS = 1500;

/**
 * Whether a navigation can be attributed to the user: some click or key press reached the
 * page just before it. Script running on its own — say, injected content trying to smuggle
 * data out through a URL — does not get to open the browser.
 */
export function followsUserAction(lastInputAt: number | null, now: number): boolean {
  return lastInputAt !== null && now >= lastInputAt && now - lastInputAt <= USER_ACTION_WINDOW_MS;
}

export interface SenderFrame {
  /** Serialized origin of the frame, as Chromium reports it. */
  origin: string;
  /** False for iframes. */
  isTopLevel: boolean;
}

/** Whether an IPC message comes from the app's own top-level page. */
export function isTrustedSender(frame: SenderFrame | null, policy: OriginPolicy): boolean {
  if (frame === null || !frame.isTopLevel) {
    return false;
  }
  return frame.origin === (policy.devServer?.origin ?? APP_ORIGIN);
}

/**
 * The one permission the app grants: writing sanitized text to the clipboard, for the
 * "Copy" buttons, and only to the app's own top-level page. Everything else — reading the
 * clipboard, notifications, camera, microphone, location… — stays denied.
 */
export function isAllowedPermission(
  permission: string,
  requestingOrigin: string | null,
  isTopLevel: boolean,
  policy: OriginPolicy,
): boolean {
  if (permission !== "clipboard-sanitized-write" || !isTopLevel || requestingOrigin === null) {
    return false;
  }
  return originOf(requestingOrigin) === (policy.devServer?.origin ?? APP_ORIGIN);
}

/** Normalises "app://omega/" and "app://omega" to the same origin string. */
function originOf(raw: string): string | null {
  try {
    const url = new URL(raw);
    return `${url.protocol}//${url.host}`;
  } catch {
    return null;
  }
}

/**
 * The renderer's Content-Security-Policy. Production allows nothing but bundled files and
 * no connections at all. Development relaxes exactly what Vite needs: an inline script for
 * the React refresh preamble, and fetch/WebSocket to the dev server for hot reload.
 *
 * WebRTC is not governed from here. `connect-src` does not cover it, and the `webrtc 'block'`
 * directive is deliberately absent: Electron 45 (Chromium 156) ignores it — with it set, a
 * peer connection still gathered candidates and reached a TURN server. What stops WebRTC is
 * in security.ts (`guardAllWebContents`) and privacy-switches.ts (the proxy switches).
 */
export function contentSecurityPolicy(policy: OriginPolicy): string {
  const dev = policy.devServer;
  return [
    "default-src 'self'",
    dev === null ? "script-src 'self'" : "script-src 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    dev === null ? "connect-src 'none'" : `connect-src 'self' ${dev.wsOrigin}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join("; ");
}
