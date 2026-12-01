// biome-ignore-all lint/suspicious/noTemplateCurlyInString: the snippets are source text for the scanner, placeholders included
/**
 * Self-test for check-egress.mjs: every rule is given a snippet it must flag, and the
 * things that must stay quiet are shown to stay quiet. Run with
 * `node --test scripts/check-egress.test.mjs`.
 *
 * The snippets live in strings and are written to a temporary directory; nothing here is
 * executed, and the hosts are reserved names (RFC 2606) apart from the look-alikes the URL
 * rule exists to catch.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { codeLines, lockfilePackages, urlHost } from "./check-egress.mjs";

const SCRIPT = join(import.meta.dirname, "check-egress.mjs");
const roots = [];

after(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

/** Writes `files` (path → content) into a fresh directory and runs the check on it. */
function check(files) {
  const root = mkdtempSync(join(tmpdir(), "check-egress-"));
  roots.push(root);
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), content);
  }
  const run = spawnSync(process.execPath, [SCRIPT, root], { encoding: "utf8" });
  return {
    status: run.status,
    output: `${run.stdout}${run.stderr}`,
    lines: run.stderr.split("\n"),
  };
}

const SDK = "apps/desktop/node_modules/@anthropic-ai/claude-agent-sdk";
const SRC = "apps/sample/src";

/** [file, content, text that a reported line for that file must contain] */
const MUST_BE_FLAGGED = [
  // ── Network APIs ──
  [
    `${SRC}/fetch.ts`,
    "export const load = () => fetch(endpoint);",
    "fetch makes a network request",
  ],
  [`${SRC}/fetch-spaced.ts`, "await fetch (endpoint);", "fetch makes a network request"],
  [`${SRC}/global-fetch.ts`, "globalThis.fetch(endpoint);", "through the global object"],
  [
    `${SRC}/global-fetch-index.ts`,
    'const send = globalThis["fetch"];',
    "through the global object",
  ],
  [`${SRC}/window-fetch.ts`, "window . fetch(endpoint);", "through the global object"],
  [`${SRC}/alias-fetch.ts`, "const send = fetch;\nsend(endpoint);", "stored under another name"],
  [`${SRC}/alias-websocket.ts`, "const Socket = WebSocket;", "stored under another name"],
  [`${SRC}/xhr.ts`, "const request = new XMLHttpRequest();", "XMLHttpRequest"],
  [
    `${SRC}/websocket.ts`,
    "const socket = new WebSocket(endpoint);",
    "WebSocket opens a connection",
  ],
  [`${SRC}/event-source.ts`, "new EventSource(endpoint);", "EventSource opens a connection"],
  [`${SRC}/beacon.ts`, "navigator.sendBeacon(endpoint, payload);", "sendBeacon"],
  [`${SRC}/webrtc.ts`, "new RTCPeerConnection({ iceServers });", "WebRTC"],
  [`${SRC}/webtransport.ts`, "new WebTransport(endpoint);", "WebTransport"],
  [`${SRC}/crash.ts`, "crashReporter.start({ submitURL: endpoint });", "crash reporter"],
  [`${SRC}/updater.ts`, "autoUpdater.checkForUpdates();", "auto updater"],
  [`${SRC}/download.ts`, "contents.downloadURL(address);", "downloadURL"],
  [`${SRC}/load-url.ts`, "window.loadURL(address);", "loadURL with a computed address"],
  [
    `${SRC}/load-url-template.ts`,
    "window.loadURL(`${origin}/index.html`);",
    "loadURL with a computed address",
  ],
  [
    `${SRC}/electron-net.ts`,
    'import {\n  app,\n  net,\n} from "electron";',
    "Electron's net module",
  ],
  [`${SRC}/electron-net-call.ts`, "const request = net.request(options);", "Electron's net module"],
  [`${SRC}/electron-net-member.ts`, "electron.net.fetch(address);", "Electron's net module"],
  [`${SRC}/utility.ts`, "utilityProcess.fork(modulePath);", "utility process"],

  // ── Ways around an import ──
  [`${SRC}/builtin.ts`, 'const net = process.getBuiltinModule("node:net");', "getBuiltinModule"],
  [`${SRC}/binding.ts`, 'const tcp = process.binding("tcp_wrap");', "process.binding"],
  [
    `${SRC}/computed-import.ts`,
    'const net = await import("node:" + name);',
    "import() of something",
  ],
  [
    `${SRC}/computed-import-template.ts`,
    "const net = await import(`node:${name}`);",
    "import() of something",
  ],
  [
    `${SRC}/computed-import-variable.ts`,
    "const loaded = await import(specifier);",
    "import() of something",
  ],
  [`${SRC}/computed-require.cjs`, 'const net = require("ne" + "t");', "require() of something"],
  [
    `${SRC}/computed-require.ts`,
    'import { createRequire } from "node:module";\nconst load = createRequire(import.meta.url);\nconst require = load;\nrequire(name);',
    "require() of something",
  ],
  [`${SRC}/curl.ts`, 'spawn("curl", ["-d", payload, endpoint]);', "network tool"],
  [`${SRC}/ssh.ts`, 'execFile("/usr/bin/ssh", [host, command]);', "network tool"],
  [`${SRC}/wget.ts`, "execSync(`wget ${endpoint}`);", "network tool"],
  [`${SRC}/inspector.ts`, "inspector.open(9229);", "inspector.open"],
  [
    `${SRC}/debug-switch.ts`,
    'app.commandLine.appendSwitch("remote-debugging-port", "9222");',
    "debugging switch",
  ],

  // ── Imports ──
  [`${SRC}/import-net.ts`, 'import net from "node:net";', 'import of "node:net"'],
  [`${SRC}/import-bare.ts`, 'import { request } from "https";', 'import of "https"'],
  [
    `${SRC}/import-multiline.ts`,
    'import {\n  connect,\n  createServer,\n} from\n  "node:tls";',
    'import of "node:tls"',
  ],
  [
    `${SRC}/import-dynamic.ts`,
    'const http2 = await import(\n  "node:http2"\n);',
    'import of "node:http2"',
  ],
  [`${SRC}/import-require.cjs`, 'const dgram = require(\n  "dgram"\n);', 'import of "dgram"'],
  [
    `${SRC}/import-dns.ts`,
    'import { lookup } from "node:dns/promises";',
    'import of "node:dns/promises"',
  ],
  [
    `${SRC}/import-worker.ts`,
    'import { Worker } from "node:worker_threads";',
    "outside the network guard",
  ],
  [
    `${SRC}/import-inspector.ts`,
    'import inspector from "node:inspector";',
    "outside the network guard",
  ],
  [`${SRC}/import-ws.ts`, 'import WebSocket from "ws";', "network client"],
  [
    `${SRC}/import-sentry.ts`,
    'import * as Sentry from "@sentry/electron/main";',
    "crash reporting",
  ],
  [`${SRC}/import-posthog.ts`, 'import "posthog-js";', "analytics"],
  [`${SRC}/import-updater.ts`, 'import { autoUpdate } from "electron-updater";', "auto update"],

  // ── URLs: the host is parsed, never prefix-matched ──
  [
    `${SRC}/url-suffix.ts`,
    'const u = "http://localhost.evil.example/";',
    "URL not on the allowlist",
  ],
  [
    `${SRC}/url-userinfo.ts`,
    'const u = "http://localhost@evil.example/";',
    "URL not on the allowlist",
  ],
  [`${SRC}/url-nip.ts`, 'const u = "http://127.0.0.1.nip.io/";', "URL not on the allowlist"],
  [
    `${SRC}/url-w3-lookalike.ts`,
    'const u = "http://www.w3.org.evil.example/2000/svg";',
    "URL not on the allowlist",
  ],
  [
    `${SRC}/url-https.ts`,
    'const u = "https://telemetry.vendor.example/v1/events";',
    "URL not on the allowlist",
  ],
  [
    `${SRC}/url-ws.ts`,
    'const u = "ws://collector.vendor.example/socket";',
    "URL not on the allowlist",
  ],
  [
    `${SRC}/url-wss.ts`,
    'const u = "wss://collector.vendor.example/socket";',
    "URL not on the allowlist",
  ],
  [
    `${SRC}/url-relative.ts`,
    'const u = "//cdn.vendor.example/lib.js";',
    "URL not on the allowlist",
  ],
  [`${SRC}/url-computed.ts`, "const u = `https://${host}/v1/events`;", "computed host"],
  [`${SRC}/url-computed-user.ts`, "const u = `https://localhost@${host}/`;", "computed host"],
  [
    `${SRC}/url-bad-port.ts`,
    'const u = "http://localhost:5173.evil.example/";',
    "cannot be parsed",
  ],
  [
    `${SRC}/style.css`,
    "@import url(https://fonts.vendor.example/css2?family=Inter);",
    "URL not on the allowlist",
  ],
  [
    `${SRC}/page.html`,
    '<script src="//cdn.vendor.example/analytics.js"></script>',
    "URL not on the allowlist",
  ],
  [
    `${SRC}/config.json`,
    '{ "endpoint": "https://api.vendor.example/v2" }',
    "URL not on the allowlist",
  ],
  [`${SRC}/url-in.test.ts`, 'const u = "http://127.0.0.1.nip.io/";', "URL not on the allowlist"],

  // ── Things that only look like comments ──
  [`${SRC}/star-line.ts`, "const total = 2\n  * fetch(endpoint);", "fetch makes a network request"],
  [`${SRC}/after-block.ts`, "/* harmless */ fetch(endpoint);", "fetch makes a network request"],
  [
    `${SRC}/after-block-lines.ts`,
    "/*\n * notes\n */ fetch(endpoint);",
    "fetch makes a network request",
  ],
  [
    `${SRC}/template-comment.ts`,
    "const page = `\n// ${fetch(endpoint)}\n`;",
    "fetch makes a network request",
  ],
  [
    `${SRC}/template-block.ts`,
    "const page = `\n/* ${fetch(endpoint)}\n*/`;",
    "fetch makes a network request",
  ],

  // ── Places that used to be skipped ──
  [`${SRC}/out/leak.ts`, "fetch(endpoint);", "fetch makes a network request"],
  [`${SRC}/coverage/leak.ts`, "fetch(endpoint);", "fetch makes a network request"],
  ["apps/sample/release/leak.ts", "fetch(endpoint);", "fetch makes a network request"],
  ["packages/lib/dist/leak.js", "fetch(endpoint);", "fetch makes a network request"],
  [
    `${SRC}/helpers.test.ts`,
    "export const send = () => fetch(endpoint);",
    "fetch makes a network request",
  ],
  ["scripts/release.mjs", "await fetch(endpoint);", "fetch makes a network request"],
  ["scripts/other.test.mjs", "await fetch(endpoint);", "fetch makes a network request"],

  // ── Manifests and the lockfile ──
  [
    "apps/sample/package.json",
    '{\n  "dependencies": {\n    "electron-updater": "6.0.0"\n  }\n}',
    'dependency "electron-updater"',
  ],
  [
    "packages/lib/package.json",
    '{\n  "devDependencies": {\n    "axios": "1.0.0"\n  }\n}',
    'dependency "axios"',
  ],
  [
    "package.json",
    '{\n  "devDependencies": {\n    "@sentry/cli": "2.0.0"\n  }\n}',
    'dependency "@sentry/cli"',
  ],
  [
    "pnpm-lock.yaml",
    "lockfileVersion: '9.0'\n\npackages:\n\n  '@sentry/node@8.0.0':\n    resolution: {integrity: sha512-x}\n\n  posthog-node@4.0.0:\n    resolution: {integrity: sha512-y}\n\nsnapshots:\n\n  '@sentry/node@8.0.0': {}\n",
    'package "@sentry/node" is installed',
  ],
  ["pnpm-lock.yaml", null, 'package "posthog-node" is installed'],

  // ── What ships besides our source ──
  [
    "apps/desktop/out/main/index.js",
    'import net from "node:net";import other from "node:net";',
    "KNOWN_HITS pins 1",
  ],
  ["apps/desktop/out/main/extra.js", "const r=await fetch(u);", "fetch makes a network request"],
  ["apps/desktop/out/preload/index.cjs", "new WebSocket(u)", "WebSocket opens a connection"],
  ["apps/desktop/out/renderer/assets/index-AbCd1234.js", "navigator.sendBeacon(u,d)", "sendBeacon"],
  [
    "apps/desktop/out/renderer/assets/php-AbCd1234.js",
    "fetch(a);fetch(b);fetch(c);fetch(d);fetch(e);fetch(f)",
    "KNOWN_HITS pins 5",
  ],
  [
    "apps/desktop/node_modules/node-pty/lib/unixTerminal.js",
    'var net = require("net");',
    'import of "net"',
  ],
  [`${SDK}/sdk.mjs`, "fetch(a);fetch(b);fetch(c);fetch(d)", "KNOWN_HITS pins 3"],
  [`${SDK}/telemetry.mjs`, 'import https from"https";https.request(u)', 'import of "https"'],

  // ── A pinned count that no longer holds ──
  [
    "apps/desktop/src/main/window.ts",
    "window.loadURL(rendererUrl(policy));\nother.loadURL(address);",
    "KNOWN_HITS pins 1",
  ],
];

const MUST_PASS = {
  // Prose may mention anything.
  [`${SRC}/comments.ts`]: [
    "// fetch(endpoint) is what this module does not do; see https://docs.vendor.example/why",
    "/**",
    " * Never `new WebSocket(url)`, never XMLHttpRequest, no autoUpdater.",
    " * See https://docs.vendor.example/policy",
    " */",
    "export const answer = 42;",
    "/* one line: fetch(endpoint) */",
  ].join("\n"),
  // Names that merely contain a rule word.
  [`${SRC}/names.ts`]:
    "refetch();\nprefetch(route);\nfetchUser(id);\nconst fetching = true;\nconst state = { fetch: false };",
  // The hosts source may name.
  [`${SRC}/urls.ts`]: [
    'const svg = "http://www.w3.org/2000/svg";',
    'const schema = "https://json-schema.org/draft/2020-12/schema";',
    'const dev = "http://localhost:5173/";',
    'const loopback = ["http://127.0.0.1:8080", "http://[::1]:5173/", "ws://localhost:5173"];',
    "const withPort = `http://127.0.0.1:${port}/health`;",
    'const sample = "https://example.com/docs";',
    'const notUrl = "a // b";',
  ].join("\n"),
  // Tests may also use the hosts reserved for documentation.
  [`${SRC}/policy.test.ts`]: [
    'expect(allowed("https://evil.example/")).toBe(false);',
    'expect(allowed("wss://collector.test/socket")).toBe(false);',
    'expect(allowed("http://192.0.2.1/")).toBe(false);',
    'expect(allowed("https://sub.example.org/x")).toBe(false);',
    'expect(allowed("http://localhost.example.com")).toBe(false);',
    'expect(allowed("//cdn.example/x.js")).toBe(false);',
  ].join("\n"),
  // Literal imports of ordinary modules, on one line or several.
  [`${SRC}/imports.ts`]: [
    'import {\n  readFile,\n  writeFile,\n} from "node:fs/promises";',
    'import { app } from "electron";',
    'const pty = await import("node-pty");',
    'type Pty = typeof import("node-pty");',
    'window.loadURL("app://omega/index.html");',
  ].join("\n"),
  // A method or local function called require is not Node's require.
  [`${SRC}/thread-writer.ts`]:
    "function require(id: string) {\n  return threads.get(id);\n}\nconst thread = require(threadId);\nstore.threads.require(threadId);",
  [`${SRC}/literal-require.cjs`]: 'const path = require("node:path");\nconst fs = require("fs");',
  [`${SRC}/notes.yml`]: "# see https://docs.vendor.example/setup\nname: sample",
  // Installed packages and build output are covered elsewhere, not walked as source.
  [`${SRC}/node_modules/dep/index.js`]: "fetch(endpoint);",
  "apps/desktop/release/mac-arm64/leftover.js": "fetch(endpoint);",
  "apps/desktop/out/renderer-ui/assets/mock.js": 'fetch("https://telemetry.vendor.example/")',
  // Pinned hits at exactly their pinned counts.
  "apps/desktop/src/main/window.ts": "window.loadURL(rendererUrl(options.policy));",
  "apps/desktop/out/main/index.js": 'import net from "node:net";',
  "apps/desktop/out/renderer/assets/php-AbCd1234.js":
    "fetch(a);fetch(b);fetch(c);fetch(d);fetch(e)",
  "apps/desktop/out/renderer/assets/php-ZyXw9876.js":
    'export { t as default } from "./php-AbCd1234.js";',
  [`${SDK}/sdk.mjs`]:
    'import{isIPv4 as a}from"net";fetch(u);fetch(v);describe("range to fetch (x)");new WebSocket(w);process.getBuiltinModule("async_hooks");process.getBuiltinModule("async_hooks")',
  [`${SDK}/sdk.d.ts`]: "declare const f: typeof fetch; // fetch(url) appears in documentation",
  // Network clients are tooling when they arrive transitively; telemetry is not, unless known.
  "pnpm-lock.yaml":
    "lockfileVersion: '9.0'\n\nimporters:\n\n  .:\n    devDependencies:\n      '@sentry/not-a-package-entry':\n        specifier: 1.0.0\n\npackages:\n\n  ws@8.18.0:\n    resolution: {integrity: sha512-x}\n\n  undici@7.0.0:\n    resolution: {integrity: sha512-y}\n\n  '@opentelemetry/api@1.10.0':\n    resolution: {integrity: sha512-z}\n",
  "package.json": '{ "devDependencies": { "typescript": "7.0.2" } }',
};

describe("check-egress", () => {
  it("flags every known-bad snippet, each in its own file", () => {
    const files = Object.fromEntries(MUST_BE_FLAGGED.filter(([, content]) => content !== null));
    const { status, lines, output } = check(files);

    assert.equal(status, 1, output);
    for (const [file, , expected] of MUST_BE_FLAGGED) {
      const reported = lines.filter((line) => line.startsWith(`${file}:`));
      assert.ok(
        reported.some((line) => line.includes(expected)),
        `${file} should be reported with "${expected}"; got:\n${reported.join("\n") || "(nothing)"}`,
      );
    }
  });

  it("stays quiet about comments, allowed hosts, look-alike names and pinned hits", () => {
    const { status, output } = check(MUST_PASS);

    assert.equal(status, 0, output);
    assert.match(output, /check-egress: OK/);
  });

  it("flags one bad file among the good ones, and nothing else", () => {
    const { status, lines } = check({ ...MUST_PASS, [`${SRC}/one.ts`]: "fetch(endpoint);" });

    assert.equal(status, 1);
    assert.deepEqual(
      lines.filter((line) => /^\S+:\d*:? /.test(line) && !line.startsWith("check-egress")),
      [`${SRC}/one.ts:1: fetch makes a network request: fetch(endpoint);`],
    );
  });

  it("fails when there is nothing to scan", () => {
    const { status, output } = check({ "README.md": "nothing here" });

    assert.equal(status, 1);
    assert.match(output, /no source files found/);
  });

  it("says so when there was no build output to scan", () => {
    const { status, output } = check({ [`${SRC}/ok.ts`]: "export const ok = true;" });

    assert.equal(status, 0, output);
    assert.match(output, /no build output found/);
  });
});

describe("urlHost", () => {
  for (const [literal, expected] of [
    ["http://localhost:5173/", { host: "localhost" }],
    ["http://localhost.evil.example/", { host: "localhost.evil.example" }],
    ["http://localhost@evil.example/", { host: "evil.example" }],
    ["http://127.0.0.1.nip.io/", { host: "127.0.0.1.nip.io" }],
    ["HTTPS://EXAMPLE.COM/Path", { host: "example.com" }],
    ["http://[::1]:5173/", { host: "[::1]" }],
    ["wss://collector.example/socket", { host: "collector.example" }],
    ["//cdn.example/lib.js", { host: "cdn.example" }],
    ["http://127.0.0.1:${port}/health", { host: "127.0.0.1" }],
    ["http://localhost:${port}", { host: "localhost" }],
    ["https://${host}/v1", { problem: "URL with a computed host" }],
    ["https://api.${zone}.example/", { problem: "URL with a computed host" }],
    ["https://localhost@${host}/", { problem: "URL with a computed host" }],
    ["http://localhost:5173.evil.example/", { problem: "URL that cannot be parsed" }],
    ["ws://", { problem: "URL that cannot be parsed" }],
  ]) {
    it(`reads ${literal}`, () => {
      assert.deepEqual(urlHost(literal), expected);
    });
  }
});

describe("codeLines", () => {
  const kept = (text, file = "sample.ts") => codeLines(text, file).map((line) => line.trim());

  it("sets aside line comments and block comments that start a line", () => {
    assert.deepEqual(kept("// a\ncode();\n/* b */\n/**\n * c\n */\nmore();"), [
      "",
      "code();",
      "",
      "",
      "",
      "",
      "more();",
    ]);
  });

  it("keeps a line that starts with * outside a block comment", () => {
    assert.deepEqual(kept("const n = 2\n  * call();"), ["const n = 2", "* call();"]);
  });

  it("keeps code that follows the end of a block comment", () => {
    assert.deepEqual(kept("/* a */ call();\n/*\n b\n*/ other();"), ["call();", "", "", "other();"]);
  });

  it("does not let a comment that opens after code swallow the next lines", () => {
    assert.deepEqual(kept("call(); /* note\nother();"), ["call(); /* note", "other();"]);
  });

  it("keeps a would-be comment that interpolates, since a template would run it", () => {
    assert.deepEqual(kept("const s = `\n// ${call()}\n`;"), ["const s = `", "// ${call()}", "`;"]);
  });

  it("reads # comments in YAML only", () => {
    assert.deepEqual(kept("# note\nkey: value", "config.yml"), ["", "key: value"]);
    assert.deepEqual(kept("#private = 1;"), ["#private = 1;"]);
  });
});

describe("lockfilePackages", () => {
  it("reads names from the packages section only, scoped or not", () => {
    const names = lockfilePackages(
      "importers:\n\n  .:\n    dependencies:\n      left-pad:\n        specifier: 1.0.0\n\npackages:\n\n  '@scope/name@1.2.3':\n    resolution: {}\n\n  plain@2.0.0:\n    resolution: {}\n\n  '@scope/name@2.0.0':\n    resolution: {}\n\nsnapshots:\n\n  other@1.0.0: {}\n",
    );
    assert.deepEqual([...names.keys()], ["@scope/name", "plain"]);
  });
});
