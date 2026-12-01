/** Test support: a session wired to the scripted SDK from `test-fixtures.ts`. */
import { silentLogger } from "../../logger.ts";
import type { ProviderEvent, SessionOptions } from "../port.ts";
import { createFakeSdk } from "./fake-sdk.ts";
import { type ClaudeAdapterInternals, createClaudeAdapterWith } from "./index.ts";
import { flush, init, resultSuccess, SESSION_ID } from "./test-fixtures.ts";

export const FAKE_BINARY = "/fake/bin/claude";

export function openTestSession(
  options: Partial<SessionOptions> = {},
  internals: Partial<ClaudeAdapterInternals> = {},
) {
  const sdk = createFakeSdk();
  const events: ProviderEvent[] = [];
  let uuids = 0;
  const adapter = createClaudeAdapterWith(
    { log: silentLogger },
    {
      query: sdk.query,
      resolveBinary: () => Promise.resolve(FAKE_BINARY),
      randomUUID: () => `generated-${++uuids}`,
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
