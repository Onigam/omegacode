/** Sample working-tree changes for the `api` project. Sample content only. */
import type { ChangedFile } from "@omegacode/contracts";
import { gitDiff, hunks } from "../script";

function count(diff: string): { additions: number; deletions: number } {
  let additions = 0;
  let deletions = 0;
  for (const line of diff.split("\n")) {
    if (line.startsWith("+") && !line.startsWith("+++")) additions += 1;
    else if (line.startsWith("-") && !line.startsWith("---")) deletions += 1;
  }
  return { additions, deletions };
}

function changed(
  path: string,
  bare: string,
  status: "modified" | "added" | "deleted",
): { file: ChangedFile; diff: string } {
  return {
    file: { path, previousPath: null, status, ...count(bare), binary: false },
    diff: gitDiff(path, bare, status),
  };
}

export const sessionDiff = hunks("src/auth/session.ts", [
  {
    oldStart: 1,
    newStart: 1,
    lines: [
      ' import { verify } from "./tokens";',
      '+import { type Clock, systemClock } from "../lib/clock";',
      ' import type { Session } from "./types";',
      " ",
      " const REFRESH_WINDOW_MS = 60_000;",
    ],
  },
  {
    oldStart: 18,
    newStart: 19,
    section: "export function createSession(user: User): Session {",
    lines: [
      " }",
      " ",
      "-export function isExpired(session: Session): boolean {",
      "-  return session.expiresAt <= Date.now();",
      "+export function isExpired(session: Session, clock: Clock = systemClock): boolean {",
      "+  return session.expiresAt <= clock.now();",
      " }",
      " ",
      "-export async function refresh(session: Session): Promise<Session> {",
      "-  if (session.expiresAt - Date.now() > REFRESH_WINDOW_MS) {",
      "+export async function refresh(",
      "+  session: Session,",
      "+  clock: Clock = systemClock,",
      "+): Promise<Session> {",
      "+  const now = clock.now();",
      "+  if (session.expiresAt - now > REFRESH_WINDOW_MS) {",
      "     return session;",
      "   }",
      "   const claims = await verify(session.refreshToken);",
      "-  return { ...session, expiresAt: Date.now() + claims.ttlMs };",
      "+  return { ...session, expiresAt: now + claims.ttlMs };",
      " }",
    ],
  },
]);

export const sessionTestDiff = hunks("test/auth/session.test.ts", [
  {
    oldStart: 1,
    newStart: 1,
    lines: [
      ' import { describe, expect, it } from "vitest";',
      ' import { createSession, isExpired, refresh } from "../../src/auth/session";',
      '+import { fixedClock } from "../helpers/clock";',
      " ",
      ' describe("session", () => {',
    ],
  },
  {
    oldStart: 31,
    newStart: 32,
    section: 'describe("session", () => {',
    lines: [
      '   it("refreshes an expired session", async () => {',
      "-    const session = createSession(user);",
      "-    session.expiresAt = Date.now() - 1;",
      "+    const clock = fixedClock(1_700_000_000_000);",
      "+    const session = { ...createSession(user), expiresAt: clock.now() - 1 };",
      " ",
      "-    const next = await refresh(session);",
      "+    const next = await refresh(session, clock);",
      " ",
      "-    expect(next.expiresAt).toBe(Date.now() + TTL_MS);",
      "-    expect(isExpired(next)).toBe(false);",
      "+    expect(next.expiresAt).toBe(clock.now() + TTL_MS);",
      "+    expect(isExpired(next, clock)).toBe(false);",
      "+  });",
      "+",
      '+  it("keeps a session that is not close to expiry", async () => {',
      "+    const clock = fixedClock(1_700_000_000_000);",
      "+    const session = { ...createSession(user), expiresAt: clock.now() + 2 * TTL_MS };",
      "+",
      "+    expect(await refresh(session, clock)).toBe(session);",
      "   });",
      " });",
    ],
  },
]);

export const clockHelperDiff = hunks(
  "test/helpers/clock.ts",
  [
    {
      oldStart: 0,
      newStart: 1,
      lines: [
        '+import type { Clock } from "../../src/lib/clock";',
        "+",
        "+/** A clock that always reports the same instant, with a way to move it. */",
        "+export function fixedClock(start: number): Clock & { advance(ms: number): void } {",
        "+  let current = start;",
        "+  return {",
        "+    now: () => current,",
        "+    advance(ms) {",
        "+      current += ms;",
        "+    },",
        "+  };",
        "+}",
      ],
    },
  ],
  "added",
);

const readmeDiff = hunks("README.md", [
  {
    oldStart: 12,
    newStart: 12,
    section: "## Development",
    lines: [
      " ```sh",
      " pnpm install",
      "-pnpm dev",
      "+pnpm dev          # API on :4000",
      "+pnpm test --watch",
      " ```",
    ],
  },
]);

const legacySeedDiff = hunks(
  "scripts/legacy-seed.sh",
  [
    {
      oldStart: 1,
      newStart: 0,
      lines: [
        "-#!/usr/bin/env bash",
        "-set -euo pipefail",
        "-",
        "-# Superseded by `pnpm db:seed`.",
        '-psql "$DATABASE_URL" -f scripts/seed.sql',
      ],
    },
  ],
  "deleted",
);

const renamedClock: { file: ChangedFile; diff: string } = {
  file: {
    path: "src/lib/clock.ts",
    previousPath: "src/lib/time.ts",
    status: "renamed",
    additions: 1,
    deletions: 1,
    binary: false,
  },
  diff: [
    "diff --git a/src/lib/time.ts b/src/lib/clock.ts",
    "similarity index 92%",
    "rename from src/lib/time.ts",
    "rename to src/lib/clock.ts",
    "index 51c7d0e..a8b2f43 100644",
    "--- a/src/lib/time.ts",
    "+++ b/src/lib/clock.ts",
    "@@ -1,5 +1,5 @@",
    " export interface Clock {",
    "   now(): number;",
    " }",
    " ",
    "-export const clock: Clock = { now: () => Date.now() };",
    "+export const systemClock: Clock = { now: () => Date.now() };",
    "\\ No newline at end of file",
  ].join("\n"),
};

const binaryDiagram: { file: ChangedFile; diff: string } = {
  file: {
    path: "docs/auth-flow.png",
    previousPath: null,
    status: "modified",
    additions: 0,
    deletions: 0,
    binary: true,
  },
  diff: [
    "diff --git a/docs/auth-flow.png b/docs/auth-flow.png",
    "index 8a1b2c3..4d5e6f7 100644",
    "Binary files a/docs/auth-flow.png and b/docs/auth-flow.png differ",
  ].join("\n"),
};

export const apiChanges = [
  changed("src/auth/session.ts", sessionDiff, "modified"),
  changed("test/auth/session.test.ts", sessionTestDiff, "modified"),
  changed("test/helpers/clock.ts", clockHelperDiff, "added"),
  changed("README.md", readmeDiff, "modified"),
  renamedClock,
  binaryDiagram,
  changed("scripts/legacy-seed.sh", legacySeedDiff, "deleted"),
];

export const apiFiles = [
  "README.md",
  "package.json",
  "pnpm-lock.yaml",
  "tsconfig.json",
  "vitest.config.ts",
  ".nvmrc",
  ".github/workflows/ci.yml",
  "docs/auth-flow.png",
  "src/index.ts",
  "src/server.ts",
  "src/auth/session.ts",
  "src/auth/tokens.ts",
  "src/auth/types.ts",
  "src/auth/middleware.ts",
  "src/auth/login.ts",
  "src/billing/invoice.ts",
  "src/billing/export.ts",
  "src/billing/plans.ts",
  "src/lib/clock.ts",
  "src/lib/logger.ts",
  "src/lib/rate-limit.ts",
  "src/routes/login.ts",
  "src/routes/billing.ts",
  "src/routes/health.ts",
  "test/auth/session.test.ts",
  "test/auth/tokens.test.ts",
  "test/billing/invoice.test.ts",
  "test/helpers/clock.ts",
  "test/helpers/time.ts",
  "test/routes/login.test.ts",
];
