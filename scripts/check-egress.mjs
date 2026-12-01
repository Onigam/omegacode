#!/usr/bin/env node
/**
 * Early warning for "nothing phones home" (`pnpm check:egress`).
 *
 * What this is not: proof. A text search cannot show that code never opens a connection —
 * a determined author can always spell a call in a way no pattern expects. What enforces
 * the promise is in the running app: the main-process network guard
 * (apps/desktop/src/main/network-guard.ts), and for the renderer the Content-Security-Policy,
 * the request filter and the Chromium switches. This script exists so that the ordinary
 * ways of adding a network call, a telemetry package or a remote URL fail in review, with
 * file:line, instead of at runtime.
 *
 * What it reads:
 * - the source of apps/**, packages/** and scripts/** — tests included, since production
 *   code can import them;
 * - what ships besides that source: the built bundles (apps/desktop/out/{main,preload,
 *   renderer}, when they exist) and the packages the main process loads from node_modules
 *   at runtime. That code is minified and not ours, so hits are counted per file and
 *   compared with KNOWN_HITS: a call site that appears after a dependency bump fails the
 *   check until someone has looked at it;
 * - every package name in pnpm-lock.yaml, for telemetry and updater packages that arrive
 *   as dependencies of dependencies.
 *
 * The rules are data; change them only with a reason. `node --test scripts/` runs the
 * self-test, which feeds each rule a snippet it must flag.
 *
 * Usage: node scripts/check-egress.mjs [root]   (root defaults to the repository)
 */
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(process.argv[2] ?? join(import.meta.dirname, ".."));

// ── What is scanned ──────────────────────────────────────────────────────────

const SOURCE_ROOTS = ["apps", "packages", "scripts"];

/**
 * Build output, by exact path. A directory that merely happens to be called `out` or
 * `dist` somewhere in the source tree is source and is scanned.
 */
const BUILD_OUTPUT = [
  "apps/desktop/out",
  "apps/desktop/release",
  "apps/desktop/coverage",
  "packages/core/coverage",
  "packages/contracts/coverage",
];
/** Skipped wherever they appear: installed packages are covered by RUNTIME_PACKAGES and the lockfile. */
const SKIP_NAMES = new Set(["node_modules", ".git"]);

/** The parts of the build output that go into the app (see `files` in electron-builder.yml). */
const BUILT_BUNDLES = [
  "apps/desktop/out/main",
  "apps/desktop/out/preload",
  "apps/desktop/out/renderer",
];

/**
 * Packages the main bundle loads from node_modules at runtime instead of bundling. Keep in
 * step with RUNTIME_PACKAGES in apps/desktop/electron.vite.config.ts.
 */
const RUNTIME_PACKAGES = ["node-pty", "@anthropic-ai/claude-agent-sdk"];
const RUNTIME_PACKAGES_DIR = "apps/desktop/node_modules";

const SOURCE_FILES = /\.([cm]?[jt]sx?|html|css|json|svg|ya?ml)$/;
const SHIPPED_CODE = /\.([cm]?js|html|css)$/;
const TEST_FILES = /\.test\.[cm]?[jt]sx?$/;

/**
 * The rules cannot be pointed at themselves: this file is made of the patterns, and the
 * self-test is made of snippets that must be flagged. Imports and URLs in this file are
 * still checked.
 */
const RULES_FILE = "scripts/check-egress.mjs";
const RULES_SELF_TEST = "scripts/check-egress.test.mjs";

// ── URLs ─────────────────────────────────────────────────────────────────────

/** Hosts a URL in source may name, compared against the parsed hostname. */
const URL_HOSTS = new Map([
  ["www.w3.org", "XML namespace identifiers (SVG, XHTML, MathML); never fetched"],
  ["json-schema.org", "JSON Schema dialect identifier; never fetched"],
  ["localhost", "this machine: the Vite dev server in development"],
  ["127.0.0.1", "this machine: loopback"],
  ["[::1]", "this machine: loopback"],
  ["example.com", "reserved documentation domain (RFC 2606); sample data in the mock engine"],
]);

/**
 * Test files may also name the other hosts reserved for documentation and testing: they
 * resolve nowhere (RFC 2606, RFC 6761) or are never routed (RFC 5737).
 */
const TEST_ONLY_HOSTS =
  /^((.+\.)?example\.(com|org|net)|(.+\.)?(example|test|invalid)|192\.0\.2\.\d+|198\.51\.100\.\d+|203\.0\.113\.\d+)$/;

/** `http(s)://`, `ws(s)://`, and a protocol-relative `//host.tld` at the start of a string. */
const URL_PATTERN =
  /\b(?:https?|wss?):\/\/[^\s"'`<>)\\]*|(?<=["'`(])\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)+[^\s"'`<>)\\]*/gi;

/**
 * The host a URL literal names: `{ host }`, or `{ problem }` when it cannot be told. The
 * literal is parsed, never prefix-matched: `http://localhost.evil.example/` and
 * `http://localhost@evil.example/` name evil.example, not localhost.
 */
export function urlHost(literal) {
  const raw = literal.startsWith("//") ? `https:${literal}` : literal;
  const authority = /^[a-z]+:\/\/([^/?#]*)/i.exec(raw)?.[1] ?? "";
  if (authority.includes("${")) {
    // A template: the host is checkable only if the interpolation is confined to the port.
    const host = authority
      .split("@")
      .pop()
      .replace(/:\$\{[^}]*\}?$/, "");
    if (host === "" || host.includes("${") || host.includes("}")) {
      return { problem: "URL with a computed host" };
    }
    return urlHost(`${raw.slice(0, raw.indexOf("://") + 3)}${host}/`);
  }
  try {
    return { host: new URL(raw).hostname.toLowerCase() };
  } catch {
    return { problem: "URL that cannot be parsed" };
  }
}

function isAllowedHost(host, isTest) {
  return URL_HOSTS.has(host) || (isTest && TEST_ONLY_HOSTS.test(host));
}

// ── Packages ─────────────────────────────────────────────────────────────────

/**
 * npm packages that exist to send data somewhere, check for updates, or sign users in.
 * A name ending in "/" is a scope; any other name also covers "name/sub" and "name-suffix".
 */
const PHONE_HOME_PACKAGES = {
  analytics:
    "posthog @posthog/ mixpanel amplitude @amplitude/ @segment/ analytics-node @vercel/analytics plausible-tracker universal-analytics",
  telemetry: "@opentelemetry/ dd-trace @datadog/ newrelic @newrelic/ @honeycombio/",
  "crash reporting": "@sentry/ bugsnag @bugsnag/ rollbar",
  "session recording": "logrocket @logrocket/ @fullstory/ hotjar",
  "remote config": "launchdarkly @launchdarkly/ statsig @statsig/ @growthbook/",
  "auto update": "electron-updater update-electron-app",
  accounts: "@clerk/ @auth0/",
  "cloud backend": "firebase @firebase/ @supabase/",
};
/** Denied as direct dependencies and imports only: build tools legitimately depend on them. */
const NETWORK_CLIENT_PACKAGES = {
  "network client": "axios got ky node-fetch undici superagent ws socket.io",
};

const toDenylist = (groups) =>
  Object.entries(groups).flatMap(([why, names]) => names.split(" ").map((name) => ({ name, why })));
const DENIED_ANYWHERE = toDenylist(PHONE_HOME_PACKAGES);
const DENIED_DIRECTLY = [...DENIED_ANYWHERE, ...toDenylist(NETWORK_CLIENT_PACKAGES)];

function deniedPackage(specifier, denylist) {
  return denylist.find(({ name }) =>
    name.endsWith("/")
      ? specifier.startsWith(name)
      : specifier === name || specifier.startsWith(`${name}/`) || specifier.startsWith(`${name}-`),
  );
}

/**
 * Node built-ins that open sockets. Neither the engine nor the shell needs one: agents are
 * child processes that do their own networking, and the UI talks to the engine over IPC.
 */
const NETWORK_MODULES = new Set(["http", "https", "http2", "net", "tls", "dgram", "dns", "quic"]);
/** Built-ins that run code, or listen, where the network guard does not reach. */
const UNGUARDED_MODULES = new Set(["worker_threads", "cluster", "inspector"]);

const IMPORT_SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)["'`]([^"'`]+)["'`]/g;
const DEPENDENCY_FIELDS = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
];

// ── Code rules ───────────────────────────────────────────────────────────────

const STRING = `["'\`]`;
const PLAIN_STRING_ARGUMENT = `["'][^"'\\n]*["']\\s*[,)]`;

/**
 * APIs that make a request, and the usual ways of reaching one indirectly. They apply
 * everywhere: renderer, main process, engine, scripts. Each rule carries a snippet it must
 * match; a rule that stops matching its own example aborts the run rather than passing
 * silently.
 */
const CODE_RULES = [
  {
    id: "crash-reporter",
    pattern: /\bcrashReporter\s*\.\s*start\b/,
    why: "Electron's crash reporter uploads crash dumps",
    example: "crashReporter.start({ submitURL })",
  },
  {
    id: "auto-updater",
    pattern: /\bautoUpdater\b/,
    why: "Electron's auto updater checks a remote server",
    example: "autoUpdater.checkForUpdates()",
  },
  {
    id: "fetch",
    pattern: /\bfetch\s*\(/,
    why: "fetch makes a network request",
    example: "await fetch(url)",
  },
  {
    id: "global-fetch",
    pattern: new RegExp(
      `\\b(?:globalThis|window|self|global)\\s*(?:\\.\\s*|\\[\\s*${STRING})fetch\\b`,
    ),
    why: "fetch reached through the global object",
    example: 'globalThis["fetch"](url)',
  },
  {
    id: "network-alias",
    pattern: /=\s*(?:fetch|WebSocket|XMLHttpRequest|EventSource)\b(?!\s*[(\w.$])/,
    why: "a network API stored under another name",
    example: "const send = fetch;",
  },
  {
    id: "xhr",
    pattern: /\bXMLHttpRequest\b/,
    why: "XMLHttpRequest makes a network request",
    example: "new XMLHttpRequest()",
  },
  {
    id: "websocket",
    pattern: /\bWebSocket\s*\(/,
    why: "WebSocket opens a connection",
    example: "new WebSocket(url)",
  },
  {
    id: "event-source",
    pattern: /\bEventSource\s*\(/,
    why: "EventSource opens a connection",
    example: "new EventSource(url)",
  },
  {
    id: "beacon",
    pattern: /\bsendBeacon\b/,
    why: "sendBeacon makes a network request",
    example: "navigator.sendBeacon(url, data)",
  },
  {
    id: "webrtc",
    pattern: /\bRTCPeerConnection\b/,
    why: "WebRTC opens peer connections",
    example: "new RTCPeerConnection()",
  },
  {
    id: "webtransport",
    pattern: /\bWebTransport\s*\(/,
    why: "WebTransport opens a connection",
    example: "new WebTransport(url)",
  },
  {
    id: "builtin-module",
    pattern: /\bgetBuiltinModule\b/,
    why: "process.getBuiltinModule loads a Node module without an import to see",
    example: 'process.getBuiltinModule("node:net")',
  },
  {
    id: "process-binding",
    pattern: /\bprocess\s*\.\s*(?:binding|_linkedBinding)\s*\(/,
    why: "process.binding reaches the socket layer beneath the network guard",
    example: 'process.binding("tcp_wrap")',
  },
  {
    id: "computed-import",
    pattern: new RegExp(`\\bimport\\s*\\(\\s*(?!${PLAIN_STRING_ARGUMENT})`),
    why: "import() of something that is not a plain string cannot be checked",
    example: 'await import("node:" + name)',
  },
  {
    id: "computed-require",
    // Not a method (`threads.require(id)`) and not a declaration of a function by that name.
    pattern: new RegExp(
      `(?<![.\\w$])(?<!function\\s+)require\\s*\\(\\s*(?!${PLAIN_STRING_ARGUMENT})`,
    ),
    why: "require() of something that is not a plain string cannot be checked",
    example: 'const net = require("ne" + "t")',
    // The TypeScript here is ES modules: Node's `require` exists in such a file only if it
    // was made with createRequire. Without that, a function called `require` is the file's own.
    appliesTo: (file, text) => !/\.tsx?$/.test(file) || /\bcreateRequire\b/.test(text),
  },
  {
    id: "electron-net",
    pattern: new RegExp(
      `\\bimport\\s*(?:type\\s*)?\\{[^}]*\\bnet\\b[^}]*\\}\\s*from\\s*${STRING}electron${STRING}|\\belectron\\s*\\.\\s*net\\b|\\bnet\\s*\\.\\s*(?:request|fetch)\\s*\\(`,
    ),
    why: "Electron's net module makes requests through Chromium",
    example: 'import { app, net } from "electron"',
  },
  {
    id: "download-url",
    pattern: /\bdownloadURL\s*\(/,
    why: "downloadURL fetches a remote file",
    example: "contents.downloadURL(url)",
  },
  {
    id: "load-url",
    pattern: new RegExp(`\\bloadURL\\s*\\(\\s*(?!${PLAIN_STRING_ARGUMENT})`),
    why: "loadURL with a computed address can point a window anywhere",
    example: "window.loadURL(address)",
  },
  {
    id: "network-tool",
    pattern: new RegExp(
      `\\b(?:spawn|spawnSync|exec|execSync|execFile|execFileSync)\\s*\\(\\s*${STRING}(?:[^"'\`\\s]*/)?(?:curl|wget|nc|ncat|netcat|ssh|scp|sftp|rsync|telnet|ftp)\\b`,
    ),
    why: "starting a network tool is a network request by other means",
    example: 'execFile("/usr/bin/curl", [url])',
  },
  {
    id: "utility-process",
    pattern: /\butilityProcess\b/,
    why: "a utility process runs Node outside the network guard",
    example: "utilityProcess.fork(modulePath)",
  },
  {
    id: "inspector-open",
    pattern: /\binspector\s*\.\s*open\s*\(/,
    why: "inspector.open listens on a debugger port",
    example: "inspector.open(9229)",
  },
  {
    id: "debug-switch",
    pattern: new RegExp(`\\bappendSwitch\\s*\\(\\s*${STRING}(?:remote-debugging|inspect|js-flags)`),
    why: "a debugging switch opens a socket that controls the app",
    example: 'app.commandLine.appendSwitch("remote-debugging-port", "9222")',
  },
];

/** Rules whose pattern must see across lines, e.g. an import list broken over several. */
const WHOLE_TEXT_RULES = new Set(["electron-net"]);

// ── Known hits ───────────────────────────────────────────────────────────────

/**
 * Hits that have been looked at. Each entry pins how many times one rule matches in one
 * file; with any other count — one more call site, or one fewer — the hits are reported
 * again until the entry has been reviewed. `file` is a path from the repository root, or a pattern
 * where the build puts a content hash in the name. Rule names: a code rule's id,
 * `import:<module>`, or `url:<host>`.
 */
const GUARDED = "refused at runtime by the main-process network guard";
const SDK = "apps/desktop/node_modules/@anthropic-ai/claude-agent-sdk";
const SDK_NOT_LOADED = `never loaded: the app imports the package root (sdk.mjs), which imports none of the other files; and ${GUARDED}`;
const PTY = "apps/desktop/node_modules/node-pty/lib";
const PTY_WINDOWS = "Windows only: on macOS node-pty's index.js loads unixTerminal.js instead";
/** Syntax-highlighting grammars are regular expressions kept as text; a keyword in one is data. */
const grammar = (language, rule, count, what) => ({
  file: new RegExp(`^apps/desktop/out/renderer/assets/${language}-[\\w-]{8}\\.js$`),
  rule,
  count,
  why: `TextMate grammar for ${language}: ${what} inside a pattern string, not a call`,
});

const KNOWN_HITS = [
  // ── Our source ──
  // The network guard must import what it guards.
  ...["dgram", "dns", "net", "inspector", "worker_threads"].map((module) => ({
    file: "apps/desktop/src/main/network-guard.ts",
    rule: `import:${module}`,
    count: 1,
    why: "the network guard patches this module; it opens nothing",
  })),
  // Its tests call the real APIs to prove they are refused (loopback targets only).
  ...["dgram", "dns", "http", "inspector", "net", "tls", "worker_threads"].map((module) => ({
    file: "apps/desktop/src/main/network-guard.test.ts",
    rule: `import:${module}`,
    count: 1,
    why: "guard test: calls the real API and expects the refusal",
  })),
  {
    file: "apps/desktop/src/main/network-guard.test.ts",
    rule: "fetch",
    count: 1,
    why: "guard test: a fetch to a closed loopback port must be refused",
  },
  {
    file: "apps/desktop/src/main/network-guard.test.ts",
    rule: "inspector-open",
    count: 1,
    why: "guard test: opening the inspector must be refused",
  },
  {
    file: "apps/desktop/src/main/window.ts",
    rule: "load-url",
    count: 1,
    why: "the one window load: rendererUrl() is app://omega or the validated loopback dev server",
  },
  {
    file: "apps/desktop/src/main/origin-policy.ts",
    rule: "url:computed-host",
    count: 2,
    why: "the dev server's WebSocket origin, built from a URL already validated as loopback",
  },
  {
    file: "apps/desktop/src/main/origin-policy.test.ts",
    rule: "url:omega",
    count: 1,
    why: "policy test input: the app's host name under another scheme must be refused",
  },
  {
    file: "apps/desktop/src/main/origin-policy.test.ts",
    rule: "url:unparsable",
    count: 1,
    why: "policy test input: a malformed look-alike of the dev server must be refused",
  },
  {
    file: "apps/desktop/src/main/app-protocol.test.ts",
    rule: "url:omega",
    count: 1,
    why: "protocol test input: the app's host name under another scheme must not be served",
  },
  {
    file: "apps/desktop/src/preload/remove-globals.ts",
    rule: "webrtc",
    count: 1,
    why: "the names of the globals the preload deletes from the page",
  },
  {
    file: "apps/desktop/src/preload/remove-globals.test.ts",
    rule: "webrtc",
    count: 1,
    why: "asserts the list of deleted globals",
  },

  // ── Our code, as built ──
  ...["dgram", "dns", "net", "inspector", "worker_threads"].map((module) => ({
    file: "apps/desktop/out/main/index.js",
    rule: `import:${module}`,
    count: 1,
    why: "network-guard.ts, bundled into the entry module",
  })),
  {
    file: /^apps\/desktop\/out\/main\/main-[\w-]{8}\.js$/,
    rule: "load-url",
    count: 1,
    why: "window.ts, bundled: the one window load",
  },
  {
    file: "apps/desktop/out/preload/index.cjs",
    rule: "webrtc",
    count: 1,
    why: "remove-globals.ts, bundled: the names of the globals the preload deletes",
  },
  grammar("php", "fetch", 5, "PHP function names such as fetch(_array)"),
  grammar("ruby", "computed-require", 1, "the Ruby keyword require"),
  ...["javascript", "jsx", "typescript", "tsx"].map((language) =>
    grammar(language, "computed-import", 2, "the keyword import followed by a parenthesis"),
  ),

  // ── @anthropic-ai/claude-agent-sdk 0.3.333 ──
  // sdk.mjs is the one file the app loads; it runs in the main process.
  {
    file: `${SDK}/sdk.mjs`,
    rule: "import:net",
    count: 1,
    why: "imports isIPv4 and isIPv6 only — address syntax checks; opens nothing",
  },
  {
    file: `${SDK}/sdk.mjs`,
    rule: "fetch",
    count: 3,
    why: `two calls create and delete a session on a remote Claude Code server, a transport the app never selects (it hands the SDK the path of the local CLI); the third is the word in a schema description. Unused, and ${GUARDED}`,
  },
  {
    file: `${SDK}/sdk.mjs`,
    rule: "websocket",
    count: 1,
    why: `the same remote-session transport. Unused, and ${GUARDED}`,
  },
  {
    file: `${SDK}/sdk.mjs`,
    rule: "builtin-module",
    count: 2,
    why: 'both load "async_hooks"',
  },
  { file: `${SDK}/core-e90the8x.mjs`, rule: "import:net", count: 1, why: SDK_NOT_LOADED },
  { file: `${SDK}/core-e90the8x.mjs`, rule: "fetch", count: 1, why: SDK_NOT_LOADED },
  { file: `${SDK}/core-7ryne2zb.mjs`, rule: "builtin-module", count: 2, why: SDK_NOT_LOADED },
  { file: `${SDK}/bridge.mjs`, rule: "import:http", count: 4, why: SDK_NOT_LOADED },
  { file: `${SDK}/bridge.mjs`, rule: "import:https", count: 3, why: SDK_NOT_LOADED },
  { file: `${SDK}/bridge.mjs`, rule: "import:net", count: 2, why: SDK_NOT_LOADED },
  { file: `${SDK}/bridge.mjs`, rule: "import:tls", count: 2, why: SDK_NOT_LOADED },
  { file: `${SDK}/bridge.mjs`, rule: "fetch", count: 7, why: SDK_NOT_LOADED },
  { file: `${SDK}/bridge.mjs`, rule: "builtin-module", count: 2, why: SDK_NOT_LOADED },
  { file: `${SDK}/browser-sdk.js`, rule: "fetch", count: 2, why: SDK_NOT_LOADED },
  { file: `${SDK}/browser-sdk.js`, rule: "websocket", count: 1, why: SDK_NOT_LOADED },
  { file: `${SDK}/browser-sdk.js`, rule: "builtin-module", count: 3, why: SDK_NOT_LOADED },

  // ── node-pty 1.1.0 ──
  {
    file: `${PTY}/utils.js`,
    rule: "computed-require",
    count: 1,
    why: "loads its own compiled addon (prebuilds/<platform>/pty.node) from a path it builds",
  },
  { file: `${PTY}/windowsPtyAgent.js`, rule: "import:net", count: 1, why: PTY_WINDOWS },
  {
    file: `${PTY}/windowsConoutConnection.js`,
    rule: "import:worker_threads",
    count: 1,
    why: PTY_WINDOWS,
  },
  { file: `${PTY}/worker/conoutSocketWorker.js`, rule: "import:net", count: 1, why: PTY_WINDOWS },
  {
    file: `${PTY}/worker/conoutSocketWorker.js`,
    rule: "import:worker_threads",
    count: 1,
    why: PTY_WINDOWS,
  },
];

/** Packages in the lockfile that match the denylist by name and have been looked at. */
const KNOWN_PACKAGES = new Map([
  [
    "@opentelemetry/api",
    "optional peer of vitest (the test runner): interface definitions only, with no exporter installed nothing is sent; not part of the app",
  ],
]);

// ── Scanning ─────────────────────────────────────────────────────────────────

/**
 * Blanks out lines that are only a comment, so prose may mention a URL or an API. A `*`
 * line counts as a comment only inside a block comment that opened at the start of a line;
 * code after a closing marker still counts; and a "comment" containing `${` is kept, since
 * inside a template literal it would be code.
 */
export function codeLines(text, file) {
  const yaml = /\.ya?ml$/.test(file);
  const markup = /\.(html|svg)$/.test(file);
  let inBlock = false;
  return text.split("\n").map((line) => {
    if (line.includes("${")) {
      if (inBlock && line.includes("*/")) inBlock = false;
      return line;
    }
    let rest = line;
    for (;;) {
      if (inBlock) {
        const close = rest.indexOf("*/");
        if (close === -1) return "";
        inBlock = false;
        rest = rest.slice(close + 2);
      }
      const trimmed = rest.trimStart();
      if (yaml) return trimmed.startsWith("#") ? "" : rest;
      if (trimmed.startsWith("//")) return "";
      if (markup && trimmed.startsWith("<!--") && trimmed.trimEnd().endsWith("-->")) return "";
      if (!trimmed.startsWith("/*")) return rest;
      inBlock = true;
      rest = trimmed.slice(2);
    }
  });
}

function lineOf(text, index) {
  let line = 1;
  for (let i = text.indexOf("\n"); i !== -1 && i < index; i = text.indexOf("\n", i + 1)) line += 1;
  return line;
}

function countMatches(pattern, text) {
  const global = new RegExp(
    pattern.source,
    pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`,
  );
  return [...text.matchAll(global)];
}

/**
 * Every hit in one file: `{ rule, line, message }`. `kind` is "source" (ours, read line by
 * line with comments set aside), "test" (the same, with the documentation hosts allowed)
 * or "shipped" (built or third-party code, read whole).
 */
function scanFile(file, text, kind) {
  const hits = [];
  const add = (rule, line, message) => hits.push({ rule, line, message });
  const code = kind === "shipped" ? text : codeLines(text, file).join("\n");
  const lines = code.split("\n");

  for (const match of code.matchAll(IMPORT_SPECIFIER)) {
    const specifier = match[1];
    const line = lineOf(code, match.index);
    const denied = deniedPackage(specifier, DENIED_DIRECTLY);
    if (denied) add(`import:${specifier}`, line, `import of "${specifier}" (${denied.why})`);
    const builtin = specifier.replace(/^node:/, "").split("/")[0];
    if (NETWORK_MODULES.has(builtin)) {
      add(`import:${builtin}`, line, `import of "${specifier}" (opens network sockets)`);
    } else if (UNGUARDED_MODULES.has(builtin)) {
      add(`import:${builtin}`, line, `import of "${specifier}" (runs outside the network guard)`);
    }
  }

  if (file !== RULES_FILE) {
    for (const { id, pattern, why, appliesTo } of CODE_RULES) {
      if (appliesTo !== undefined && !appliesTo(file, text)) continue;
      if (kind === "shipped" || WHOLE_TEXT_RULES.has(id)) {
        for (const match of countMatches(pattern, code)) {
          add(
            id,
            lineOf(code, match.index),
            `${why}: ${match[0].trim().replace(/\s+/g, " ").slice(0, 100)}`,
          );
        }
        continue;
      }
      for (const [index, line] of lines.entries()) {
        for (const _ of countMatches(pattern, line)) {
          add(id, index + 1, `${why}: ${line.trim().slice(0, 100)}`);
        }
      }
    }
  }

  // A URL in minified or third-party code is inert without a call site, and call sites are
  // what the rules above count; the URL rule is for our own source.
  if (kind !== "shipped") {
    for (const [index, line] of lines.entries()) {
      for (const [literal] of line.matchAll(URL_PATTERN)) {
        const { host, problem } = urlHost(literal);
        if (problem !== undefined) {
          const rule = problem.includes("computed") ? "url:computed-host" : "url:unparsable";
          add(rule, index + 1, `${problem}: ${literal.slice(0, 100)}`);
        } else if (!isAllowedHost(host, kind === "test")) {
          add(`url:${host}`, index + 1, `URL not on the allowlist: ${literal.slice(0, 100)}`);
        }
      }
    }
  }
  return hits;
}

function matchesFile(entry, file) {
  return typeof entry.file === "string" ? entry.file === file : entry.file.test(file);
}

/**
 * Drops the hits that KNOWN_HITS accounts for. Hits whose number differs from the pinned
 * count are all reported, with a line saying so: something changed since the entry was
 * written. (A file with no hits at all has nothing to report, whatever is pinned for it.)
 */
function unexplained(file, hits, used) {
  const violations = [];
  for (const [rule, group] of Map.groupBy(hits, (hit) => hit.rule)) {
    const entry = KNOWN_HITS.find((known) => known.rule === rule && matchesFile(known, file));
    if (entry !== undefined && entry.count === group.length) {
      used.add(entry);
      continue;
    }
    if (entry !== undefined) {
      violations.push(
        `${file}: "${rule}" matches ${group.length} time(s) but KNOWN_HITS pins ${entry.count} (${entry.why}) — look at what changed, then update the entry`,
      );
    }
    if (group.length > 5) {
      const first = group[0];
      violations.push(`${file}:${first.line}: ${group.length} × ${first.message}`);
    } else {
      violations.push(...group.map((hit) => `${file}:${hit.line}: ${hit.message}`));
    }
  }
  return violations;
}

function toPosix(path) {
  return path.split(sep).join("/");
}

function isDirectory(path) {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** Yields `[absolutePath, pathFromRoot]` for every file under `dir` that `accept` takes. */
function* walk(dir, label, accept) {
  for (const name of readdirSync(dir).sort()) {
    if (SKIP_NAMES.has(name)) continue;
    const path = join(dir, name);
    const shown = `${label}/${name}`;
    if (isDirectory(path)) {
      if (!BUILD_OUTPUT.includes(shown)) yield* walk(path, shown, accept);
    } else if (accept(name)) {
      yield [path, shown];
    }
  }
}

function checkManifest(text) {
  const hits = [];
  const manifest = JSON.parse(text);
  for (const field of DEPENDENCY_FIELDS) {
    for (const name of Object.keys(manifest[field] ?? {})) {
      const denied = deniedPackage(name, DENIED_DIRECTLY);
      if (denied) {
        const line = text.split("\n").findIndex((row) => row.includes(`"${name}"`)) + 1;
        hits.push({
          rule: `dependency:${name}`,
          line,
          message: `dependency "${name}" (${denied.why})`,
        });
      }
    }
  }
  return hits;
}

/** Package names in a pnpm lockfile: the keys under `packages:`, e.g. `'@scope/name@1.2.3':`. */
export function lockfilePackages(text) {
  const names = new Map();
  let inPackages = false;
  for (const [index, line] of text.split("\n").entries()) {
    if (/^\S/.test(line)) inPackages = line.startsWith("packages:");
    const name = inPackages ? /^ {2}'?((?:@[^/'\s]+\/)?[^@'\s]+)@/.exec(line)?.[1] : undefined;
    if (name !== undefined && !names.has(name)) names.set(name, index + 1);
  }
  return names;
}

function verifyRules() {
  const ids = new Set();
  for (const { id, pattern, example } of CODE_RULES) {
    if (ids.has(id) || !(pattern instanceof RegExp) || !pattern.test(example)) {
      console.error(
        `check-egress: BROKEN RULE "${id}" — it does not match its own example, or its id is reused`,
      );
      process.exit(2);
    }
    ids.add(id);
  }
}

function main() {
  verifyRules();

  const violations = [];
  const used = new Set();
  const counts = { source: 0, shipped: 0, built: 0, manifests: 0, locked: 0 };
  const check = (file, text, kind, extraHits = []) => {
    violations.push(...unexplained(file, [...extraHits, ...scanFile(file, text, kind)], used));
  };

  for (const root of SOURCE_ROOTS) {
    if (!isDirectory(join(ROOT, root))) continue;
    for (const [path, file] of walk(join(ROOT, root), root, (name) => SOURCE_FILES.test(name))) {
      if (file === RULES_SELF_TEST) continue;
      const text = readFileSync(path, "utf8");
      counts.source += 1;
      const isManifest = file.endsWith("/package.json");
      if (isManifest) counts.manifests += 1;
      check(
        file,
        text,
        TEST_FILES.test(file) ? "test" : "source",
        isManifest ? checkManifest(text) : [],
      );
    }
  }

  // The workspace root's own manifest sits outside the source roots.
  const rootManifest = join(ROOT, "package.json");
  if (existsSync(rootManifest)) {
    counts.manifests += 1;
    const text = readFileSync(rootManifest, "utf8");
    violations.push(...unexplained("package.json", checkManifest(text), used));
  }

  for (const bundle of BUILT_BUNDLES) {
    if (!isDirectory(join(ROOT, bundle))) continue;
    for (const [path, file] of walk(join(ROOT, bundle), bundle, (name) =>
      SHIPPED_CODE.test(name),
    )) {
      counts.built += 1;
      counts.shipped += 1;
      check(file, readFileSync(path, "utf8"), "shipped");
    }
  }
  for (const name of RUNTIME_PACKAGES) {
    const label = `${RUNTIME_PACKAGES_DIR}/${name}`;
    if (!existsSync(join(ROOT, label))) continue;
    // pnpm links the package into place; follow the link so the walk sees real directories.
    const dir = realpathSync(join(ROOT, label));
    for (const [path, file] of walk(dir, label, (file) => SHIPPED_CODE.test(file))) {
      counts.shipped += 1;
      check(file, readFileSync(path, "utf8"), "shipped");
    }
  }

  const lockfile = join(ROOT, "pnpm-lock.yaml");
  if (existsSync(lockfile)) {
    for (const [name, line] of lockfilePackages(readFileSync(lockfile, "utf8"))) {
      counts.locked += 1;
      const denied = KNOWN_PACKAGES.has(name) ? undefined : deniedPackage(name, DENIED_ANYWHERE);
      if (denied)
        violations.push(`pnpm-lock.yaml:${line}: package "${name}" is installed (${denied.why})`);
    }
  }

  if (counts.source === 0) {
    console.error(`check-egress: FAILED — no source files found under ${ROOT}`);
    process.exit(1);
  }
  if (violations.length > 0) {
    console.error(violations.join("\n"));
    console.error(`\ncheck-egress: FAILED — ${violations.length} violation(s)`);
    process.exit(1);
  }
  const unused = KNOWN_HITS.filter((entry) => !used.has(entry)).length;
  console.log(
    `check-egress: OK — ${counts.source} source files (${counts.manifests} manifests), ` +
      `${counts.shipped} shipped files and ${counts.locked} locked packages scanned` +
      (counts.built === 0 ? "; no build output found — run `pnpm build` for the full check" : "") +
      (unused > 0 ? `; ${unused} known-hit entries had nothing to explain` : ""),
  );
}

if (
  process.argv[1] !== undefined &&
  toPosix(resolve(process.argv[1])) === toPosix(fileURLToPath(import.meta.url))
) {
  main();
}
