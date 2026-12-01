#!/usr/bin/env node
/**
 * Acceptance check for "nothing phones home" (`pnpm check:egress`).
 *
 * Scans the source of apps/** and packages/** and fails, with file:line, on anything that
 * could make the app talk to the network on its own: telemetry / updater / crash SDKs,
 * Electron's updater and crash reporter, network APIs and modules, and any http(s) URL that
 * is not on the short allowlist below. The rules are data; change them only with a reason.
 *
 * Usage: node scripts/check-egress.mjs [root]   (root defaults to the repository)
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";

const ROOT = resolve(process.argv[2] ?? join(import.meta.dirname, ".."));
const SCAN_DIRS = ["apps", "packages"];
const SKIP_DIRS = new Set([
  "node_modules",
  "out",
  "dist",
  "release",
  "coverage",
  ".reference",
  ".git",
]);
const SKIP_FILES = /\.test\.[cm]?[jt]sx?$/;
const SOURCE_FILES = /\.([cm]?[jt]sx?|html|css|json|svg|ya?ml)$/;

/** URLs that may appear in source. Each entry is a prefix and the reason it is harmless. */
const URL_ALLOWLIST = [
  ["http://www.w3.org/", "XML namespace identifiers (SVG, XHTML, MathML); never fetched"],
  ["http://json-schema.org/", "JSON Schema dialect identifier; never fetched"],
  ["https://json-schema.org/", "JSON Schema dialect identifier; never fetched"],
  ["http://localhost", "this machine: the Vite dev server in development"],
  ["http://127.0.0.1", "this machine: loopback"],
  ["http://[::1]", "this machine: loopback"],
  [
    "https://example.com/",
    "reserved documentation domain (RFC 2606); sample data in the mock engine",
  ],
];

/**
 * npm packages that exist to send data somewhere, check for updates, or sign users in.
 * A name ending in "/" is a scope; any other name also covers "name/sub" and "name-suffix".
 */
const DENIED_PACKAGES = Object.entries({
  analytics:
    "posthog @posthog/ mixpanel amplitude @amplitude/ @segment/ analytics-node @vercel/analytics plausible-tracker universal-analytics",
  telemetry: "@opentelemetry/ dd-trace @datadog/ newrelic @newrelic/ @honeycombio/",
  "crash reporting": "@sentry/ bugsnag @bugsnag/ rollbar",
  "session recording": "logrocket @logrocket/ @fullstory/ hotjar",
  "remote config": "launchdarkly @launchdarkly/ statsig @statsig/ @growthbook/",
  "auto update": "electron-updater update-electron-app",
  accounts: "@clerk/ @auth0/",
  "cloud backend": "firebase @firebase/ @supabase/",
  "network client": "axios got ky node-fetch undici superagent ws socket.io",
}).flatMap(([why, names]) => names.split(" ").map((name) => ({ name, why })));

/**
 * Node built-ins that open sockets. Neither the engine nor the shell needs one: agents are
 * child processes that do their own networking, and the UI talks to the engine over IPC.
 */
const NETWORK_MODULES = new Set(["http", "https", "http2", "net", "tls", "dgram", "dns"]);

/** APIs that make a request. They apply everywhere: renderer, main process and engine. */
const CODE_RULES = [
  [/\bcrashReporter\s*\.\s*start\b/, "Electron's crash reporter uploads crash dumps"],
  [/\bautoUpdater\b/, "Electron's auto updater checks a remote server"],
  [/\bfetch\s*\(/, "fetch makes a network request"],
  [/\bXMLHttpRequest\b/, "XMLHttpRequest makes a network request"],
  [/\bWebSocket\s*\(/, "WebSocket opens a connection"],
  [/\bEventSource\s*\(/, "EventSource opens a connection"],
  [/\bsendBeacon\b/, "sendBeacon makes a network request"],
  [/\bRTCPeerConnection\b/, "WebRTC opens peer connections"],
  [/\bWebTransport\s*\(/, "WebTransport opens a connection"],
];

const IMPORT_SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)["'`]([^"'`]+)["'`]/g;
const URL_PATTERN = /https?:\/\/[^\s"'`<>)\\]*/g;
const DEPENDENCY_FIELDS = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
];

function deniedPackage(specifier) {
  return DENIED_PACKAGES.find(({ name }) =>
    name.endsWith("/")
      ? specifier.startsWith(name)
      : specifier === name || specifier.startsWith(`${name}/`) || specifier.startsWith(`${name}-`),
  );
}

/** True for a line that is only a comment. Code after a closed block comment still counts. */
function isComment(line, file) {
  const text = line.trim();
  if (/\.ya?ml$/.test(file)) return text.startsWith("#");
  if (text.startsWith("//") || text.startsWith("<!--")) return true;
  if (!text.startsWith("/*") && !text.startsWith("*")) return false;
  const close = text.indexOf("*/");
  return close === -1 || close === text.length - 2;
}

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* walk(path);
    else if (SOURCE_FILES.test(name) && !SKIP_FILES.test(name)) yield path;
  }
}

function checkManifest(file, text, report) {
  const manifest = JSON.parse(text);
  for (const field of DEPENDENCY_FIELDS) {
    for (const name of Object.keys(manifest[field] ?? {})) {
      const denied = deniedPackage(name);
      if (denied) {
        const line = text.split("\n").findIndex((row) => row.includes(`"${name}"`)) + 1;
        report(file, line, `dependency "${name}" (${denied.why})`);
      }
    }
  }
}

function checkLine(file, number, line, report) {
  // Comments are not code: a URL or API name mentioned in prose cannot make a request.
  if (isComment(line, file)) return;

  for (const [, specifier] of line.matchAll(IMPORT_SPECIFIER)) {
    const denied = deniedPackage(specifier);
    if (denied) report(file, number, `import of "${specifier}" (${denied.why})`);
    const builtin = specifier.replace(/^node:/, "").split("/")[0];
    if (NETWORK_MODULES.has(builtin)) {
      report(file, number, `import of "${specifier}" (opens network sockets)`);
    }
  }
  for (const [pattern, why] of CODE_RULES) {
    if (pattern.test(line)) report(file, number, `${why}: ${line.trim().slice(0, 100)}`);
  }
  for (const [url] of line.matchAll(URL_PATTERN)) {
    if (!URL_ALLOWLIST.some(([prefix]) => url.startsWith(prefix))) {
      report(file, number, `URL not on the allowlist: ${url.slice(0, 100)}`);
    }
  }
}

function main() {
  const violations = [];
  const report = (file, line, message) =>
    violations.push(`${relative(ROOT, file)}:${line}: ${message}`);
  let files = 0;
  let manifests = 0;

  for (const dir of SCAN_DIRS) {
    let root;
    try {
      root = statSync(join(ROOT, dir)).isDirectory() ? join(ROOT, dir) : null;
    } catch {
      root = null;
    }
    if (root === null) continue;
    for (const file of walk(root)) {
      const text = readFileSync(file, "utf8");
      files += 1;
      if (file.endsWith(`${sep}package.json`)) {
        manifests += 1;
        checkManifest(file, text, report);
      }
      const lines = text.split("\n");
      for (const [index, line] of lines.entries()) {
        checkLine(file, index + 1, line, report);
      }
    }
  }

  if (files === 0) {
    console.error(`check-egress: FAILED — no source files found under ${ROOT}`);
    process.exit(1);
  }
  if (violations.length > 0) {
    console.error(violations.join("\n"));
    console.error(`\ncheck-egress: FAILED — ${violations.length} violation(s) in ${files} files`);
    process.exit(1);
  }
  console.log(
    `check-egress: OK — ${files} files and ${manifests} package manifests scanned, nothing phones home`,
  );
}

main();
