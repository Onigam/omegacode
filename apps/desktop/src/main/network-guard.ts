/**
 * Runtime tripwire: the main process makes no network connection and opens no listening
 * socket, and any attempt is refused before it reaches the operating system.
 *
 * The Content-Security-Policy, the request filter and the resolver rules (security.ts,
 * privacy-switches.ts) only bind Chromium's network stack. Node's own — `net`, `tls`,
 * `http(s)`, `http2`, `fetch` (undici), any WebSocket client — is a separate stack, and all
 * of it ends in `net.Socket.prototype.connect`. Patching that one method, plus the few
 * other ways a socket is born, turns "nothing in the main process dials out" from a claim
 * about source code into a property of the running process, bundled dependencies included.
 *
 * Refused:
 * - `net.Socket.prototype.connect` to anything but a local pipe (unix-domain socket path);
 * - `net.Server.prototype.listen`, in every form — nothing the app ships listens;
 * - UDP: `dgram.createSocket` and binding, connecting or sending on a `dgram.Socket`;
 * - every `dns` lookup and query (the resolver has its own sockets, outside `net`);
 * - `inspector.open`, which listens on a TCP port for a debugger;
 * - `new Worker(…)`: a worker thread gets its own, unpatched copy of these modules.
 *
 * Allowed, because it is not network and the app needs it: sockets wrapped around an
 * existing handle (child process stdio, the pseudo-terminal) never call `connect`; and
 * connecting to a unix-domain socket path stays possible, since that reaches only a process
 * on this machine that chose to listen there.
 *
 * Not covered, and said plainly: native code and `process.binding` can still reach the
 * socket layer, Electron's own `net` module uses Chromium's stack (bound by the Chromium
 * rules instead), and child processes are separate programs. `pnpm check:egress` looks for
 * those in the source.
 */
import dgram from "node:dgram";
import dns from "node:dns";
import inspector from "node:inspector";
import { syncBuiltinESMExports } from "node:module";
import net from "node:net";
import workerThreads from "node:worker_threads";

/** What kind of host an attempt named. The host itself is never recorded. */
export type HostClass = "loopback" | "private" | "link-local" | "public" | "name" | "none";

export interface Refusal {
  /** The patched entry point, e.g. `net.connect`. */
  api: string;
  /** Host class and port only — never a URL, an address or anything that was to be sent. */
  target: string;
}

export class NetworkBlockedError extends Error {
  readonly code = "ERR_OMEGA_NETWORK_BLOCKED";
  readonly refusal: Refusal;

  constructor(refusal: Refusal) {
    super(
      `Omega Code makes no network connection of its own: ${refusal.api} (${refusal.target}) was refused.`,
    );
    this.name = "NetworkBlockedError";
    this.refusal = refusal;
  }
}

// ── Decisions (pure) ─────────────────────────────────────────────────────────

function isRecord(value: unknown): value is Record<string | symbol, unknown> {
  return typeof value === "object" && value !== null;
}

function ipv4Class(host: string): HostClass | null {
  const parts = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (parts === null) {
    return null;
  }
  const [a, b] = [Number(parts[1]), Number(parts[2])];
  if (a === 127) return "loopback";
  if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) return "private";
  if (a === 169 && b === 254) return "link-local";
  return "public";
}

function ipv6Class(host: string): HostClass {
  const address = host.toLowerCase();
  if (address === "::1") return "loopback";
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(address);
  if (mapped?.[1] !== undefined) return ipv4Class(mapped[1]) ?? "public";
  if (/^fe[89ab]/.test(address)) return "link-local";
  if (/^f[cd]/.test(address)) return "private";
  return "public";
}

/** Sorts a host into a class for the log. Only the class is kept. */
export function classifyHost(host: unknown): HostClass {
  if (typeof host !== "string" || host === "") {
    return "none";
  }
  const bare = host.replace(/^\[|\]$/g, "");
  if (bare.toLowerCase() === "localhost") return "loopback";
  if (bare.includes(":")) return ipv6Class(bare);
  return ipv4Class(bare) ?? "name";
}

function describePort(port: unknown): string {
  return typeof port === "number" || typeof port === "string" ? String(port) : "none";
}

export type ConnectTarget = { kind: "pipe" } | { kind: "network"; target: string };

/** Node marks arguments it has already normalised with this symbol on the array. */
function isNormalizedArgs(value: unknown): value is unknown[] {
  return (
    Array.isArray(value) &&
    Object.getOwnPropertySymbols(value).some((symbol) => symbol.description === "normalizedArgs")
  );
}

/**
 * Reads the arguments of `socket.connect` the way Node does (`normalizeArgs` in lib/net.js):
 * an options object, a string that is not a number (a pipe path), or `port[, host]`. A
 * connection is local only when it names a pipe path; everything else is TCP.
 */
export function classifyConnect(args: readonly unknown[]): ConnectTarget {
  const first = isNormalizedArgs(args[0]) ? args[0][0] : args[0];
  if (isRecord(first) && !Array.isArray(first)) {
    if (typeof first.path === "string" && first.path !== "") {
      return { kind: "pipe" };
    }
    // Node connects to localhost when no host is given.
    const host = first.host ?? "localhost";
    return {
      kind: "network",
      target: `${classifyHost(host)} port ${describePort(first.port)}`,
    };
  }
  if (typeof first === "string" && first !== "" && Number.isNaN(Number(first))) {
    return { kind: "pipe" };
  }
  const host = typeof args[1] === "string" ? args[1] : "localhost";
  return { kind: "network", target: `${classifyHost(host)} port ${describePort(first)}` };
}

/** Says what a `server.listen` call asked for. Every form is refused; this is for the log. */
export function describeListen(args: readonly unknown[]): string {
  const first = args[0];
  if (isRecord(first)) {
    if (typeof first.path === "string") return "pipe";
    if ("fd" in first || "_handle" in first) return "handle";
    return `${classifyHost(first.host)} port ${describePort(first.port)}`;
  }
  if (typeof first === "string" && Number.isNaN(Number(first))) return "pipe";
  const host = typeof args[1] === "string" ? args[1] : undefined;
  return `${classifyHost(host)} port ${describePort(first)}`;
}

// ── Installation ─────────────────────────────────────────────────────────────

type AnyFunction = (this: unknown, ...args: unknown[]) => unknown;

function isFunction(value: unknown): value is AnyFunction {
  return typeof value === "function";
}

/** Queries on `dns`, `dns.promises` and both `Resolver` classes. */
const DNS_QUERIES = [
  "lookup",
  "lookupService",
  "resolve",
  "resolve4",
  "resolve6",
  "resolveAny",
  "resolveCaa",
  "resolveCname",
  "resolveMx",
  "resolveNaptr",
  "resolveNs",
  "resolvePtr",
  "resolveSoa",
  "resolveSrv",
  "resolveTlsa",
  "resolveTxt",
  "reverse",
];

export interface NetworkGuard {
  /**
   * Where refusals go. Until this is called they are kept (a bounded number), so that what
   * happened before the log file existed is not lost; they are replayed to the sink.
   */
  reportTo(sink: (refusal: Refusal) => void): void;
  /** Puts the original functions back. For tests. */
  uninstall(): void;
}

const MAX_EARLY_REFUSALS = 50;

/**
 * Installs the tripwire. Call it before any other module is loaded: code that runs earlier
 * could keep a reference to an original function.
 */
export function installNetworkGuard(): NetworkGuard {
  const restores: (() => void)[] = [];
  const early: Refusal[] = [];
  let sink: ((refusal: Refusal) => void) | null = null;

  const refuse = (api: string, target: string): NetworkBlockedError => {
    const refusal: Refusal = { api, target };
    if (sink !== null) {
      sink(refusal);
    } else if (early.length < MAX_EARLY_REFUSALS) {
      early.push(refusal);
    }
    return new NetworkBlockedError(refusal);
  };

  /** Replaces `owner[name]`; a missing optional function is skipped, a required one is a bug. */
  const patch = (
    owner: object,
    name: string,
    replacement: (original: AnyFunction) => AnyFunction,
    required = true,
  ): void => {
    const descriptor = Object.getOwnPropertyDescriptor(owner, name);
    const original: unknown = descriptor?.value;
    if (descriptor === undefined || !isFunction(original)) {
      if (required) {
        throw new Error(`network guard: ${name} is not a function and cannot be guarded`);
      }
      return;
    }
    Object.defineProperty(owner, name, { ...descriptor, value: replacement(original) });
    restores.push(() => Object.defineProperty(owner, name, descriptor));
  };

  const refuseAlways = (api: string, target: (args: readonly unknown[]) => string) => {
    return (): AnyFunction =>
      function refused(...args) {
        throw refuse(api, target(args));
      };
  };

  patch(net.Socket.prototype, "connect", (original) => {
    return function connect(...args) {
      const target = classifyConnect(args);
      if (target.kind === "pipe") {
        return original.apply(this, args);
      }
      throw refuse("net.connect", target.target);
    };
  });
  patch(net.Server.prototype, "listen", refuseAlways("net.listen", describeListen));

  const udp = () => "udp";
  patch(dgram, "createSocket", refuseAlways("dgram.createSocket", udp));
  for (const method of ["bind", "connect", "send"]) {
    patch(dgram.Socket.prototype, method, refuseAlways(`dgram.${method}`, udp));
  }

  const query = () => "dns";
  for (const name of DNS_QUERIES) {
    patch(dns, name, refuseAlways(`dns.${name}`, query), false);
    patch(dns.Resolver.prototype, name, refuseAlways(`dns.${name}`, query), false);
    // The promise API reports failure by rejecting, so that is how it is refused.
    const rejecting = (): AnyFunction =>
      function refused() {
        return Promise.reject(refuse(`dns.promises.${name}`, "dns"));
      };
    patch(dns.promises, name, rejecting, false);
    patch(dns.promises.Resolver.prototype, name, rejecting, false);
  }

  patch(
    inspector,
    "open",
    refuseAlways("inspector.open", () => "debugger port"),
  );

  // A worker thread is a fresh instance of Node with its own, unguarded `net`. Nothing the
  // app ships starts one, so the constructor is closed rather than chased into each worker.
  patch(workerThreads, "Worker", (original) => {
    const closed = function Worker(): never {
      throw refuse("worker_threads.Worker", "worker thread");
    };
    closed.prototype = original.prototype;
    return closed;
  });

  // `import { createSocket } from "node:dgram"` binds to a copy of the export; this makes
  // the copies follow the replacements above.
  syncBuiltinESMExports();

  return {
    reportTo(next) {
      sink = next;
      for (const refusal of early.splice(0)) {
        next(refusal);
      }
    },
    uninstall() {
      for (const restore of restores.splice(0).reverse()) {
        restore();
      }
      syncBuiltinESMExports();
    },
  };
}
