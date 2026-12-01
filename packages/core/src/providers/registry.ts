/**
 * Holds the provider adapters and what is known about them. Probing never blocks the engine
 * and never takes it down: whatever an adapter (or its factory) throws becomes the
 * provider's `problem`.
 */
import type { ProviderId, ProviderInfo } from "@omegacode/contracts";
import { buildAgentEnv } from "../agent-env.ts";
import type { Timers } from "../deps.ts";
import { EngineError } from "../errors.ts";
import { type EventBus, errorMessage } from "../event-bus.ts";
import type { Logger } from "../logger.ts";
import type { SettingsRepo } from "../store/settings-repo.ts";
import type { ProviderAdapter, ProviderAdapterDeps } from "./port.ts";

/** A provider the engine knows about: either a way to build its adapter, or why there is none. */
export type ProviderSource =
  | { id: ProviderId; label: string; create: (deps: ProviderAdapterDeps) => ProviderAdapter }
  | { id: ProviderId; label: string; unavailable: string };

export interface ProviderRegistry {
  /** What is currently known, in source order. Never waits. */
  list(): ProviderInfo[];
  /** Probes every provider again, announces the result, and returns it. */
  refresh(): Promise<ProviderInfo[]>;
  /**
   * Resolves once the provider has been probed at least once. Lets a message sent in the
   * first moments after launch wait for the answer instead of failing on "Checking…".
   */
  whenProbed(id: ProviderId): Promise<void>;
  /** The adapter of a provider that can run turns. Throws `provider_unavailable` otherwise. */
  requireAdapter(id: ProviderId): ProviderAdapter;
  /** Stops announcing. Probes still in flight are ignored when they return. */
  dispose(): void;
}

export interface ProviderRegistryDeps {
  sources: readonly ProviderSource[];
  settings: SettingsRepo;
  /** The host environment; the registry derives the agent environment from it. */
  env: Record<string, string>;
  bus: EventBus;
  timers: Timers;
  log: Logger;
}

/** A probe runs a binary; if that hangs, the provider must not stay "Checking…" forever. */
export const PROBE_TIMEOUT_MS = 30_000;

export const CHECKING_PROBLEM = "Checking…";

function unavailable(source: ProviderSource, problem: string): ProviderInfo {
  return {
    id: source.id,
    label: source.label,
    available: false,
    binaryPath: null,
    version: null,
    auth: "unknown",
    models: [],
    problem,
  };
}

export function createProviderRegistry(deps: ProviderRegistryDeps): ProviderRegistry {
  const { sources, settings, bus, timers, log } = deps;
  const adapters = new Map<ProviderId, ProviderAdapter>();
  const infos = new Map<ProviderId, ProviderInfo>(
    sources.map((source) => [
      source.id,
      unavailable(source, "create" in source ? CHECKING_PROBLEM : source.unavailable),
    ]),
  );
  const probed = new Set<ProviderId>();
  let disposed = false;
  let queue: Promise<unknown> = Promise.resolve();

  const list = () => [...infos.values()];

  /** Builds the adapter on first use. A factory that throws is retried on the next refresh. */
  function adapterFor(source: Extract<ProviderSource, { create: unknown }>): ProviderAdapter {
    const existing = adapters.get(source.id);
    if (existing) return existing;
    const adapter = source.create({ log, timers });
    adapters.set(source.id, adapter);
    return adapter;
  }

  function withTimeout(probe: Promise<ProviderInfo>, label: string): Promise<ProviderInfo> {
    return new Promise<ProviderInfo>((resolve, reject) => {
      const cancel = timers.setTimeout(
        () => reject(new Error(`Checking ${label} took too long.`)),
        PROBE_TIMEOUT_MS,
      );
      probe.then(resolve, reject).finally(cancel);
    });
  }

  async function probe(source: ProviderSource): Promise<ProviderInfo> {
    if (!("create" in source)) return unavailable(source, source.unavailable);
    try {
      const adapter = adapterFor(source);
      const current = settings.get();
      const info = await withTimeout(
        adapter.probe({
          binaryPath: current.providers[source.id].binaryPath,
          env: buildAgentEnv(deps.env, { disableTelemetry: current.disableAgentTelemetry }),
        }),
        source.label,
      );
      return { ...info, id: source.id };
    } catch (error) {
      log.warn("provider probe failed", { provider: source.id, error: errorMessage(error) });
      return unavailable(source, errorMessage(error));
    }
  }

  async function probeAll(): Promise<ProviderInfo[]> {
    if (disposed) return list();
    const results = await Promise.all(sources.map(probe));
    if (disposed) return list();
    for (const info of results) {
      infos.set(info.id, info);
      probed.add(info.id);
    }
    bus.emit({ type: "providers.changed", providers: list() });
    return list();
  }

  return {
    list,
    refresh() {
      // One round at a time, in request order: a refresh asked for after a settings change
      // must not be answered by a probe that started before it.
      const round = queue.then(probeAll);
      queue = round.catch(() => undefined);
      return round;
    },
    async whenProbed(id) {
      if (!probed.has(id)) await queue;
    },
    requireAdapter(id) {
      const info = infos.get(id);
      const adapter = adapters.get(id);
      if (!info?.available || !adapter) {
        throw new EngineError(
          "provider_unavailable",
          info?.problem ?? "This provider is not available.",
        );
      }
      return adapter;
    },
    dispose() {
      disposed = true;
    },
  };
}
