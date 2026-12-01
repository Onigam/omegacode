import { DEFAULT_SETTINGS, type EngineEvent, type Settings } from "@omegacode/contracts";
import { describe, expect, test } from "vitest";
import { createEventBus } from "../event-bus.ts";
import { silentLogger } from "../logger.ts";
import { createFakeTime } from "../testing/fake-time.ts";
import {
  CHECKING_PROBLEM,
  createProviderRegistry,
  PROBE_TIMEOUT_MS,
  type ProviderSource,
} from "./registry.ts";
import { createFakeProvider, type FakeProvider, READY_INFO } from "./testing/fake-provider.ts";

const codex: ProviderSource = { id: "codex", label: "Codex", unavailable: "Not yet." };

function setup(sources: (fake: FakeProvider) => ProviderSource[] = (fake) => [fake.source, codex]) {
  const time = createFakeTime();
  const provider = createFakeProvider();
  const bus = createEventBus(silentLogger);
  const events: EngineEvent[] = [];
  bus.subscribe((event) => events.push(event));
  let settings: Settings = DEFAULT_SETTINGS;
  const registry = createProviderRegistry({
    sources: sources(provider),
    settings: {
      get: () => settings,
      set: (next) => {
        settings = next;
      },
    },
    env: { PATH: "/usr/bin", CLAUDECODE: "1" },
    bus,
    timers: time,
    log: silentLogger,
  });
  return {
    time,
    provider,
    events,
    registry,
    setSettings: (next: Settings) => {
      settings = next;
    },
  };
}

describe("provider registry", () => {
  test("before the first probe a provider is 'checking'; one without an adapter says why", () => {
    const { registry } = setup();
    expect(registry.list()).toEqual([
      {
        id: "claude",
        label: "Claude Code",
        available: false,
        binaryPath: null,
        version: null,
        auth: "unknown",
        models: [],
        problem: CHECKING_PROBLEM,
      },
      {
        id: "codex",
        label: "Codex",
        available: false,
        binaryPath: null,
        version: null,
        auth: "unknown",
        models: [],
        problem: "Not yet.",
      },
    ]);
  });

  test("refresh probes, announces the result once and returns it", async () => {
    const { registry, events, time } = setup();
    const result = await registry.refresh();
    expect(result[0]).toEqual(READY_INFO);
    expect(result[1]?.problem).toBe("Not yet.");
    expect(events).toEqual([{ type: "providers.changed", providers: result }]);
    expect(registry.list()).toEqual(result);
    // The timeout guard does not outlive the probe.
    expect(time.pending).toBe(0);
  });

  test("probes with the configured binary path and the agent environment", async () => {
    const { registry, provider, setSettings } = setup();
    setSettings({
      ...DEFAULT_SETTINGS,
      providers: {
        ...DEFAULT_SETTINGS.providers,
        claude: { binaryPath: "/opt/claude", defaultModel: null },
      },
    });
    await registry.refresh();
    expect(provider.probes).toEqual([
      {
        binaryPath: "/opt/claude",
        env: expect.objectContaining({ PATH: "/usr/bin", DISABLE_TELEMETRY: "1" }),
      },
    ]);
    expect(provider.probes[0]?.env).not.toHaveProperty("CLAUDECODE");
  });

  test("a probe that throws becomes the provider's problem", async () => {
    const { registry, provider } = setup();
    provider.probeError = new Error("claude exploded");
    const [claude] = await registry.refresh();
    expect(claude).toMatchObject({ available: false, auth: "unknown", problem: "claude exploded" });
  });

  test("an adapter factory that throws becomes the provider's problem, and is retried", async () => {
    let attempts = 0;
    const { registry } = setup((fake) => [
      {
        id: "claude",
        label: "Claude Code",
        create: () => {
          attempts += 1;
          if (attempts === 1) throw new Error("not implemented yet");
          return fake.adapter;
        },
      },
    ]);
    expect((await registry.refresh())[0]).toMatchObject({
      available: false,
      problem: "not implemented yet",
    });
    expect((await registry.refresh())[0]).toMatchObject({ available: true, problem: null });
  });

  test("a probe that never answers times out", async () => {
    const { registry, time } = setup((fake) => [
      {
        id: "claude",
        label: "Claude Code",
        create: () => ({ ...fake.adapter, probe: () => new Promise(() => {}) }),
      },
    ]);
    const refreshing = registry.refresh();
    await Promise.resolve();
    time.advance(PROBE_TIMEOUT_MS);
    expect((await refreshing)[0]?.problem).toBe("Checking Claude Code took too long.");
  });

  test("requireAdapter refuses a provider that cannot run turns", async () => {
    const { registry, provider } = setup();
    expect(() => registry.requireAdapter("claude")).toThrow(
      expect.objectContaining({ code: "provider_unavailable", message: CHECKING_PROBLEM }),
    );
    await registry.refresh();
    expect(registry.requireAdapter("claude").id).toBe("claude");
    expect(() => registry.requireAdapter("codex")).toThrow(
      expect.objectContaining({ code: "provider_unavailable", message: "Not yet." }),
    );

    provider.info = { ...READY_INFO, available: false, problem: "Install Claude Code first." };
    await registry.refresh();
    expect(() => registry.requireAdapter("claude")).toThrow("Install Claude Code first.");
  });

  test("whenProbed waits for the first answer only", async () => {
    const { registry } = setup();
    void registry.refresh();
    await registry.whenProbed("claude");
    expect(registry.list()[0]?.available).toBe(true);
    await registry.whenProbed("claude");
  });

  test("after dispose nothing more is announced", async () => {
    const { registry, events } = setup();
    const refreshing = registry.refresh();
    registry.dispose();
    await refreshing;
    expect(events).toEqual([]);
  });
});
