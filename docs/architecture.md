# Architecture

Omega Code is a macOS desktop app that drives coding agents (Claude Code today, Codex next)
on your own repositories. It is local-first and sends nothing anywhere: the only network
traffic is the agent CLI talking to its own API, exactly as it does in a terminal.

## Shape

```
┌──────────────────────────── Electron ────────────────────────────┐
│  renderer (React)            preload            main process     │
│  apps/desktop/src/renderer   2 IPC channels     apps/desktop/    │
│        │                          │             src/main         │
│        │  window.omega.invoke ────┼──────────▶  RPC dispatcher   │
│        │  window.omega.onEvent ◀──┼───────────  event fan-out    │
│        ▼                                              │          │
│  UI cache (zustand)                                   ▼          │
│                                              ┌─ packages/core ─┐ │
│                                              │ Engine          │ │
│                                              │  ├ Store (SQLite)│ │
│                                              │  ├ ThreadRuntime │ │
│                                              │  ├ Providers ────┼─┼──▶ claude / codex CLI
│                                              │  ├ Git           │ │    (child processes)
│                                              │  └ Terminals     │ │
│                                              └─────────────────┘ │
└──────────────────────────────────────────────────────────────────┘
```

Three workspaces, with dependencies pointing one way only:

| Workspace | Role | May import |
| --- | --- | --- |
| `packages/contracts` | Domain model, engine events, typed RPC table. Pure zod. | `zod` |
| `packages/core` | The engine. Plain Node, **no Electron import**, fully testable with vitest. | contracts, Node built-ins, the agent SDKs |
| `apps/desktop` | Electron shell (main + preload) and the React renderer. | contracts everywhere; core from `src/main` only |

The renderer never imports `core` and never touches Node. It sees one object,
`window.omega` (`OmegaBridge` in contracts), which a mock can implement — that is how the UI
runs and is tested in a plain browser.

## Rules that keep it simple

1. **Contracts first.** A new capability starts as an entry in `rpc` or a new event/item
   variant in `packages/contracts`. Both sides are then forced by the compiler to handle it.
2. **The engine owns the truth.** State lives in SQLite; the renderer is a cache. It loads a
   snapshot (`app.bootstrap`, `threads.open`) and applies events. Thread events carry a
   per-thread `seq`; on a gap the renderer reloads the snapshot rather than patching.
3. **Providers are adapters behind one port.** Nothing outside `core/src/providers/<name>`
   knows a provider's wire format. Adapters translate to `TimelineItem` / `ToolDetail` /
   `PendingRequest` and back.
4. **Validate at boundaries, trust inside.** zod parses at the IPC boundary and when reading
   provider output or files. Inside a process, types are trusted — no defensive re-checks.
5. **Errors are values at boundaries.** RPC returns `RpcEnvelope`; expected failures have a
   code the UI can act on. Exceptions are for bugs.
6. **No ambient singletons.** The engine is built by `createEngine(deps)`; every collaborator
   (clock, id generator, paths, process spawner) is passed in, so tests substitute them.
7. **Streaming is coalesced in the engine.** Provider text deltas are buffered and flushed
   about once per frame, and persisted at item completion — the database and the IPC channel
   are never flooded.

## Privacy invariants

These are properties of the code, checked by `pnpm check:egress` and by review:

- No analytics, crash reporting, update check, account, remote config or CDN asset. The app
  makes **zero** network requests of its own.
- The renderer loads only bundled files. A Content-Security-Policy with
  `default-src 'self'` and `connect-src 'none'` is set, and the main process additionally
  cancels every renderer request that is not to the app's own origin.
- No listening socket: UI and engine talk over Electron IPC, not a localhost server.
- The app never reads other tools' credential or config files to identify the user. It only
  runs the agent binaries the user installed.
- Agent child processes get the documented opt-out environment variables for their own
  telemetry when `Settings.disableAgentTelemetry` is on (the default).
- Data stays in `~/Library/Application Support/Omega Code` (database, logs). Nothing is
  written elsewhere except by the agent, in the project it was pointed at.

## Engine internals

- `Store` — a thin layer over `node:sqlite` (built into Node and Electron, no native module)
  with forward-only migrations. Tables mirror the domain: `projects`, `threads`, `turns`,
  `items`, `settings`. "Always allow" answers are scoped to the agent session; the
  app does not store them.
- `ThreadRuntime` — one per active thread. Owns the provider session, the turn state machine
  (`idle → running ⇄ awaiting_input → idle`), the pending requests, the delta coalescer and
  the per-thread `seq`.
- `ProviderAdapter` — the port: detect the binary and list models; start/resume a session;
  send a message; interrupt; answer a request. A session emits provider-agnostic
  `ProviderEvent`s that `ThreadRuntime` turns into persisted items and `ThreadEvent`s.
- `GitService` — shells out to `git` for status and diffs. Read-only in the alpha.
- `TerminalService` — `node-pty` sessions multiplexed over the event channel.

## Relationship to T3 Code

Omega Code is an independent rewrite. T3 Code (MIT) is the reference for hard-won details —
how to drive the agent CLIs, which edge cases bite — and is credited in `NOTICE`. We borrow
a pattern only when we can say why it is needed; we do not carry over its history, its
abstractions for features we do not have, or anything that phones home.
