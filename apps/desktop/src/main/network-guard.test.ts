// @vitest-environment node
import { spawn } from "node:child_process";
import dgram, { createSocket } from "node:dgram";
import dns from "node:dns";
import { mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import inspector from "node:inspector";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import tls from "node:tls";
import { Worker } from "node:worker_threads";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  classifyConnect,
  classifyHost,
  describeListen,
  installNetworkGuard,
  NetworkBlockedError,
  type NetworkGuard,
  type Refusal,
} from "./network-guard.ts";

/** What `net.createConnection` hands to `socket.connect`: arguments Node already normalised. */
function normalized(options: object): unknown[] {
  return Object.assign([options, null], { [Symbol("normalizedArgs")]: true });
}

describe("classifyHost", () => {
  it.each([
    ["localhost", "loopback"],
    ["LOCALHOST", "loopback"],
    ["127.0.0.1", "loopback"],
    ["127.8.9.10", "loopback"],
    ["::1", "loopback"],
    ["[::1]", "loopback"],
    ["::ffff:127.0.0.1", "loopback"],
    ["10.1.2.3", "private"],
    ["172.16.0.1", "private"],
    ["172.32.0.1", "public"],
    ["192.168.1.1", "private"],
    ["fd12:3456::1", "private"],
    ["169.254.169.254", "link-local"],
    ["fe80::1", "link-local"],
    ["192.0.2.1", "public"],
    ["2001:db8::1", "public"],
    ["api.example.test", "name"],
    ["", "none"],
    [undefined, "none"],
    [42, "none"],
  ])("%j is %s", (host, expected) => {
    expect(classifyHost(host)).toBe(expected);
  });
});

describe("classifyConnect", () => {
  it.each<[string, unknown[]]>([
    ["a path string", ["/tmp/agent.sock"]],
    ["an options object with a path", [{ path: "/tmp/agent.sock" }]],
    ["normalised arguments with a path", [normalized({ path: "/tmp/agent.sock" })]],
  ])("lets %s through as a pipe", (_name, args) => {
    expect(classifyConnect(args)).toEqual({ kind: "pipe" });
  });

  it.each<[string, unknown[], string]>([
    ["port and host", [443, "192.0.2.1"], "public port 443"],
    ["a port alone", [8080], "loopback port 8080"],
    ["a numeric string, which Node reads as a port", ["8080"], "loopback port 8080"],
    ["options with host and port", [{ host: "api.example.test", port: 443 }], "name port 443"],
    ["options with a port only", [{ port: 9229 }], "loopback port 9229"],
    ["normalised arguments", [normalized({ host: "10.0.0.5", port: 22 })], "private port 22"],
    ["an empty path", [{ path: "", host: "192.0.2.1", port: 80 }], "public port 80"],
    ["a path that is not a string", [{ path: 1, port: 80 }], "loopback port 80"],
    // Node treats an array without its marker as an options object: no path, so TCP.
    ["an unmarked array", [[{ path: "/tmp/agent.sock" }, null]], "loopback port none"],
    ["no arguments", [], "loopback port none"],
  ])("refuses %s", (_name, args, target) => {
    expect(classifyConnect(args)).toEqual({ kind: "network", target });
  });
});

describe("describeListen", () => {
  it.each<[unknown[], string]>([
    [[0], "none port 0"],
    [[8080, "0.0.0.0"], "public port 8080"],
    [[{ port: 3000, host: "127.0.0.1" }], "loopback port 3000"],
    [["/tmp/agent.sock"], "pipe"],
    [[{ path: "/tmp/agent.sock" }], "pipe"],
    [[{ fd: 3 }], "handle"],
  ])("%j is %s", (args, expected) => {
    expect(describeListen(args)).toBe(expected);
  });
});

describe("installNetworkGuard", () => {
  // Loopback, and a port from the reserved range that nothing listens on: were the guard to
  // fail, the attempt still could not leave this machine. 192.0.2.1 is TEST-NET-1, reserved
  // for documentation and never routed.
  const CLOSED_PORT = 49151;
  let guard: NetworkGuard;
  let refusals: Refusal[];
  let scratch: string;

  beforeEach(() => {
    scratch = mkdtempSync(join(tmpdir(), "omega-guard-"));
    refusals = [];
    guard = installNetworkGuard();
    guard.reportTo((refusal) => refusals.push(refusal));
  });

  afterEach(() => {
    guard.uninstall();
    rmSync(scratch, { recursive: true, force: true });
  });

  function blocked(action: () => unknown): Refusal {
    try {
      action();
    } catch (error) {
      if (error instanceof NetworkBlockedError) {
        return error.refusal;
      }
      throw error;
    }
    throw new Error("the guard let the call through");
  }

  it("refuses a TCP connection to this machine before a socket is opened", () => {
    const socket = new net.Socket();
    expect(blocked(() => socket.connect(CLOSED_PORT, "127.0.0.1"))).toEqual({
      api: "net.connect",
      target: "loopback port 49151",
    });
    expect(socket.connecting).toBe(false);
    expect(refusals).toEqual([{ api: "net.connect", target: "loopback port 49151" }]);
  });

  it("refuses a TCP connection to a remote address", () => {
    expect(blocked(() => net.connect(443, "192.0.2.1")).target).toBe("public port 443");
    expect(blocked(() => net.createConnection({ host: "192.0.2.1", port: 80 })).target).toBe(
      "public port 80",
    );
  });

  it("refuses TLS, which connects through the same method", () => {
    expect(blocked(() => tls.connect({ host: "192.0.2.1", port: 443 })).api).toBe("net.connect");
  });

  it("refuses an HTTP request made with node:http", async () => {
    const error = await new Promise<unknown>((resolve) => {
      try {
        http.get({ host: "127.0.0.1", port: CLOSED_PORT, path: "/" }).on("error", resolve);
      } catch (thrown) {
        resolve(thrown);
      }
    });
    expect(error).toBeInstanceOf(NetworkBlockedError);
  });

  it("refuses fetch, which ends in the same method", async () => {
    const outcome = await fetch(`http://127.0.0.1:${CLOSED_PORT}/`).then(
      () => null,
      (error: unknown) => error,
    );
    expect(outcome).toBeInstanceOf(TypeError);
    expect(outcome).toHaveProperty("cause.code", "ERR_OMEGA_NETWORK_BLOCKED");
    expect(refusals).toEqual([{ api: "net.connect", target: "loopback port 49151" }]);
  });

  it("lets a unix-domain socket connection through to its ordinary error", async () => {
    const error = await new Promise<NodeJS.ErrnoException>((resolve) => {
      net.connect(join(scratch, "nobody-listens.sock")).on("error", resolve);
    });
    expect(error.code).toBe("ENOENT");
    expect(refusals).toEqual([]);
  });

  it("leaves a child process's stdio alone: those pipes are handles, never connections", async () => {
    // What the agent SDK's transport and the shell probe do: start a program, talk over pipes.
    const child = spawn(process.execPath, ["-e", "process.stdin.pipe(process.stdout)"], {
      stdio: ["pipe", "pipe", "ignore"],
    });
    let echoed = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      echoed += chunk;
    });
    child.stdin.end("over the pipe");
    const exitCode = await new Promise((resolve) => child.on("close", resolve));

    expect(exitCode).toBe(0);
    expect(echoed).toBe("over the pipe");
    expect(refusals).toEqual([]);
  });

  it("refuses to listen, on a port and on a path alike", () => {
    const server = net.createServer();
    expect(blocked(() => server.listen(0))).toEqual({ api: "net.listen", target: "none port 0" });
    expect(blocked(() => server.listen(join(scratch, "server.sock"))).target).toBe("pipe");
    expect(blocked(() => http.createServer().listen(0, "127.0.0.1")).target).toBe(
      "loopback port 0",
    );
    expect(server.listening).toBe(false);
  });

  it("refuses UDP sockets, through the module and through an existing import binding", () => {
    expect(blocked(() => dgram.createSocket("udp4")).api).toBe("dgram.createSocket");
    expect(blocked(() => createSocket("udp4")).api).toBe("dgram.createSocket");
    // A socket made before the guard existed is still stopped at its methods.
    expect(blocked(() => Reflect.apply(dgram.Socket.prototype.send, null, [])).api).toBe(
      "dgram.send",
    );
  });

  it("refuses DNS lookups and queries in every API style", async () => {
    expect(blocked(() => dns.lookup("example.test", () => {})).api).toBe("dns.lookup");
    expect(blocked(() => dns.resolve4("example.test", () => {})).api).toBe("dns.resolve4");
    expect(blocked(() => new dns.Resolver().resolveTxt("example.test", () => {})).api).toBe(
      "dns.resolveTxt",
    );
    await expect(dns.promises.lookup("example.test")).rejects.toBeInstanceOf(NetworkBlockedError);
    await expect(new dns.promises.Resolver().resolve("example.test")).rejects.toBeInstanceOf(
      NetworkBlockedError,
    );
  });

  it("refuses to open the inspector port", () => {
    expect(blocked(() => inspector.open(0, "127.0.0.1")).api).toBe("inspector.open");
    expect(inspector.url()).toBeUndefined();
  });

  it("refuses worker threads, which would get unguarded modules", () => {
    expect(blocked(() => new Worker("", { eval: true })).api).toBe("worker_threads.Worker");
  });

  it("never records the host, only its class", () => {
    blocked(() => net.connect({ host: "secret-project.example.test", port: 8443 }));
    expect(JSON.stringify(refusals)).not.toContain("secret-project");
    expect(refusals).toEqual([{ api: "net.connect", target: "name port 8443" }]);
  });

  it("keeps refusals made before a sink exists and replays them", () => {
    guard.uninstall();
    guard = installNetworkGuard();
    blocked(() => net.connect(443, "192.0.2.1"));

    const replayed: Refusal[] = [];
    guard.reportTo((refusal) => replayed.push(refusal));
    expect(replayed).toEqual([{ api: "net.connect", target: "public port 443" }]);
  });

  it("puts the originals back on uninstall", async () => {
    guard.uninstall();
    expect(new Worker("", { eval: true }).terminate()).toBeInstanceOf(Promise);
    const server = net.createServer();
    await new Promise<void>((resolve) => server.listen(join(scratch, "restored.sock"), resolve));
    expect(server.listening).toBe(true);
    await new Promise((resolve) => server.close(resolve));
    guard = installNetworkGuard();
  });
});
