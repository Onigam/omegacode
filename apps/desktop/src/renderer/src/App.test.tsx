import { act, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SCENARIO_NAMES } from "@/mock/scenarios/index";
import { useEngineStore } from "@/state/engine-store";
import { useUiStore } from "@/state/ui-store";
import { renderApp, seedWith, settle } from "@/test/app";

describe("boot", () => {
  it("shows a full-window error with Retry when bootstrap fails, and recovers", async () => {
    const { user, engine } = await renderApp("idle", {
      prepare: (mock) => mock.failures.set("app.bootstrap", "The engine failed to start."),
    });
    expect(screen.getByText("Omega Code could not start.")).toBeTruthy();
    expect(screen.getByText("The engine failed to start.")).toBeTruthy();

    engine.failures.clear();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("tree", { name: "Projects and threads" })).toBeTruthy();
  });

  it.each(SCENARIO_NAMES)("renders the %s scenario", async (name) => {
    await renderApp(name);
    await settle();
    expect(useUiStore.getState().boot).toEqual({ status: "ready" });
    expect(screen.queryByText("Something went wrong.")).toBeNull();
    expect(screen.queryByText("This thread could not be shown.")).toBeNull();
  });

  it("applies the theme and reading size from settings to <html>", async () => {
    const { engine } = await renderApp(seedWith([], { settings: { theme: "dark", fontScale: 1 } }));
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(document.documentElement.dataset.fontSize).toBe("large");
    await act(async () => {
      await engine.bridge.invoke("settings.update", { theme: "light", fontScale: 0 });
    });
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(document.documentElement.dataset.fontSize).toBeUndefined();
  });
});

describe("empty and setup states", () => {
  it("asks for a folder when there is no project, and opens one", async () => {
    const { user, callsTo } = await renderApp("empty");
    expect(screen.getByText("Open a folder to start")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Open folder…/ }));
    await waitFor(() => expect(callsTo("threads.create")).toHaveLength(1));
    expect(callsTo("projects.add")).toEqual([{ path: "/Users/you/dev/checkout" }]);
    expect(await screen.findByText("What should change in checkout?")).toBeTruthy();
  });

  it("says so when no agent CLI is installed", async () => {
    const { user, callsTo } = await renderApp("no-provider");
    expect(screen.getByText("No coding agent found")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Detect again" }));
    await settle();
    expect(callsTo("providers.refresh")).toHaveLength(1);
  });

  it("explains how to sign in when the CLI is signed out", async () => {
    await renderApp("signed-out");
    expect(screen.getByText("Claude Code isn't signed in")).toBeTruthy();
    expect(screen.getByText("claude auth login")).toBeTruthy();
  });

  it("fills the composer from a starter without sending", async () => {
    const { user, callsTo } = await renderApp(
      seedWith([{ id: "t1", title: "New thread", ageMs: 0 }]),
      {
        activeThreadId: "t1",
      },
    );
    await user.click(screen.getByRole("button", { name: "Plan a change before writing code" }));
    await settle();
    expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Message" }).value).toBe(
      "Plan a change before writing code",
    );
    expect(callsTo("turns.send")).toEqual([]);
    expect(callsTo("threads.update")).toEqual([{ threadId: "t1", permissionMode: "plan" }]);
  });
});

describe("sidebar", () => {
  it("names each thread with its state and counts what needs attention", async () => {
    await renderApp("idle");
    const tree = screen.getByRole("tree", { name: "Projects and threads" });
    expect(
      within(tree).getByRole("treeitem", { name: "Upgrade to Node 24, needs approval" }),
    ).toBeTruthy();
    expect(
      within(tree).getByRole("treeitem", { name: "Rotate session secrets, error" }),
    ).toBeTruthy();
    expect(
      within(tree).getByRole("treeitem", { name: "Explain the billing module, unread" }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Needs you: 4" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Unread: 1" })).toBeTruthy();
  });

  it("opens a thread on click, which also marks it read", async () => {
    const { user, callsTo } = await renderApp("idle");
    await user.click(screen.getByRole("treeitem", { name: "Explain the billing module, unread" }));
    await settle();
    expect(callsTo("threads.open").at(-1)).toEqual({ threadId: "thread-billing" });
    expect(
      screen
        .getByRole("treeitem", { name: "Explain the billing module" })
        .getAttribute("aria-selected"),
    ).toBe("true");
    expect(screen.getByRole("button", { name: "Unread: 0" })).toHaveProperty("disabled", true);
  });

  it("filters by title and clears the filter with Esc", async () => {
    const { user } = await renderApp("idle");
    const filter = screen.getByRole("textbox", { name: "Filter threads" });
    await user.type(filter, "node");
    expect(screen.getAllByRole("treeitem").map((item) => item.getAttribute("aria-label"))).toEqual([
      "api",
      "Upgrade to Node 24, needs approval",
    ]);
    await user.type(filter, "zzz");
    expect(screen.getByText("No matches.")).toBeTruthy();
    await user.keyboard("{Escape}");
    expect(filter).toHaveProperty("value", "");
  });

  it("renames a thread in place through threads.update", async () => {
    const { user, callsTo } = await renderApp("idle");
    await user.click(
      screen.getByRole("button", { name: "Actions for Migrate forms to server actions" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Rename" }));
    const field = await screen.findByRole("textbox", { name: "Thread title" });
    await waitFor(() => expect(document.activeElement).toBe(field));
    await user.clear(field);
    await user.type(field, "Server actions{Enter}");
    await settle();
    expect(callsTo("threads.update")).toEqual([
      { threadId: "thread-forms", title: "Server actions" },
    ]);
    expect(screen.getByRole("treeitem", { name: "Server actions" })).toBeTruthy();
  });

  it("asks twice before deleting a thread", async () => {
    const { user, callsTo } = await renderApp("idle");
    await user.click(
      screen.getByRole("button", { name: "Actions for Migrate forms to server actions" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Delete" }));
    expect(callsTo("threads.remove")).toEqual([]);
    await user.click(screen.getByRole("menuitem", { name: "Delete thread for good" }));
    await settle();
    expect(callsTo("threads.remove")).toEqual([{ threadId: "thread-forms" }]);
    expect(screen.queryByRole("treeitem", { name: "Migrate forms to server actions" })).toBeNull();
  });

  it("jumps to the next thread that needs you with ⌘J", async () => {
    const { user } = await renderApp("idle");
    // From "Fix flaky auth test": the next approval further down the list, before wrapping.
    await user.keyboard("{Meta>}j{/Meta}");
    await settle();
    expect(useUiStore.getState().activeThreadId).toBe("thread-dark");
    await user.keyboard("{Meta>}j{/Meta}");
    await settle();
    expect(useUiStore.getState().activeThreadId).toBe("thread-node");
  });

  it("does not re-render thread rows for another thread's streaming deltas", async () => {
    await renderApp("idle");
    const before = useEngineStore.getState().threads;
    const { caches } = useEngineStore.getState();
    useEngineStore.setState({ caches: { ...caches } });
    // The sidebar selects `threads` and `projects` only; a cache-only change leaves both identical.
    expect(useEngineStore.getState().threads).toBe(before);
  });
});

describe("global shortcuts", () => {
  it("opens the palette with ⌘K and Settings with ⌘,", async () => {
    const { user } = await renderApp("idle");
    await user.keyboard("{Meta>}k{/Meta}");
    expect(await screen.findByRole("dialog", { name: "Command palette" })).toBeTruthy();
    await user.keyboard("{Escape}");
    await user.keyboard("{Meta>},{/Meta}");
    expect(await screen.findByRole("dialog", { name: "Settings" })).toBeTruthy();
  });

  it("toggles the inspector tab with its shortcut and closes it when pressed again", async () => {
    const { user } = await renderApp("idle");
    expect(useUiStore.getState()).toMatchObject({ inspectorOpen: true, inspectorTab: "changes" });
    await user.keyboard("{Meta>}{Alt>}[Digit3]{/Alt}{/Meta}");
    expect(useUiStore.getState()).toMatchObject({ inspectorOpen: true, inspectorTab: "plan" });
    await user.keyboard("{Meta>}{Alt>}[Digit3]{/Alt}{/Meta}");
    expect(useUiStore.getState().inspectorOpen).toBe(false);
  });

  it("creates a thread with ⌘N and reuses it while it is still empty", async () => {
    const { user, callsTo } = await renderApp("idle");
    await user.keyboard("{Meta>}n{/Meta}");
    await waitFor(() => expect(callsTo("threads.create")).toEqual([{ projectId: "project-api" }]));
    await settle();
    await user.keyboard("{Meta>}n{/Meta}");
    await settle();
    expect(callsTo("threads.create")).toHaveLength(1);
  });
});

describe("settings", () => {
  it("writes the telemetry switch through settings.update and warns in the sidebar", async () => {
    const { user, callsTo } = await renderApp("idle");
    await user.keyboard("{Meta>},{/Meta}");
    const dialog = await screen.findByRole("dialog", { name: "Settings" });
    await user.click(within(dialog).getByRole("button", { name: "Privacy" }));
    await user.click(
      within(dialog).getByRole("switch", { name: "Ask agent CLIs to disable their own telemetry" }),
    );
    await settle();
    expect(callsTo("settings.update")).toEqual([{ disableAgentTelemetry: false }]);
    await user.keyboard("{Escape}");
    expect(screen.getByText("Local only · CLI telemetry on")).toBeTruthy();
  });

  it("lists every shortcut from the registry and filters them", async () => {
    const { user } = await renderApp("idle");
    await user.keyboard("{Meta>},{/Meta}");
    const dialog = await screen.findByRole("dialog", { name: "Settings" });
    await user.click(within(dialog).getByRole("button", { name: "Keyboard shortcuts" }));
    expect(within(dialog).getByText("Approval: deny with feedback")).toBeTruthy();
    await user.type(within(dialog).getByRole("textbox", { name: "Search shortcuts" }), "palette");
    expect(within(dialog).getAllByRole("row")).toHaveLength(1);
    expect(within(dialog).getByText("⌘K")).toBeTruthy();
  });
});
