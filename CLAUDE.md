# Omega Code — working agreement

Private, local-first macOS desktop app for coding agents. Read `docs/architecture.md` before
changing structure and `docs/design.md` before changing UI.

## Commands

- `pnpm dev` — run the desktop app with hot reload
- `pnpm --filter @omegacode/desktop dev:ui` — run the UI alone in a browser against the mock engine
- `pnpm check` — lint, typecheck, tests, build and the egress check; must pass before every commit
- `pnpm format` — apply Biome formatting and safe fixes
- `pnpm dist:mac` — build the unsigned arm64 `.dmg` into `apps/desktop/release`

Electron's binary is fetched on first use; if `pnpm dev` says it is missing, run
`node apps/desktop/node_modules/electron/install.js`.

## Non-negotiables

- **Nothing phones home.** No analytics, crash reporter, updater, remote font/script/image,
  and no network call of any kind from the app. The main-process network guard and the
  renderer policy refuse it at runtime; `pnpm check:egress` warns early. Never weaken either
  to make something work — see the privacy section of `docs/architecture.md`.
- **Dependency direction:** `contracts` ← `core` ← `desktop/main`; the renderer imports
  `contracts` only. `core` never imports `electron`.
- **Contracts first:** change `packages/contracts` before either side.
- Strict TypeScript: no `any`, no non-null `!`, no `as` casts except at a validated boundary
  (say why in a comment). Prefer discriminated unions and exhaustive `switch`.
- No new dependency without a reason that fits in one sentence. Prefer the platform.

## Style

- Small modules with one job; functions over classes unless there is state with a lifecycle.
- Pass collaborators in (clock, ids, paths, spawn) instead of importing singletons.
- Comments explain why, not what. No commented-out code, no TODOs without an owner.
- Tests sit next to the code as `*.test.ts`. Test behaviour through public interfaces; use
  fakes for processes and time, never real network.
- UI copy is short, plain English, sentence case.

## Borrowing from T3 Code

`.reference/t3code` (untracked) is a snapshot of T3 Code, MIT. Use it to learn how something
is done; re-implement it in this codebase's style. Do not copy their abstractions wholesale,
their workarounds without understanding the bug, or anything telemetry/account/cloud related.
