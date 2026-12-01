import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Markdown } from "@/features/markdown/Markdown";
import { read, say, sh, think } from "@/mock/script";
import { useUiStore } from "@/state/ui-store";
import { renderApp, seedWith, settle } from "@/test/app";

function timeline(): HTMLElement {
  return screen.getByRole("log", { name: "Conversation" });
}

const FINISHED = seedWith([
  {
    id: "t1",
    title: "Finished",
    ageMs: 0,
    turns: [
      {
        user: "Fix it",
        ageMs: 60_000,
        script: [
          think("Hm."),
          read("/repo/a.ts"),
          sh("pnpm test", { output: "ok\n" }),
          say("All **done**."),
        ],
      },
    ],
  },
]);

const FAILED = seedWith([
  {
    id: "t1",
    title: "Failed",
    ageMs: 0,
    turns: [
      {
        user: "Rotate",
        ageMs: 60_000,
        script: [
          read("/repo/a.ts"),
          sh("pnpm rotate", { output: "line 1\nline 2\nError: boom\n", exit: 1 }),
          { type: "fail", error: "Rate limited by the provider.", code: "rate_limited" },
        ],
      },
    ],
  },
]);

describe("timeline", () => {
  it("shows a finished turn as user message, one collapsed work line, answer and footer", async () => {
    await renderApp(FINISHED, { activeThreadId: "t1" });
    const log = within(timeline());
    expect(log.getByText("Fix it")).toBeTruthy();
    const group = log.getByRole("button", { name: /3 steps · ran 1 command, read 1 file/ });
    expect(group.getAttribute("aria-expanded")).toBe("false");
    expect(log.queryByText("pnpm test")).toBeNull();
    expect(log.getByText("done").tagName).toBe("STRONG");
    expect(timeline().textContent).toMatch(/\d+s·[\d.]+k? tokens/);
  });

  it("expands on click and keeps that choice", async () => {
    const { user } = await renderApp(FINISHED, { activeThreadId: "t1" });
    await user.click(within(timeline()).getByRole("button", { name: /3 steps/ }));
    expect(within(timeline()).getByText("pnpm test")).toBeTruthy();
    expect(Object.values(useUiStore.getState().disclosures)).toEqual([true]);
  });

  it("opens a step to its detail", async () => {
    const { user } = await renderApp(FINISHED, { activeThreadId: "t1" });
    await user.click(within(timeline()).getByRole("button", { name: /3 steps/ }));
    const step = within(timeline()).getByRole("button", { name: /pnpm test/ });
    await user.click(step);
    expect(step.getAttribute("aria-expanded")).toBe("true");
    expect(within(timeline()).getByText("ok")).toBeTruthy();
  });

  it("opens the group and the failing step by itself when a turn ends in error", async () => {
    await renderApp(FAILED, { activeThreadId: "t1" });
    const log = within(timeline());
    expect(
      log.getByRole("button", { name: /2 steps .* 1 failed/ }).getAttribute("aria-expanded"),
    ).toBe("true");
    expect(log.getByRole("button", { name: /pnpm rotate/ }).getAttribute("aria-expanded")).toBe(
      "true",
    );
    expect(timeline().textContent).toContain("Error: boom");
    expect(log.getByText("The agent stopped with an error.")).toBeTruthy();
    expect(log.getByText("Rate limited by the provider.")).toBeTruthy();
    expect(log.getByRole("button", { name: "Retry" })).toBeTruthy();
  });

  it("retries a failed turn by sending its message again", async () => {
    const { user, callsTo } = await renderApp(FAILED, { activeThreadId: "t1" });
    await user.click(within(timeline()).getByRole("button", { name: "Retry" }));
    await settle();
    expect(callsTo("turns.send")).toEqual([{ threadId: "t1", text: "Rotate", attachments: [] }]);
  });

  it("moves between items with the arrow keys and expands with →", async () => {
    const { user } = await renderApp(FINISHED, { activeThreadId: "t1" });
    const group = within(timeline()).getByRole("button", { name: /3 steps/ });
    group.focus();
    await user.keyboard("{ArrowRight}");
    expect(group.getAttribute("aria-expanded")).toBe("true");
    await user.keyboard("{ArrowDown}");
    expect(document.activeElement?.textContent).toContain("Thought for");
    await user.keyboard("{ArrowUp}{ArrowLeft}");
    expect(group.getAttribute("aria-expanded")).toBe("false");
  });

  it("opens Changes from the files part of the footer", async () => {
    const { user } = await renderApp("idle");
    useUiStore.setState({ inspectorOpen: false });
    await user.click(
      within(timeline()).getAllByRole("button", { name: /files changed/ })[0] as HTMLElement,
    );
    expect(useUiStore.getState()).toMatchObject({ inspectorOpen: true, inspectorTab: "changes" });
  });
});

describe("agent markdown", () => {
  it("opens links outside the app and never loads remote images", () => {
    render(
      <Markdown
        text={
          "See [the guide](https://example.com/guide) and ![diagram](https://example.com/a.png).\n\n[local](javascript:alert(1))"
        }
      />,
    );
    const link = screen.getByRole("link", { name: "the guide" });
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noreferrer");
    expect(document.querySelector("img")).toBeNull();
    expect(screen.getByRole("link", { name: /diagram/ }).getAttribute("href")).toBe(
      "https://example.com/a.png",
    );
    expect(screen.queryByRole("link", { name: "local" })).toBeNull();
  });

  it("renders a code block with its language and a copy button before any highlighting", () => {
    render(<Markdown text={"```ts\nconst a = 1;\n```"} />);
    expect(screen.getByText("ts")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copy" })).toBeTruthy();
    expect(screen.getByText("const a = 1;")).toBeTruthy();
  });
});
