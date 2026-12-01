import { act, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { edit, hunks, live, say, sh } from "@/mock/script";
import { useComposerStore } from "@/state/composer-store";
import { renderApp, seedWith, settle } from "@/test/app";
import { ARMING_DELAY_MS } from "./arming";

const TWO_APPROVALS = seedWith([
  {
    id: "t1",
    title: "Upgrade Node",
    ageMs: 0,
    turns: [
      {
        user: "Upgrade to Node 24",
        ageMs: 5000,
        script: [
          live,
          {
            type: "parallel",
            tools: [
              sh("pnpm test auth", {
                cwd: "/Users/you/dev/api",
                approval: { scope: "pnpm test", reason: "Check the auth tests" },
              }),
              sh("pnpm install", { approval: {} }),
            ],
          },
          say("Done."),
        ],
      },
    ],
  },
]);

const EDIT_APPROVAL = seedWith([
  {
    id: "t1",
    title: "Edit a file",
    ageMs: 0,
    turns: [
      {
        user: "Bump the version",
        ageMs: 5000,
        script: [
          live,
          edit(
            "/Users/you/dev/api/.nvmrc",
            hunks(".nvmrc", [{ oldStart: 1, newStart: 1, lines: ["-22", "+24"] }]),
            {
              approval: true,
            },
          ),
        ],
      },
    ],
  },
]);

const PLAN = seedWith([
  {
    id: "t1",
    title: "Plan it",
    ageMs: 0,
    mode: "plan",
    turns: [
      {
        user: "Plan the export",
        ageMs: 5000,
        script: [live, { type: "plan", plan: "## Export\n\n1. Do it" }],
      },
    ],
  },
]);

function bar(): HTMLElement {
  return screen.getByRole("region", { name: "Approval required" });
}

function composerInput(): HTMLTextAreaElement {
  return screen.getByRole("textbox", { name: "Message" });
}

/** Moves the clock past the arming delay without touching real timers. */
function arm(): void {
  vi.setSystemTime(Date.now() + ARMING_DELAY_MS + 1);
}

describe("approval bar", () => {
  beforeEach(() => {
    // Only the clock is faked: the arming delay is measured from Date.now().
    vi.useFakeTimers({ toFake: ["Date"] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows the request, its position in the queue and where it runs", async () => {
    await renderApp(TWO_APPROVALS, { activeThreadId: "t1" });
    const region = within(bar());
    expect(region.getByText("Run command")).toBeTruthy();
    expect(bar().textContent).toContain("1 of 2");
    expect(bar().textContent).toContain("in ~/dev/api");
    expect(bar().textContent).toContain("$ pnpm test auth");
    expect(region.getByText("Check the auth tests")).toBeTruthy();
    expect(region.getByRole("button", { name: /Always allow pnpm test/ })).toBeTruthy();
    // The same request, in full, in the timeline.
    expect(document.querySelectorAll("[data-request-card]")).toHaveLength(2);
  });

  it("ignores ⌘↵ for the first 400 ms, then allows once", async () => {
    const { user, callsTo } = await renderApp(TWO_APPROVALS, { activeThreadId: "t1" });
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    await settle();
    expect(callsTo("requests.respond")).toEqual([]);

    vi.setSystemTime(Date.now() + ARMING_DELAY_MS - 50);
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    await settle();
    expect(callsTo("requests.respond")).toEqual([]);

    vi.setSystemTime(Date.now() + 51);
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    await settle();
    expect(callsTo("requests.respond")).toHaveLength(1);
    expect(callsTo("requests.respond")[0]).toMatchObject({
      response: { kind: "approval", decision: "allow_once", feedback: null },
    });
  });

  it("re-arms for the next request in the queue", async () => {
    const { user, callsTo } = await renderApp(TWO_APPROVALS, { activeThreadId: "t1" });
    arm();
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    await settle();
    expect(bar().textContent).toContain("$ pnpm install");
    expect(bar().textContent).toContain("1 of 1");

    // A second press right behind the first must not answer the request that just appeared.
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    await settle();
    expect(callsTo("requests.respond")).toHaveLength(1);

    arm();
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    await settle();
    expect(callsTo("requests.respond")).toHaveLength(2);
  });

  it("works while typing, keeps focus in the composer and never sends the draft", async () => {
    const { user, callsTo } = await renderApp(TWO_APPROVALS, { activeThreadId: "t1" });
    await user.type(composerInput(), "while you are at it");
    arm();
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    await settle();

    expect(callsTo("requests.respond")).toHaveLength(1);
    expect(callsTo("turns.send")).toEqual([]);
    expect(composerInput().value).toBe("while you are at it");
    expect(document.activeElement).toBe(composerInput());
  });

  it("keeps focus in the composer when a bar button is clicked", async () => {
    const { user, callsTo } = await renderApp(TWO_APPROVALS, { activeThreadId: "t1" });
    await user.click(composerInput());
    arm();
    await user.click(within(bar()).getByRole("button", { name: /Allow once/ }));
    await settle();

    expect(callsTo("requests.respond")).toHaveLength(1);
    expect(document.activeElement).toBe(composerInput());
  });

  it("does not answer a click that lands before the bar is armed", async () => {
    const { user, callsTo } = await renderApp(TWO_APPROVALS, { activeThreadId: "t1" });
    await user.click(within(bar()).getByRole("button", { name: /Allow once/ }));
    await settle();
    expect(callsTo("requests.respond")).toEqual([]);
  });

  it("always allows with ⇧⌘↵ and denies with ⌘D", async () => {
    const { user, callsTo } = await renderApp(TWO_APPROVALS, { activeThreadId: "t1" });
    arm();
    await user.keyboard("{Meta>}{Shift>}{Enter}{/Shift}{/Meta}");
    await settle();
    arm();
    await user.keyboard("{Meta>}d{/Meta}");
    await settle();

    expect(
      callsTo("requests.respond").map((call) => (call as { response: unknown }).response),
    ).toEqual([
      { kind: "approval", decision: "allow_always", feedback: null },
      { kind: "approval", decision: "deny", feedback: null },
    ]);
  });

  it("has no always-allow for a request without a scope", async () => {
    const { user, callsTo } = await renderApp(EDIT_APPROVAL, { activeThreadId: "t1" });
    expect(within(bar()).queryByRole("button", { name: /Always allow/ })).toBeNull();
    expect(bar().textContent).toContain("Edit file");
    arm();
    await user.keyboard("{Meta>}{Shift>}{Enter}{/Shift}{/Meta}");
    await settle();
    expect(callsTo("requests.respond")).toEqual([]);
  });

  it("denies with feedback: ⇧⌘D swaps the buttons for a field, ↵ sends it", async () => {
    const { user, callsTo } = await renderApp(TWO_APPROVALS, { activeThreadId: "t1" });
    await user.type(composerInput(), "draft stays");
    arm();
    await user.keyboard("{Meta>}{Shift>}d{/Shift}{/Meta}");

    const field = within(bar()).getByRole("textbox", { name: "Tell the agent what to do instead" });
    expect(document.activeElement).toBe(field);
    expect(within(bar()).queryByRole("button", { name: /Allow once/ })).toBeNull();

    await user.type(field, "use npm instead");
    await user.keyboard("{Enter}");
    await settle();

    expect(callsTo("requests.respond")[0]).toMatchObject({
      response: { kind: "approval", decision: "deny", feedback: "use npm instead" },
    });
    // The composer kept its text and its meaning; nothing was sent as a message.
    expect(callsTo("turns.send")).toEqual([]);
    expect(composerInput().value).toBe("draft stays");
    expect(document.activeElement).toBe(composerInput());
  });

  it("goes back from the feedback field with Esc without answering", async () => {
    const { user, callsTo } = await renderApp(TWO_APPROVALS, { activeThreadId: "t1" });
    arm();
    await user.click(within(bar()).getByRole("button", { name: /Deny with feedback/ }));
    await user.keyboard("{Escape}");

    expect(within(bar()).getByRole("button", { name: /Allow once/ })).toBeTruthy();
    expect(callsTo("requests.respond")).toEqual([]);
    expect(document.activeElement).toBe(composerInput());
  });

  it("remembers the decision and shows it on the step once answered", async () => {
    const { user } = await renderApp(TWO_APPROVALS, { activeThreadId: "t1" });
    arm();
    await user.keyboard("{Meta>}d{/Meta}");
    await settle();
    expect(Object.values(useComposerStore.getState().decisions)).toEqual([
      { decision: "deny", feedback: null },
    ]);
    expect(document.querySelectorAll("[data-request-card]")).toHaveLength(1);
  });

  it("does not answer while a dialog covers the request", async () => {
    const { user, callsTo } = await renderApp(TWO_APPROVALS, { activeThreadId: "t1" });
    arm();
    await user.keyboard("{Meta>},{/Meta}");
    expect(await screen.findByRole("dialog")).toBeTruthy();
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    await settle();
    expect(callsTo("requests.respond")).toEqual([]);
  });

  it("treats a plan proposal as an approval with its own wording", async () => {
    const { user, callsTo } = await renderApp(PLAN, { activeThreadId: "t1" });
    expect(bar().textContent).toContain("Plan ready");
    expect(within(bar()).getByRole("button", { name: /Keep planning/ })).toBeTruthy();
    arm();
    await user.click(within(bar()).getByRole("button", { name: /Approve plan/ }));
    await settle();
    expect(callsTo("requests.respond")[0]).toMatchObject({
      response: { kind: "plan", approved: true, continueIn: "ask", feedback: null },
    });
  });

  it("announces a new request assertively", async () => {
    const { engine } = await renderApp(
      seedWith([{ id: "t1", title: "T", ageMs: 0, reply: [sh("rm -rf build", { approval: {} })] }]),
      {
        activeThreadId: "t1",
      },
    );
    await act(async () => {
      await engine.bridge.invoke("turns.send", { threadId: "t1", text: "clean" });
    });
    await settle();
    const live = document.querySelector('[aria-live="assertive"]');
    expect(live?.textContent).toBe("Approval needed: Run command rm -rf build");
  });
});
