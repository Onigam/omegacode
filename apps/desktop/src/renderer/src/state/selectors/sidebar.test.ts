import { describe, expect, it } from "vitest";
import { project, thread } from "@/test/fixtures";
import {
  allThreadIdsInOrder,
  buildSidebar,
  nextAttentionThread,
  type SidebarInput,
  sidebarCounts,
  threadGlyph,
} from "./sidebar";

const HOUR = 3_600_000;
const NOW = 100 * HOUR;

function index<T extends { id: string }>(values: T[]): Record<string, T> {
  return Object.fromEntries(values.map((value) => [value.id, value]));
}

const threads = index([
  thread("idle", { updatedAt: NOW - 2 * HOUR }),
  thread("running", { status: "running", updatedAt: NOW - 1 }),
  thread("approval", { status: "awaiting_input", updatedAt: NOW - 2 }),
  thread("unread", { unread: true, updatedAt: NOW - 3 * HOUR }),
  thread("error", { status: "error", updatedAt: NOW - 4 * HOUR }),
  thread("archived", { archived: true, unread: true }),
  thread("web-running", { projectId: "p2", status: "running", updatedAt: NOW - 5 }),
  thread("web-idle", { projectId: "p2", title: "Dark mode", updatedAt: NOW - 30 * HOUR }),
]);
const projects = index([project("p1", "api", 1), project("p2", "web", 2)]);

function input(overrides: Partial<SidebarInput> = {}): SidebarInput {
  return {
    projects,
    threads,
    activeThreadId: null,
    filter: "",
    chip: null,
    collapsedProjects: {},
    expandedProjects: {},
    now: NOW,
    ...overrides,
  };
}

describe("thread state", () => {
  it("maps each status to its glyph", () => {
    expect(threadGlyph(thread("a"), false)).toBe("none");
    expect(threadGlyph(thread("a", { status: "running" }), false)).toBe("running");
    expect(threadGlyph(thread("a", { status: "awaiting_input" }), false)).toBe("approval");
    expect(threadGlyph(thread("a", { status: "error", unread: true }), false)).toBe("error");
    expect(threadGlyph(thread("a", { unread: true }), false)).toBe("unread");
  });

  it("never shows the thread on screen as unread", () => {
    expect(threadGlyph(thread("a", { unread: true }), true)).toBe("none");
  });
});

describe("sidebar counts", () => {
  it("counts needs-you (approval and error), running and unread, ignoring archived threads", () => {
    expect(sidebarCounts(threads, null)).toEqual({ needsYou: 2, running: 2, unread: 1 });
  });

  it("does not count the open thread as unread", () => {
    expect(sidebarCounts(threads, "unread").unread).toBe(0);
  });
});

describe("buildSidebar", () => {
  it("groups by project and sorts threads by last activity", () => {
    const model = buildSidebar(input());
    expect(model.groups.map((group) => group.project.name)).toEqual(["api", "web"]);
    expect(model.groups[0]?.rows.map((row) => row.thread.id)).toEqual([
      "running",
      "approval",
      "idle",
      "unread",
      "error",
    ]);
    expect(model.visibleThreadIds).toHaveLength(7);
  });

  it("words each row's time and accessible name by state", () => {
    const rows = buildSidebar(input()).groups[0]?.rows ?? [];
    const byId = Object.fromEntries(rows.map((row) => [row.thread.id, row]));
    expect(byId.running).toMatchObject({ timeLabel: "", accessibleName: "running, running" });
    expect(byId.approval).toMatchObject({
      timeLabel: "Needs you",
      timeTone: "warning",
      accessibleName: "approval, needs approval",
    });
    expect(byId.error).toMatchObject({ timeLabel: "Error", timeTone: "danger" });
    expect(byId.idle).toMatchObject({ timeLabel: "2h", timeTone: "muted", accessibleName: "idle" });
    expect(byId.unread).toMatchObject({ timeLabel: "3h", accessibleName: "unread, unread" });
  });

  it("shows six threads per project, then how many more", () => {
    const many = index(
      Array.from({ length: 9 }, (_, i) => thread(`t${i}`, { updatedAt: NOW - i })),
    );
    const model = buildSidebar(input({ threads: many }));
    expect(model.groups[0]?.rows).toHaveLength(6);
    expect(model.groups[0]?.hiddenCount).toBe(3);
    const expanded = buildSidebar(input({ threads: many, expandedProjects: { p1: true } }));
    expect(expanded.groups[0]?.rows).toHaveLength(9);
    expect(expanded.groups[0]?.hiddenCount).toBe(0);
  });

  it("gives a collapsed project its most urgent child glyph and hides its rows from navigation", () => {
    const model = buildSidebar(input({ collapsedProjects: { p1: true, p2: true } }));
    expect(model.groups.map((group) => [group.collapsed, group.urgentGlyph])).toEqual([
      [true, "approval"],
      [true, "running"],
    ]);
    expect(model.visibleThreadIds).toEqual([]);
  });

  it("filters by thread title and by project name, ignoring collapse", () => {
    const byTitle = buildSidebar(input({ filter: "dark", collapsedProjects: { p2: true } }));
    expect(byTitle.groups.map((group) => group.project.name)).toEqual(["web"]);
    expect(byTitle.groups[0]?.rows.map((row) => row.thread.id)).toEqual(["web-idle"]);
    const byProject = buildSidebar(input({ filter: "WEB" }));
    expect(byProject.groups[0]?.rows).toHaveLength(2);
  });

  it("filters by attention chip", () => {
    const ids = (chip: SidebarInput["chip"]) =>
      buildSidebar(input({ chip })).groups.flatMap((group) =>
        group.rows.map((row) => row.thread.id),
      );
    expect(ids("needs_you")).toEqual(["approval", "error"]);
    expect(ids("running")).toEqual(["running", "web-running"]);
    expect(ids("unread")).toEqual(["unread"]);
  });

  it("keeps a project with no threads listed when nothing is filtered", () => {
    const model = buildSidebar(input({ threads: {} }));
    expect(model.groups.map((group) => group.rows.length)).toEqual([0, 0]);
  });
});

describe("⌘J", () => {
  const order = allThreadIdsInOrder(projects, threads);

  it("lists every unarchived thread in sidebar order", () => {
    expect(order).toEqual([
      "running",
      "approval",
      "idle",
      "unread",
      "error",
      "web-running",
      "web-idle",
    ]);
  });

  it("goes to approvals first, then errors, then unread", () => {
    expect(nextAttentionThread(threads, order, "idle")).toBe("approval");
    expect(nextAttentionThread(threads, order, "approval")).toBe("error");
    const calm = { ...threads, approval: thread("approval"), error: thread("error") };
    expect(nextAttentionThread(calm, order, "idle")).toBe("unread");
  });

  it("returns null when nothing needs the user", () => {
    expect(
      nextAttentionThread(
        index([thread("a"), thread("b", { status: "running" })]),
        ["a", "b"],
        "a",
      ),
    ).toBeNull();
  });
});
