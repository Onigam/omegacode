/** Scripted turns for the sample threads. Sample content only; URLs stay on example.com. */
import type { SeedTurn } from "../engine";
import {
  agent,
  edit,
  hunks,
  live,
  mcp,
  read,
  type ScriptStep,
  say,
  search,
  sh,
  stop,
  think,
  todo,
  web,
} from "../script";
import { clockHelperDiff, sessionDiff, sessionTestDiff } from "./changes";

const MINUTE = 60_000;

const FLAKY_OUTPUT = `
 RUN  v5.1.2 /Users/you/dev/api

 ✓ test/auth/session.test.ts > session > creates a session (2ms)
 ✓ test/auth/session.test.ts > session > rejects a tampered token (4ms)
 × test/auth/session.test.ts > session > refreshes an expired session (3ms)
   → expected 1700000003601 to be 1700000003600 // Object.is equality

 Test Files  1 failed (1)
      Tests  4 failed | 116 passed (120)
   Duration  4.87s
`.trimStart();

const PASSING_OUTPUT = `
 RUN  v5.1.2 /Users/you/dev/api

 ✓ test/auth/session.test.ts (7 tests) 38ms

 Test Files  1 passed (1)
      Tests  140 passed (140)
   Duration  4.21s
`.trimStart();

const FLAKY_ANSWER = `The test was flaky because it read the real clock twice.

\`refresh()\` computed the new expiry from \`Date.now()\`, and the test then compared it against a second \`Date.now()\` call. When the two calls straddled a millisecond boundary — about one run in five on CI — the assertion was off by one.

## What changed

- **\`src/auth/session.ts\`** — \`isExpired\` and \`refresh\` take an optional \`Clock\` and read the time once.
- **\`test/auth/session.test.ts\`** — uses a fixed clock instead of the system time, plus one new case.
- **\`test/helpers/clock.ts\`** — a new \`fixedClock()\` helper for other time-dependent tests.

\`\`\`ts
export async function refresh(session: Session, clock: Clock = systemClock) {
  const now = clock.now();
  if (session.expiresAt - now > REFRESH_WINDOW_MS) return session;
  const claims = await verify(session.refreshToken);
  return { ...session, expiresAt: now + claims.ttlMs };
}
\`\`\`

## Verification

| Check | Before | After |
| --- | --- | --- |
| \`session.test.ts\` × 20 | 4 failures | 0 failures |
| \`pnpm lint\` | clean | clean |

Production callers are unchanged: the clock defaults to the system one. The approach follows the [Vitest guide on fake timers](https://example.com/docs/vitest/fake-timers).`;

/** The long, finished conversation: every kind of step, a failure, a sub-agent, a fetch. */
export const flakyAuthTurns: SeedTurn[] = [
  {
    user: "The auth session test is flaky on CI — `refreshes an expired session` fails about one run in five. Find out why and fix it.",
    ageMs: 26 * MINUTE,
    script: [
      think(
        "An intermittent failure with no code change points at time or ordering. The test name mentions expiry, so the clock is the first suspect. I should read the test and the code under test before running anything.",
        7000,
      ),
      {
        type: "parallel",
        tools: [
          read("/Users/you/dev/api/test/auth/session.test.ts"),
          read("/Users/you/dev/api/src/auth/session.ts"),
          read("/Users/you/dev/api/src/auth/tokens.ts", "lines 1-80"),
          read("/Users/you/dev/api/src/lib/clock.ts"),
        ],
      },
      search("Date.now", "/Users/you/dev/api/src", 7),
      say(
        "The test compares against `Date.now()` twice, a millisecond apart. I'll run it in a loop to confirm before changing anything.",
      ),
      sh("pnpm vitest run test/auth/session.test.ts --repeat 20", {
        output: FLAKY_OUTPUT,
        exit: 1,
        ms: 4800,
      }),
      agent("explore how other tests fake time", [
        search("useFakeTimers", "/Users/you/dev/api/test", 12),
        read("/Users/you/dev/api/test/helpers/time.ts"),
        read("/Users/you/dev/api/test/billing/invoice.test.ts", "lines 1-60"),
      ]),
      web("https://example.com/docs/vitest/fake-timers"),
      todo(
        ["done", "Reproduce the failure"],
        ["doing", "Inject a clock into session.ts"],
        "Use a fixed clock in the test",
        "Run the test 20 times and lint",
      ),
      edit("/Users/you/dev/api/src/auth/session.ts", sessionDiff),
      edit("/Users/you/dev/api/test/auth/session.test.ts", sessionTestDiff),
      edit("/Users/you/dev/api/test/helpers/clock.ts", clockHelperDiff, { created: true }),
      sh("pnpm vitest run test/auth/session.test.ts --repeat 20", {
        output: PASSING_OUTPUT,
        ms: 4200,
      }),
      sh("pnpm lint", { output: "Checked 212 files in 340ms. No fixes applied.\n", ms: 1300 }),
      todo(
        ["done", "Reproduce the failure"],
        ["done", "Inject a clock into session.ts"],
        ["done", "Use a fixed clock in the test"],
        ["done", "Run the test 20 times and lint"],
      ),
      say(FLAKY_ANSWER),
    ],
  },
  {
    user: "Nice. Does anything else in src/auth read the clock directly?",
    ageMs: 18 * MINUTE,
    script: [
      search("Date\\.now\\(", "/Users/you/dev/api/src/auth", 2),
      read("/Users/you/dev/api/src/auth/tokens.ts", "lines 40-72"),
      say(
        "One more place: `issueToken()` in `src/auth/tokens.ts` stamps `iat` with `Date.now()`. Its tests only assert that `iat` is recent, so they are not flaky, but it is the same pattern. Say the word and I'll thread the clock through there too.",
      ),
    ],
  },
  {
    user: "Also add a retry to the CI job, just in case.",
    ageMs: 12 * MINUTE,
    script: [
      think(
        "Retries hide flakiness rather than fix it, but the user asked. Look at the workflow first.",
        2000,
      ),
      read("/Users/you/dev/api/.github/workflows/ci.yml"),
      stop,
    ],
  },
  {
    user: "Never mind the retry. Run the full suite once more.",
    ageMs: 9 * MINUTE,
    script: [
      sh("pnpm test", {
        output: " Test Files  31 passed (31)\n      Tests  214 passed (214)\n   Duration  38.40s\n",
        ms: 38_400,
      }),
      say("All 214 tests pass, including the session tests on every one of 20 repeats."),
    ],
  },
];

const limiterDiff = hunks(
  "src/lib/rate-limit.ts",
  [
    {
      oldStart: 0,
      newStart: 1,
      lines: [
        "+export interface RateLimiter {",
        "+  take(key: string): boolean;",
        "+}",
        "+",
        "+/** A fixed-window limiter: `limit` requests per `windowMs` for each key. */",
        "+export function createRateLimiter(limit: number, windowMs: number): RateLimiter {",
        "+  const windows = new Map<string, { start: number; count: number }>();",
        "+  return {",
        "+    take(key) {",
        "+      const now = Date.now();",
        "+      const current = windows.get(key);",
        "+      if (!current || now - current.start >= windowMs) {",
        "+        windows.set(key, { start: now, count: 1 });",
        "+        return true;",
        "+      }",
        "+      current.count += 1;",
        "+      return current.count <= limit;",
        "+    },",
        "+  };",
        "+}",
      ],
    },
  ],
  "added",
);

/** A turn that is in progress when the page loads and keeps streaming for a while. */
export const rateLimitTurns: SeedTurn[] = [
  {
    user: "Add rate limiting to POST /login: five attempts per minute per IP, then 429 with a Retry-After header.",
    ageMs: 48_000,
    script: [
      think("Find the login route and check whether a limiter already exists before adding one."),
      read("/Users/you/dev/api/src/routes/login.ts"),
      search("rateLimit", "/Users/you/dev/api/src", 0),
      read("/Users/you/dev/api/src/server.ts", "lines 1-90"),
      edit("/Users/you/dev/api/src/lib/rate-limit.ts", limiterDiff, { created: true }),
      live,
      think(
        "The limiter is in place. The route needs the client IP, which sits behind the proxy header, so check how the server trusts proxies before wiring it in.",
      ),
      read("/Users/you/dev/api/src/auth/middleware.ts"),
      sh("pnpm vitest run test/routes/login.test.ts", {
        output:
          " ✓ test/routes/login.test.ts (5 tests) 61ms\n\n Test Files  1 passed (1)\n      Tests  5 passed (5)\n",
        ms: 2600,
      }),
      say(
        "The limiter is written and the existing login tests still pass. Next I'm wiring it into the route.\n\nThe route will key the limiter on the client IP taken from the trusted proxy header, and answer `429 Too Many Requests` with a `Retry-After` header once five attempts have been made inside the window. I'm adding a test that makes six requests and checks the sixth is rejected, then a second one that advances the clock by a minute and checks the window resets. After that I'll run the whole route suite again and summarise what changed.",
      ),
      read("/Users/you/dev/api/test/routes/login.test.ts"),
      say(
        "Rate limiting is in place on `POST /login`: five attempts per minute per IP, then `429` with `Retry-After`. Two new tests cover the limit and the window reset.",
      ),
    ],
  },
];

/** Blocks on two command approvals at once. */
export const nodeUpgradeTurns: SeedTurn[] = [
  {
    user: "Upgrade the project to Node 24 and make sure the auth tests still pass.",
    ageMs: 95_000,
    script: [
      think("Node is pinned in .nvmrc, the engines field and the CI workflow. Read all three."),
      read("/Users/you/dev/api/.nvmrc"),
      read("/Users/you/dev/api/package.json"),
      edit(
        "/Users/you/dev/api/.nvmrc",
        hunks(".nvmrc", [{ oldStart: 1, newStart: 1, lines: ["-22", "+24"] }]),
      ),
      say(
        "The version files are updated. I'll run the auth tests on the new runtime, then reinstall.",
      ),
      live,
      {
        type: "parallel",
        tools: [
          sh("pnpm test auth", {
            cwd: "/Users/you/dev/api",
            output: " Test Files  2 passed (2)\n      Tests  19 passed (19)\n",
            ms: 2400,
            approval: { reason: "Check the auth tests on Node 24", scope: "pnpm test" },
          }),
          sh("pnpm install --frozen-lockfile", {
            cwd: "/Users/you/dev/api",
            output: "Lockfile is up to date, resolution step is skipped\nDone in 3.1s\n",
            ms: 3100,
            approval: { scope: "pnpm install" },
          }),
        ],
      },
      say("Node 24 is pinned in `.nvmrc` and the auth tests pass on it."),
    ],
  },
];

export const darkModeTurns: SeedTurn[] = [
  {
    user: "Add dark mode to the settings page.",
    ageMs: 70_000,
    script: [
      think("Check how styling is done here before proposing anything."),
      read("/Users/you/dev/web/app/settings/page.tsx"),
      read("/Users/you/dev/web/tailwind.config.ts"),
      live,
      {
        type: "question",
        questions: [
          {
            header: "Storage",
            question: "Where should the theme preference live?",
            multiSelect: false,
            options: [
              {
                label: "Follow the system",
                description: "No toggle; use prefers-color-scheme only.",
              },
              {
                label: "Cookie",
                description: "Server-rendered without a flash, works signed out.",
              },
              { label: "User profile", description: "Synced across devices, needs a migration." },
            ],
          },
          {
            header: "Scope",
            question: "Which pages should change in this pass?",
            multiSelect: true,
            options: [
              { label: "Settings", description: null },
              { label: "Dashboard", description: null },
              { label: "Marketing pages", description: null },
            ],
          },
        ],
      },
      say("Thanks — I'll start with those choices."),
    ],
  },
];

const EXPORT_PLAN = `## Billing CSV export

1. **Add \`exportInvoices(range)\`** in \`src/billing/export.ts\`, streaming rows so a year of invoices never sits in memory.
2. **Expose \`GET /billing/export.csv\`** behind the existing admin guard, with \`from\` and \`to\` query parameters.
3. **Format money once** — reuse \`formatMinorUnits\` from \`src/billing/invoice.ts\`.
4. **Test** the row format, an empty range and a range that crosses a year boundary.

Nothing outside \`src/billing\` and \`src/routes/billing.ts\` changes. No new dependency.`;

export const planTurns: SeedTurn[] = [
  {
    user: "Plan a CSV export for invoices. Don't write code yet.",
    ageMs: 120_000,
    script: [
      think(
        "Read the billing module to see what an invoice row contains and how routes are guarded.",
      ),
      read("/Users/you/dev/api/src/billing/invoice.ts"),
      read("/Users/you/dev/api/src/routes/billing.ts"),
      search("requireAdmin", "/Users/you/dev/api/src", 4),
      live,
      { type: "plan", plan: EXPORT_PLAN },
      todo(["doing", "Add exportInvoices(range)"], "Expose GET /billing/export.csv", "Add tests"),
      say("Starting with the export function."),
    ],
  },
];

const ROTATE_OUTPUT = Array.from({ length: 24 }, (_, index) =>
  index === 23
    ? "Error: KMS_KEY_ID is not set"
    : `rotating secret ${String(index + 1).padStart(2, "0")}/24 … dry run, no changes written`,
).join("\n");

/** Two failed turns: one because the CLI is signed out, one cut off by a rate limit. */
export const failedTurns: SeedTurn[] = [
  {
    user: "Rotate the session signing secrets.",
    ageMs: 40 * MINUTE,
    script: [{ type: "fail", error: "Claude Code is not signed in.", code: "auth_required" }],
  },
  {
    user: "Signed in now. Rotate the session signing secrets, dry run first.",
    ageMs: 6 * MINUTE,
    script: [
      think("Find the rotation script and run it in dry-run mode before touching anything."),
      read("/Users/you/dev/api/package.json"),
      mcp("secrets", "list_keys", { environment: "staging" }),
      sh("pnpm rotate-secrets --dry-run", { output: `${ROTATE_OUTPUT}\n`, exit: 1, ms: 6200 }),
      {
        type: "fail",
        error: "Rate limited by the provider. Try again in 42 seconds.",
        code: "rate_limited",
      },
    ],
  },
];

export const billingExplainTurns: SeedTurn[] = [
  {
    user: "Explain how the billing module is organised.",
    ageMs: 130 * MINUTE,
    script: [
      {
        type: "parallel",
        tools: [
          read("/Users/you/dev/api/src/billing/invoice.ts"),
          read("/Users/you/dev/api/src/billing/plans.ts"),
          read("/Users/you/dev/api/src/routes/billing.ts"),
        ],
      },
      say(
        "Billing has three parts: `plans.ts` holds the price table, `invoice.ts` turns usage into invoice lines, and `routes/billing.ts` exposes both behind the admin guard.",
      ),
    ],
  },
];

/** What the mock agent does with any message typed into the UI. */
export const defaultReply: ScriptStep[] = [
  think("This is the mock engine, so the reply is scripted: look around, run one command, answer."),
  read("README.md"),
  sh("git status --short", {
    output: " M src/auth/session.ts\n M test/auth/session.test.ts\n?? test/helpers/clock.ts\n",
    ms: 700,
    approval: { scope: "git status" },
  }),
  say(
    "This reply comes from the **mock engine** used for UI development. Run the desktop app to talk to a real agent.",
  ),
];
