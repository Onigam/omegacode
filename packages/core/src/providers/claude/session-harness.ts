/** Test support: a session wired to the scripted SDK from `test-fixtures.ts`. */
import type { UUID } from "node:crypto";
import { systemTimers } from "../../deps.ts";
import { silentLogger } from "../../logger.ts";
import type { ProviderEvent, SessionOptions } from "../port.ts";
import { createFakeSdk } from "./fake-sdk.ts";
import { type ClaudeAdapterInternals, createClaudeAdapterWith } from "./index.ts";
import { createProcessGroups, createProcessTracker } from "./process.ts";
import { flush, init, resultSuccess, SESSION_ID } from "./test-fixtures.ts";

export const FAKE_BINARY = "/fake/bin/claude";

/** The nth uuid a test session generates: session ids and message uuids, in the order asked for. */
export const generatedUuid = (n: number): UUID =>
  `00000000-0000-4000-9000-${String(n).padStart(12, "0")}`;

export function openTestSession(
  options: Partial<SessionOptions> = {},
  internals: Partial<ClaudeAdapterInternals> = {},
) {
  const sdk = createFakeSdk();
  const events: ProviderEvent[] = [];
  let uuids = 0;
  const adapter = createClaudeAdapterWith(
    // The system timers, so that `vi.useFakeTimers()` moves the adapter's time too.
    { log: silentLogger, timers: systemTimers },
    {
      query: sdk.query,
      resolveBinary: () => Promise.resolve(FAKE_BINARY),
      randomUUID: () => generatedUuid(++uuids),
      // No process is spawned by the scripted SDK; nothing may hook the real process either.
      createProcessTracker: () =>
        createProcessTracker({
          spawnGroupLeader: () => {
            throw new Error("The scripted SDK never spawns");
          },
          kill: () => {},
          timers: systemTimers,
          groups: createProcessGroups(() => {}),
        }),
      // No real CLI output to wait for in tests.
      settle: () => Promise.resolve(),
      ...internals,
    },
  );
  const session = adapter.openSession({
    cwd: "/work/project",
    binaryPath: null,
    env: { PATH: "/usr/bin", HOME: "/home/test" },
    model: null,
    effort: null,
    permissionMode: "ask",
    resumeCursor: null,
    emit: (event) => events.push(event),
    ...options,
  });

  return {
    sdk,
    events,
    session,
    /** Events emitted since the last call, so each step of a test reads only its own. */
    take(): ProviderEvent[] {
      return events.splice(0);
    },
    /** Starts a turn and lets the adapter hand the message to the query. */
    async start(text = "hello"): Promise<void> {
      await session.startTurn({ text, attachments: [] });
      await flush();
    },
    /** Runs a whole uneventful turn: init, then a successful result. */
    async completeTurn(text = "hello"): Promise<void> {
      await session.startTurn({ text, attachments: [] });
      sdk.current.send(init(SESSION_ID), resultSuccess());
      await flush();
    },
  };
}
