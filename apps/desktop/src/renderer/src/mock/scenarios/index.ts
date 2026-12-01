/**
 * Named worlds for `?scenario=…`. Most share one populated workspace and differ only in
 * which thread is on screen; the first three describe a machine that is not set up yet.
 */
import type { MockSeed, SeedProject } from "../engine";
import { apiChanges, apiFiles } from "./changes";
import {
  billingExplainTurns,
  darkModeTurns,
  failedTurns,
  flakyAuthTurns,
  nodeUpgradeTurns,
  planTurns,
  rateLimitTurns,
} from "./conversations";
import { claudeMissing, claudeReady, claudeSignedOut, codexUnavailable } from "./providers";

export const SCENARIO_NAMES = [
  "empty",
  "no-provider",
  "signed-out",
  "idle",
  "streaming",
  "approval",
  "question",
  "plan",
  "error",
  "queued",
] as const;

export type ScenarioName = (typeof SCENARIO_NAMES)[number];

export interface Scenario {
  seed: MockSeed;
  /** The thread to show first. */
  activeThread: string | null;
  /** A follow-up already waiting in the composer's queue slot. */
  queuedMessage: string | null;
  collapsedProjects: string[];
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const api: SeedProject = {
  id: "project-api",
  name: "api",
  path: "/Users/you/dev/api",
  git: { branch: "main", files: apiChanges },
  files: apiFiles,
  threads: [
    { id: "thread-flaky", title: "Fix flaky auth test", ageMs: 9 * MINUTE, turns: flakyAuthTurns },
    {
      id: "thread-limit",
      title: "Add rate limiting to /login",
      ageMs: 0,
      mode: "accept_edits",
      turns: rateLimitTurns,
    },
    {
      id: "thread-node",
      title: "Upgrade to Node 24",
      ageMs: 0,
      mode: "accept_edits",
      turns: nodeUpgradeTurns,
    },
    {
      id: "thread-plan",
      title: "Plan the invoice CSV export",
      ageMs: 0,
      mode: "plan",
      turns: planTurns,
    },
    {
      id: "thread-billing",
      title: "Explain the billing module",
      ageMs: 2 * HOUR,
      unread: true,
      turns: billingExplainTurns,
    },
    {
      id: "thread-secrets",
      title: "Rotate session secrets",
      ageMs: 6 * MINUTE,
      turns: failedTurns,
    },
    { id: "thread-logger", title: "Tidy up logger types", ageMs: 2 * DAY },
    { id: "thread-health", title: "Add a /health endpoint", ageMs: 5 * DAY },
    { id: "thread-ci", title: "Speed up the CI cache", ageMs: 9 * DAY },
  ],
};

const web: SeedProject = {
  id: "project-web",
  name: "web",
  path: "/Users/you/dev/web",
  git: { branch: "feature/settings-theme", files: [] },
  files: ["app/layout.tsx", "app/settings/page.tsx", "tailwind.config.ts", "package.json"],
  threads: [
    { id: "thread-dark", title: "Dark mode for settings page", ageMs: 0, turns: darkModeTurns },
    { id: "thread-forms", title: "Migrate forms to server actions", ageMs: 3 * HOUR },
  ],
};

const notes: SeedProject = {
  id: "project-notes",
  name: "field-notes",
  path: "/Users/you/Documents/field-notes",
  git: null,
  files: ["2026-11.md", "ideas.md"],
  threads: [{ id: "thread-notes", title: "Summarise November notes", ageMs: 4 * DAY }],
};

function workspace(activeThread: string, queuedMessage: string | null = null): Scenario {
  return {
    seed: { providers: [claudeReady, codexUnavailable], projects: [api, web, notes] },
    activeThread,
    queuedMessage,
    collapsedProjects: ["project-notes"],
  };
}

export function buildScenario(name: ScenarioName): Scenario {
  switch (name) {
    case "empty":
      return {
        seed: { providers: [claudeReady, codexUnavailable], projects: [] },
        activeThread: null,
        queuedMessage: null,
        collapsedProjects: [],
      };
    case "no-provider":
      return {
        seed: { providers: [claudeMissing, codexUnavailable], projects: [] },
        activeThread: null,
        queuedMessage: null,
        collapsedProjects: [],
      };
    case "signed-out":
      return {
        seed: {
          providers: [claudeSignedOut, codexUnavailable],
          projects: [
            {
              ...api,
              git: { branch: "main", files: [] },
              threads: [{ id: "thread-new", title: "New thread", ageMs: 0 }],
            },
          ],
        },
        activeThread: "thread-new",
        queuedMessage: null,
        collapsedProjects: [],
      };
    case "idle":
      return workspace("thread-flaky");
    case "streaming":
      return workspace("thread-limit");
    case "approval":
      return workspace("thread-node");
    case "question":
      return workspace("thread-dark");
    case "plan":
      return workspace("thread-plan");
    case "error":
      return workspace("thread-secrets");
    case "queued":
      return workspace(
        "thread-limit",
        "also update the tests for the limiter and mention it in the README",
      );
  }
}

export function isScenarioName(value: string | null): value is ScenarioName {
  return SCENARIO_NAMES.some((name) => name === value);
}
