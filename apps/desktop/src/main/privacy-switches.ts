/**
 * Chromium command-line switches that stop the browser layer from using the network on its
 * own. They must be appended before the app is ready.
 *
 * Every name here was checked against the Electron 45 framework binary (`strings` on
 * "Electron Framework"): a switch Chromium does not know is silently ignored, so an
 * unverified entry would be a false promise. For that reason the usual Chrome hardening
 * flags are absent — `disable-background-networking`, `disable-component-update`,
 * `disable-domain-reliability`, `no-pings` and the `MediaRouter` / `OptimizationHints` /
 * safe-browsing features belong to Chrome's browser layer, which Electron does not ship.
 */
import type { OriginPolicy } from "./origin-policy.ts";

export interface PrivacySwitch {
  name: string;
  value?: string;
  /** What the switch prevents; kept next to the switch so the list explains itself. */
  prevents: string;
}

export interface CommandLine {
  appendSwitch(name: string, value?: string): void;
}

/**
 * A proxy that does not exist: a closed port on this machine. A connection sent there is
 * refused by the local kernel and never becomes a packet on any network.
 */
export const BLACK_HOLE_PROXY = "socks5://127.0.0.1:1";

/**
 * Hosts that skip the proxy. `<-loopback>` removes Chromium's built-in exceptions (loopback
 * and link-local addresses), leaving only what is listed: nothing in production, the dev
 * server's host in development.
 */
function proxyBypassList(policy: OriginPolicy): string {
  const hosts = ["<-loopback>"];
  if (policy.devServer !== null) {
    hosts.push(new URL(policy.devServer.url).hostname);
  }
  return hosts.join(";");
}

function hostResolverRules(policy: OriginPolicy): string {
  const rules = ["MAP * ~NOTFOUND"];
  if (policy.devServer !== null) {
    rules.push(`EXCLUDE ${new URL(policy.devServer.url).hostname}`);
  }
  return rules.join(", ");
}

export function privacySwitches(policy: OriginPolicy): PrivacySwitch[] {
  return [
    {
      name: "host-resolver-rules",
      value: hostResolverRules(policy),
      prevents:
        "Every DNS lookup by Chromium's network stack: no host name resolves, so nothing in " +
        "the browser layer can reach a remote server by name even if a request slipped past " +
        "the request filter. The app itself is served from app://omega, which needs no lookup.",
    },
    {
      name: "proxy-server",
      value: BLACK_HOLE_PROXY,
      prevents:
        "Every connection Chromium's network stack would open itself, whatever asked for it " +
        "and whether or not the request filter can see it — WebRTC's TCP connections to a " +
        "TURN server cannot be seen, and an IP address needs no DNS lookup. The app's own " +
        "pages are unaffected: app://omega is answered inside the process. A fixed proxy " +
        "also means the system proxy settings are not consulted: no WPAD discovery, no PAC " +
        "script download.",
    },
    {
      name: "proxy-bypass-list",
      value: proxyBypassList(policy),
      prevents:
        "Chromium's built-in exceptions to the proxy (loopback and link-local addresses) " +
        "from leaving a way around it. Only the dev server, in development, is exempt.",
    },
    {
      name: "disable-speech-api",
      prevents:
        "The Web Speech API, whose recognition half streams microphone audio to a remote " +
        "service. The app has no use for speech.",
    },
  ];
}

export function applyPrivacySwitches(commandLine: CommandLine, policy: OriginPolicy): void {
  for (const { name, value } of privacySwitches(policy)) {
    if (value === undefined) {
      commandLine.appendSwitch(name);
    } else {
      commandLine.appendSwitch(name, value);
    }
  }
}
