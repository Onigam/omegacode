/**
 * Serves the bundled renderer from `app://omega` instead of `file://`.
 *
 * A real origin lets the Content-Security-Policy say `'self'`, keeps the page away from
 * the `file:` scheme's access to the whole disk, and lets us attach response headers.
 */
import { extname, resolve, sep } from "node:path";
import { APP_HOST, APP_SCHEME } from "./origin-policy.ts";

/** Privileges for `protocol.registerSchemesAsPrivileged`; must be registered before `ready`. */
export const APP_SCHEME_REGISTRATION = {
  scheme: APP_SCHEME,
  privileges: {
    // Standard + secure: relative URLs resolve, ES modules load, the origin is `app://omega`.
    standard: true,
    secure: true,
    codeCache: true,
  },
};

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".wasm": "application/wasm",
  ".txt": "text/plain; charset=utf-8",
};

export function contentTypeFor(filePath: string): string {
  return CONTENT_TYPES[extname(filePath).toLowerCase()] ?? "application/octet-stream";
}

/**
 * Maps a request URL to a file inside `root`, or null when it must not be served. The URL
 * parser already collapses `..`, but percent-encoded dots and slashes survive it, so the
 * decoded path is resolved and then required to still be inside the root.
 */
export function resolveAppFile(rawUrl: string, root: string): string | null {
  let url: URL;
  let pathname: string;
  try {
    url = new URL(rawUrl);
    pathname = decodeURIComponent(url.pathname);
  } catch {
    return null;
  }
  if (url.protocol !== `${APP_SCHEME}:` || url.host !== APP_HOST) {
    return null;
  }
  if (pathname.includes("\0") || pathname.includes("\\")) {
    return null;
  }
  const base = resolve(root);
  // A directory (and the bare origin, whose path is empty) means its index page.
  const relative = pathname === "" || pathname.endsWith("/") ? `${pathname}/index.html` : pathname;
  const target = resolve(base, `.${relative}`);
  return target.startsWith(base + sep) ? target : null;
}

export interface AppProtocolOptions {
  /** Directory holding the built renderer (`out/renderer`). */
  root: string;
  /** Value of the Content-Security-Policy header sent with every response. */
  csp: string;
  readFile(path: string): Promise<Uint8Array<ArrayBuffer>>;
}

export interface AppRequest {
  url: string;
  method: string;
}

function plain(status: number, text: string): Response {
  return new Response(text, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8", "X-Content-Type-Options": "nosniff" },
  });
}

/** The handler for `protocol.handle("app", …)`. */
export function createAppProtocolHandler(
  options: AppProtocolOptions,
): (request: AppRequest) => Promise<Response> {
  return async (request) => {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return plain(405, "Method not allowed");
    }
    const filePath = resolveAppFile(request.url, options.root);
    if (filePath === null) {
      return plain(404, "Not found");
    }
    let body: Uint8Array<ArrayBuffer>;
    try {
      body = await options.readFile(filePath);
    } catch {
      return plain(404, "Not found");
    }
    return new Response(request.method === "HEAD" ? null : body, {
      status: 200,
      headers: {
        "Content-Type": contentTypeFor(filePath),
        "Content-Security-Policy": options.csp,
        "X-Content-Type-Options": "nosniff",
      },
    });
  };
}
