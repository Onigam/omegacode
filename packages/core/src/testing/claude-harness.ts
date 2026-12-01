/**
 * The whole engine over the real Claude adapter, with only the SDK and the agent process
 * scripted. For the behaviour that lives between the two layers: which turn a result ends,
 * what quitting does to a running agent.
 */
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { createFakeSdk } from "../providers/claude/fake-sdk.ts";
import { createClaudeAdapterWith } from "../providers/claude/index.ts";
import {
  createProcessGroups,
  createProcessTracker,
  type TrackedChild,
} from "../providers/claude/process.ts";
import { createTestEngine, type TestEngine } from "./harness.ts";

/** An agent process that ignores its stdin closing: only the test, or a signal, ends it. */
export class FakeAgentProcess extends EventEmitter {
  readonly stdin = new PassThrough();
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  readonly pid = 7001;
  killed = false;
  exitCode: number | null = null;

  kill(): boolean {
    return true;
  }

  exit(code = 0): void {
    this.exitCode = code;
    this.emit("exit", code, null);
  }
}

export interface ClaudeTestEngine {
  readonly t: TestEngine;
  readonly sdk: ReturnType<typeof createFakeSdk>;
  readonly child: FakeAgentProcess;
  /** Signals sent to the agent's process group, with the fake time they were sent at. */
  readonly signals: { at: number; pid: number; signal: string }[];
  /** Does what the real SDK does on start: spawns the CLI through the adapter's spawn. */
  spawn(): void;
}

export function createClaudeTestEngine(): ClaudeTestEngine {
  const sdk = createFakeSdk();
  const child = new FakeAgentProcess();
  const signals: ClaudeTestEngine["signals"] = [];
  const t: TestEngine = createTestEngine({
    providers: [
      {
        id: "claude",
        label: "Claude Code",
        create: (deps) => {
          const kill = (pid: number, signal: string) => {
            signals.push({ at: t.time.now(), pid, signal });
          };
          const groups = createProcessGroups(kill);
          return createClaudeAdapterWith(deps, {
            query: sdk.query,
            resolveBinary: async () => "/fake/bin/claude",
            readVersion: async () => "2.1.304",
            // Nothing real to wait for; the tests let promises settle themselves.
            settle: () => Promise.resolve(),
            createProcessTracker: () =>
              createProcessTracker({
                spawnGroupLeader: (): TrackedChild => child,
                kill,
                timers: deps.timers,
                groups,
              }),
          });
        },
      },
    ],
  });
  return {
    t,
    sdk,
    child,
    signals,
    spawn() {
      sdk.current.options.spawnClaudeCodeProcess?.({
        command: "/fake/bin/claude",
        args: [],
        env: {},
        signal: new AbortController().signal,
      });
    },
  };
}
