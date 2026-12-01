# Omega Code

A private, local-first macOS app for working with coding agents — Claude Code today, Codex
next — on your own repositories.

**Status: alpha, macOS arm64 only.**

## Why

Desktop front-ends for coding agents have become a place where usage data quietly leaves
your machine. Omega Code takes the opposite stance and makes it a property of the code
rather than a setting:

- **No telemetry, no accounts, no update pings, no remote assets.** The app makes zero
  network requests of its own. The only traffic is your agent CLI talking to its own API.
- **No listening socket.** The UI talks to the engine over in-process IPC.
- **It never reads other tools' credentials** to work out who you are.
- **Enforced at runtime.** The main process refuses every outbound connection and every
  listening socket; the UI is locked to its own origin. `pnpm check:egress` scans the
  sources, the built bundles and the dependencies as an early warning.

See [docs/architecture.md](docs/architecture.md) for how this is enforced.

![A finished thread: the agent's work folds into one line above the answer, with the diff beside it](docs/screenshots/thread-dark.png)

![An approval: asked inline and above the composer, answered from the keyboard](docs/screenshots/approval-dark.png)

_Screenshots show the UI running against its built-in mock engine._

## Requirements

- macOS on Apple Silicon
- Node 24+ and pnpm 10
- [Claude Code](https://claude.com/claude-code) installed and signed in (`claude` on your PATH)

## Develop

```bash
pnpm install
pnpm dev          # run the app with hot reload
pnpm check        # lint, typecheck, tests, build, egress check
pnpm dist:mac     # unsigned .dmg in apps/desktop/release
```

The build is not signed with an Apple Developer certificate. To open a locally built app,
right-click it and choose Open the first time.

## Layout

| Path                 | What it is                                                             |
| -------------------- | ---------------------------------------------------------------------- |
| `packages/contracts` | Domain model, engine events and the typed RPC table (zod)              |
| `packages/core`      | The engine: storage, thread runtime, provider adapters, git, terminals |
| `apps/desktop`       | Electron shell and the React UI                                        |

## Credits

Omega Code is an independent project, not affiliated with T3 Tools, Anthropic or OpenAI.
Its architecture is inspired by [T3 Code](https://github.com/pingdotgg/t3code) (MIT) — see
[NOTICE](NOTICE).

## License

[MIT](LICENSE)
