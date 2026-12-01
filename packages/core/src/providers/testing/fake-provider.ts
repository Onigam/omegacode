/**
 * A scriptable provider for tests: the test plays the agent by pushing `ProviderEvent`s into
 * a session, and inspects what the engine asked of it.
 */
import type { ProviderInfo } from "@omegacode/contracts";
import type {
  ProbeOptions,
  ProviderAdapter,
  ProviderEvent,
  ProviderResponse,
  ProviderSession,
  SessionConfig,
  SessionOptions,
  TurnInput,
  TurnOutcome,
} from "../port.ts";
import type { ProviderSource } from "../registry.ts";

export interface FakeSession {
  /** What the engine opened the session with. */
  readonly options: SessionOptions;
  /** Every turn the engine started, in order. */
  readonly turns: TurnInput[];
  readonly responses: { requestKey: string; response: ProviderResponse }[];
  readonly configs: SessionConfig[];
  interrupts: number;
  closed: boolean;
  /** Makes the next `startTurn` reject. */
  failNextStart: Error | null;
  /** Makes the next `respond` reject. */
  failNextRespond: Error | null;
  /** Plays the agent: delivers an event to the engine. */
  emit(event: ProviderEvent): void;
  /** Ends the running turn. */
  finish(outcome?: TurnOutcome): void;
}

export interface FakeProvider {
  /** Pass this to the engine's `providers`. */
  readonly source: ProviderSource;
  readonly adapter: ProviderAdapter;
  readonly sessions: FakeSession[];
  readonly probes: ProbeOptions[];
  /** What `probe` answers. Replace to simulate a missing binary. */
  info: ProviderInfo;
  /** Makes `probe` reject, which a real adapter must not do. */
  probeError: Error | null;
  /** When set, `startTurn` waits for it: the agent is slow to take the message. */
  startGate: Promise<void> | null;
  /** When set, `close` waits for it: the agent process is slow to go. */
  closeGate: Promise<void> | null;
  /** `acknowledge` ends the turn as interrupted, as adapters do; `ignore` simulates a hang. */
  onInterrupt: "acknowledge" | "ignore";
  /** The most recently opened session. Throws when none was opened. */
  session(): FakeSession;
}

export const READY_INFO: ProviderInfo = {
  id: "claude",
  label: "Claude Code",
  available: true,
  binaryPath: "/usr/local/bin/claude",
  version: "9.9.9",
  auth: "ready",
  models: [{ id: "fake-model", label: "Fake", supportsEffort: true, isDefault: true }],
  problem: null,
};

export function createFakeProvider(info: ProviderInfo = READY_INFO): FakeProvider {
  const adapter: ProviderAdapter = {
    id: info.id,
    async probe(options) {
      provider.probes.push(options);
      if (provider.probeError) throw provider.probeError;
      return provider.info;
    },
    openSession,
  };

  const provider: FakeProvider = {
    source: { id: info.id, label: info.label, create: () => adapter },
    adapter,
    sessions: [],
    probes: [],
    info,
    probeError: null,
    startGate: null,
    closeGate: null,
    onInterrupt: "acknowledge",
    session() {
      const latest = provider.sessions.at(-1);
      if (!latest) throw new Error("No session was opened");
      return latest;
    },
  };

  function openSession(options: SessionOptions): ProviderSession {
    const fake: FakeSession = {
      options,
      turns: [],
      responses: [],
      configs: [],
      interrupts: 0,
      closed: false,
      failNextStart: null,
      failNextRespond: null,
      emit: (event) => options.emit(event),
      finish: (outcome = { status: "completed" }) =>
        options.emit({ type: "turn.finished", outcome, usage: null }),
    };
    provider.sessions.push(fake);
    return {
      async startTurn(input) {
        await provider.startGate;
        const failure = fake.failNextStart;
        fake.failNextStart = null;
        if (failure) throw failure;
        fake.turns.push(input);
      },
      async interrupt() {
        fake.interrupts += 1;
        if (provider.onInterrupt === "acknowledge") fake.finish({ status: "interrupted" });
      },
      async respond(requestKey, response) {
        const failure = fake.failNextRespond;
        fake.failNextRespond = null;
        if (failure) throw failure;
        fake.responses.push({ requestKey, response });
      },
      async configure(config) {
        fake.configs.push(config);
      },
      async close() {
        fake.closed = true;
        await provider.closeGate;
      },
    };
  }

  return provider;
}
