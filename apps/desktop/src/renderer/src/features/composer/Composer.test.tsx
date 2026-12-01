import { act, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { live, type ScriptStep, say, sh } from "@/mock/script";
import { useComposerStore } from "@/state/composer-store";
import { renderApp, seedWith, settle } from "@/test/app";

const QUIET_REPLY: ScriptStep[] = [say("Done.")];

/** A thread whose turn is blocked on an approval, i.e. busy until the test answers it. */
const BUSY = seedWith([
  {
    id: "t1",
    title: "Busy thread",
    ageMs: 0,
    reply: QUIET_REPLY,
    turns: [
      {
        user: "Run the tests",
        ageMs: 5000,
        script: [
          live,
          sh("pnpm test", { ms: 0, approval: { scope: "pnpm test" } }),
          say("Finished."),
        ],
      },
    ],
  },
]);

const IDLE = seedWith([{ id: "t1", title: "Idle thread", ageMs: 0, reply: QUIET_REPLY }]);

function input(): HTMLTextAreaElement {
  return screen.getByRole("textbox", { name: "Message" });
}

describe("composer", () => {
  it("sends the message with ↵ through turns.send and clears the field", async () => {
    const { user, callsTo } = await renderApp(IDLE, { activeThreadId: "t1" });
    await user.type(input(), "Fix the flaky test");
    await user.keyboard("{Enter}");
    await settle();

    expect(callsTo("turns.send")).toEqual([
      { threadId: "t1", text: "Fix the flaky test", attachments: [] },
    ]);
    expect(input().value).toBe("");
    expect(await screen.findByText("Fix the flaky test")).toBeTruthy();
  });

  it("does not send with ⌘↵, and ⇧↵ adds a line instead of sending", async () => {
    const { user, callsTo } = await renderApp(IDLE, { activeThreadId: "t1" });
    await user.type(input(), "first");
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    await user.keyboard("{Shift>}{Enter}{/Shift}second");
    await settle();

    expect(callsTo("turns.send")).toEqual([]);
    expect(input().value).toBe("first\nsecond");
  });

  it("does not send an empty or whitespace-only message", async () => {
    const { user, callsTo } = await renderApp(IDLE, { activeThreadId: "t1" });
    expect(screen.getByRole("button", { name: "Send" })).toHaveProperty("disabled", true);
    await user.type(input(), "   ");
    await user.keyboard("{Enter}");
    await settle();
    expect(callsTo("turns.send")).toEqual([]);
  });

  it("sends with the send button too", async () => {
    const { user, callsTo } = await renderApp(IDLE, { activeThreadId: "t1" });
    await user.type(input(), "Hello");
    await user.click(screen.getByRole("button", { name: "Send" }));
    await settle();
    expect(callsTo("turns.send")).toHaveLength(1);
  });

  it("returns the text to the composer when the engine refuses the message", async () => {
    const { user, engine } = await renderApp(IDLE, { activeThreadId: "t1" });
    engine.failures.set("turns.send", "The agent could not be started.");
    await user.type(input(), "Try this");
    await user.keyboard("{Enter}");
    await settle();

    expect(input().value).toBe("Try this");
    expect(screen.getByRole("alert").textContent).toContain("The agent could not be started.");
  });

  it("shows Stop while a turn runs and calls turns.interrupt", async () => {
    const { user, callsTo } = await renderApp(BUSY, { activeThreadId: "t1" });
    expect(input().placeholder).toBe("Queue a follow-up…");
    await user.click(screen.getByRole("button", { name: "Stop" }));
    await settle();

    expect(callsTo("turns.interrupt")).toEqual([{ threadId: "t1" }]);
    expect(await screen.findByText("Stopped.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Send" })).toBeTruthy();
  });

  it("stops with ⌘. from anywhere", async () => {
    const { user, callsTo } = await renderApp(BUSY, { activeThreadId: "t1" });
    await user.keyboard("{Meta>}.{/Meta}");
    await settle();
    expect(callsTo("turns.interrupt")).toHaveLength(1);
  });

  it("queues a message typed during a turn and sends it when the turn completes", async () => {
    const { user, callsTo } = await renderApp(BUSY, { activeThreadId: "t1" });
    await user.type(input(), "also update the docs");
    expect(screen.getByRole("button", { name: /Queue/ })).toBeTruthy();
    await user.keyboard("{Enter}");
    await settle();

    expect(callsTo("turns.send")).toEqual([]);
    expect(input().value).toBe("");
    expect(screen.getByText("Queued")).toBeTruthy();
    expect(screen.getByText("Sends when this turn ends.")).toBeTruthy();

    // A second message is appended to the same slot.
    await user.type(input(), "and the changelog");
    await user.keyboard("{Enter}");
    expect(useComposerStore.getState().queued.t1?.text).toBe(
      "also update the docs\n\nand the changelog",
    );

    // Let the turn finish: answer its approval.
    const [request] =
      (await import("@/state/engine-store")).useEngineStore.getState().caches.t1?.pendingRequests ??
      [];
    await act(async () => {
      await window.omega?.invoke("requests.respond", {
        requestId: request?.id,
        response: { kind: "approval", decision: "allow_once", feedback: null },
      });
    });
    await waitFor(() =>
      expect(callsTo("turns.send")).toEqual([
        { threadId: "t1", text: "also update the docs\n\nand the changelog", attachments: [] },
      ]),
    );
    expect(screen.queryByText("Sends when this turn ends.")).toBeNull();
  });

  it("lets the queued message be edited or removed", async () => {
    const { user } = await renderApp(BUSY, { activeThreadId: "t1" });
    await user.type(input(), "queued text");
    await user.keyboard("{Enter}");
    await user.click(screen.getByRole("button", { name: "Edit" }));
    expect(input().value).toBe("queued text");
    expect(screen.queryByText("Queued")).toBeNull();

    await user.keyboard("{Enter}");
    await user.click(screen.getByRole("button", { name: "Remove queued message" }));
    expect(screen.queryByText("Queued")).toBeNull();
    expect(input().value).toBe("");
  });

  it("returns the queued message to the composer, unsent, when the turn is stopped", async () => {
    const { user, callsTo } = await renderApp(BUSY, { activeThreadId: "t1" });
    await user.type(input(), "follow-up");
    await user.keyboard("{Enter}");
    await user.click(screen.getByRole("button", { name: "Stop" }));
    await settle();

    expect(callsTo("turns.send")).toEqual([]);
    expect(input().value).toBe("follow-up");
  });

  it("changes the model through threads.update", async () => {
    const { user, callsTo } = await renderApp(IDLE, { activeThreadId: "t1" });
    await user.click(screen.getByRole("button", { name: "Model: Claude Code · Sonnet" }));
    await user.click(await screen.findByRole("option", { name: /Opus/ }));
    await settle();

    expect(callsTo("threads.update")).toEqual([{ threadId: "t1", model: "opus" }]);
    expect(screen.getByRole("button", { name: "Model: Claude Code · Opus" })).toBeTruthy();
  });

  it("lists Codex as unavailable in the model picker", async () => {
    const { user } = await renderApp(IDLE, { activeThreadId: "t1" });
    await user.click(screen.getByRole("button", { name: /^Model:/ }));
    expect(await screen.findByText("Codex support is not part of this alpha.")).toBeTruthy();
  });

  it("changes the permission mode from its menu and cycles it with ⇧Tab", async () => {
    const { user, callsTo } = await renderApp(IDLE, { activeThreadId: "t1" });
    await user.click(screen.getByRole("button", { name: "Permission mode: Ask" }));
    await user.click(await screen.findByRole("menuitem", { name: /Plan/ }));
    await settle();
    expect(callsTo("threads.update")).toEqual([{ threadId: "t1", permissionMode: "plan" }]);

    await user.click(input());
    await user.keyboard("{Shift>}{Tab}{/Shift}");
    await settle();
    expect(callsTo("threads.update").at(-1)).toEqual({
      threadId: "t1",
      permissionMode: "full_auto",
    });
    expect(document.activeElement).toBe(input());
  });

  it("offers project files after @ and inserts the chosen path", async () => {
    const { user, callsTo } = await renderApp(IDLE, { activeThreadId: "t1" });
    await user.type(input(), "look at @tok");
    const list = await screen.findByRole("listbox", { name: "Project files" });
    expect(callsTo("files.search").at(-1)).toMatchObject({ threadId: "t1", query: "tok" });
    expect(within(list).getAllByRole("option")).toHaveLength(1);

    await user.keyboard("{Enter}");
    expect(input().value).toBe("look at @src/auth/tokens.ts ");
    // Choosing a file is not sending.
    expect(callsTo("turns.send")).toEqual([]);
  });

  it("runs a slash command instead of sending it", async () => {
    const { user, callsTo } = await renderApp(IDLE, { activeThreadId: "t1" });
    await user.type(input(), "/pl");
    await screen.findByRole("listbox", { name: "Commands" });
    await user.keyboard("{Enter}");
    await settle();

    expect(callsTo("turns.send")).toEqual([]);
    expect(callsTo("threads.update")).toEqual([{ threadId: "t1", permissionMode: "plan" }]);
    expect(input().value).toBe("");
  });

  it("turns a pasted file path into an attachment and sends it as a reference", async () => {
    const { user, callsTo } = await renderApp(IDLE, { activeThreadId: "t1" });
    await user.click(input());
    await user.paste("/Users/you/Desktop/shot.png");
    expect(input().value).toBe("");
    expect(screen.getByRole("list", { name: "Attachments" }).textContent).toContain("shot.png");

    await user.type(input(), "what is wrong here?");
    await user.keyboard("{Enter}");
    await settle();
    expect(callsTo("turns.send")).toEqual([
      {
        threadId: "t1",
        text: "what is wrong here?",
        attachments: [
          {
            kind: "image",
            path: "/Users/you/Desktop/shot.png",
            name: "shot.png",
            mediaType: "image/png",
          },
        ],
      },
    ]);
  });
});
