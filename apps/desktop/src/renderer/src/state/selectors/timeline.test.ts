import type { TimelineItem } from "@omegacode/contracts";
import { describe, expect, it } from "vitest";
import { approval, detail, notice, reasoning, text, tool, turn, user } from "@/test/fixtures";
import { buildTurn, createTimelineBuilder, latestTodos } from "./timeline";
import { groupDisplay, mergeRows, type Step, summarizeSteps, summaryText } from "./work-group";

function stepsOf(items: TimelineItem[]): Step[] {
  const model = buildTurn("turn1", turn("turn1", "running"), [...items, text("tail")], []);
  return model.segments[0]?.work?.steps ?? [];
}

describe("grouping rule 1: the last assistant text is the answer, the rest is one work group", () => {
  it("folds reasoning, tool calls and earlier text into the group", () => {
    const items = [
      user("u"),
      reasoning("r"),
      tool("read", detail.read("a.ts")),
      text("note", "turn1", "I'll run the tests."),
      tool("cmd", detail.command()),
      text("answer", "turn1", "Done."),
    ];
    const model = buildTurn("turn1", turn(), items, []);
    const [segment] = model.segments;
    expect(model.segments).toHaveLength(1);
    expect(segment?.user?.id).toBe("u");
    expect(segment?.answer?.id).toBe("answer");
    expect(segment?.work?.steps.map((step) => [step.kind, step.id])).toEqual([
      ["reasoning", "r"],
      ["tool", "read"],
      ["note", "note"],
      ["tool", "cmd"],
    ]);
  });

  it("keeps the last text as the answer of a finished turn even when tool calls trail it", () => {
    const items = [user("u"), text("answer"), tool("cmd", detail.command())];
    const [segment] = buildTurn("turn1", turn(), items, []).segments;
    expect(segment?.answer?.id).toBe("answer");
    expect(segment?.work?.steps.map((step) => step.id)).toEqual(["cmd"]);
  });

  it("has no work group when the agent only answered", () => {
    const [segment] = buildTurn("turn1", turn(), [user("u"), text("answer")], []).segments;
    expect(segment?.work).toBeNull();
    expect(segment?.answer?.id).toBe("answer");
  });

  it("nests a sub-agent's calls under it instead of listing them as steps", () => {
    const items = [
      user("u"),
      tool("agent", detail.agent()),
      tool("child1", detail.search(), { parent: "agent" }),
      tool("child2", detail.read("b.ts"), { parent: "agent" }),
      text("answer"),
    ];
    const steps = buildTurn("turn1", turn(), items, []).segments[0]?.work?.steps ?? [];
    expect(steps).toHaveLength(1);
    const [agent] = steps;
    expect(agent?.kind === "tool" && agent.children.map((child) => child.id)).toEqual([
      "child1",
      "child2",
    ]);
  });
});

describe("grouping rule 2: the summary line of a finished turn", () => {
  const cases: { name: string; items: TimelineItem[]; expected: string; failed?: number }[] = [
    {
      name: "the design's example",
      items: [
        reasoning("r"),
        ...["a", "b", "c", "d", "e", "f"].map((name) =>
          tool(`read-${name}`, detail.read(`${name}.ts`)),
        ),
        ...["a", "b", "c"].map((name) => tool(`edit-${name}`, detail.edit(`${name}.ts`))),
        ...[1, 2, 3].map((index) => tool(`cmd-${index}`, detail.command())),
        tool("todo", detail.todo()),
      ],
      expected: "14 steps · edited 3 files, ran 3 commands, read 6 files",
    },
    {
      name: "only the first three non-zero categories, in the design's order",
      items: [
        tool("agent", detail.agent()),
        tool("web", detail.web()),
        tool("search", detail.search()),
        tool("read", detail.read("a.ts")),
        tool("cmd", detail.command()),
      ],
      expected: "5 steps · ran 1 command, read 1 file, searched 1 time",
    },
    {
      name: "later categories appear when earlier ones are zero",
      items: [
        tool("s1", detail.search()),
        tool("w1", detail.web()),
        tool("w2", detail.web()),
        tool("a", detail.agent()),
      ],
      expected: "4 steps · searched 1 time, fetched 2 pages, 1 agent",
    },
    {
      name: "a file edited twice counts once",
      items: [
        tool("e1", detail.edit("a.ts")),
        tool("e2", detail.edit("a.ts")),
        tool("e3", detail.edit("b.ts")),
      ],
      expected: "3 steps · edited 2 files",
    },
    {
      name: "steps without a category still count as steps",
      items: [reasoning("r"), tool("todo", detail.todo())],
      expected: "2 steps",
    },
    {
      name: "failures are counted separately",
      items: [
        tool("ok", detail.command()),
        tool("bad", detail.command("pnpm test", 1), { status: "failed" }),
        tool("no", detail.command(), { status: "denied" }),
      ],
      expected: "3 steps · ran 3 commands",
      failed: 1,
    },
  ];

  it.each(cases)("$name", ({ items, expected, failed }) => {
    const summary = summarizeSteps(stepsOf(items));
    expect(summaryText(summary)).toBe(expected);
    expect(summary.failed).toBe(failed ?? 0);
  });
});

describe("grouping rule 3: a running turn", () => {
  it("shows streaming text as the answer only while nothing follows it", () => {
    const streaming = [
      user("u"),
      tool("read", detail.read("a.ts")),
      text("live", "turn1", "Work", true),
    ];
    const running = turn("turn1", "running");
    const before = buildTurn("turn1", running, streaming, []).segments[0];
    expect(before?.answer?.id).toBe("live");
    expect(before?.work?.steps.map((step) => step.id)).toEqual(["read"]);

    const followed = [...streaming, tool("cmd", detail.command(), { status: "running" })];
    const after = buildTurn("turn1", running, followed, []).segments[0];
    expect(after?.answer).toBeNull();
    expect(after?.work?.steps.map((step) => [step.kind, step.id])).toEqual([
      ["tool", "read"],
      ["note", "live"],
      ["tool", "cmd"],
    ]);
  });

  it("has a work group from the first moment, before any step exists", () => {
    const model = buildTurn("turn1", turn("turn1", "running"), [user("u")], []);
    expect(model.running).toBe(true);
    expect(model.segments[0]?.work?.steps).toEqual([]);
    expect(model.footer).toBeNull();
  });

  it("starts a new segment when the user's follow-up lands mid-turn", () => {
    const items = [
      user("u1"),
      tool("read", detail.read("a.ts")),
      text("t1"),
      user("u2"),
      tool("cmd", detail.command()),
      text("t2"),
    ];
    const model = buildTurn("turn1", turn(), items, []);
    expect(model.segments.map((segment) => [segment.user?.id, segment.answer?.id])).toEqual([
      ["u1", "t1"],
      ["u2", "t2"],
    ]);
  });
});

describe("grouping rule 4: merging rows in an expanded group", () => {
  const reads = (count: number, prefix = "r") =>
    Array.from({ length: count }, (_, index) =>
      tool(`${prefix}${index}`, detail.read(`${prefix}${index}.ts`)),
    );

  const cases: { name: string; items: TimelineItem[]; expected: string[] }[] = [
    { name: "three consecutive reads merge", items: reads(3), expected: ["merged:read:3"] },
    { name: "two do not", items: reads(2), expected: ["step", "step"] },
    {
      name: "a run is broken by another kind of step",
      items: [...reads(2, "a"), tool("cmd", detail.command()), ...reads(2, "b")],
      expected: ["step", "step", "step", "step", "step"],
    },
    {
      name: "reads and searches merge separately",
      items: [
        ...reads(3),
        tool("s1", detail.search()),
        tool("s2", detail.search()),
        tool("s3", detail.search()),
      ],
      expected: ["merged:read:3", "merged:search:3"],
    },
    {
      name: "fetches merge",
      items: [
        tool("w1", detail.web()),
        tool("w2", detail.web()),
        tool("w3", detail.web()),
        tool("w4", detail.web()),
      ],
      expected: ["merged:fetch:4"],
    },
    {
      name: "edits never merge",
      items: [
        tool("e1", detail.edit("a")),
        tool("e2", detail.edit("b")),
        tool("e3", detail.edit("c")),
      ],
      expected: ["step", "step", "step"],
    },
    {
      name: "shell commands never merge",
      items: [
        tool("c1", detail.command()),
        tool("c2", detail.command()),
        tool("c3", detail.command()),
      ],
      expected: ["step", "step", "step"],
    },
    {
      name: "a failed read stays visible and splits the run",
      items: [
        ...reads(2, "a"),
        tool("bad", detail.read("x.ts"), { status: "failed" }),
        ...reads(3, "b"),
      ],
      expected: ["step", "step", "step", "merged:read:3"],
    },
  ];

  it.each(cases)("$name", ({ items, expected }) => {
    const rows = mergeRows(stepsOf(items));
    expect(
      rows.map((row) =>
        row.kind === "merged" ? `merged:${row.category}:${row.steps.length}` : "step",
      ),
    ).toEqual(expected);
  });
});

describe("grouping rule 5: auto-expand", () => {
  const cases = [
    {
      name: "a finished turn is one collapsed line",
      status: "completed",
      manual: undefined,
      expected: "collapsed",
    },
    {
      name: "a stopped turn is collapsed too",
      status: "interrupted",
      manual: undefined,
      expected: "collapsed",
    },
    {
      name: "(a) a running turn shows its tail",
      status: "running",
      manual: undefined,
      expected: "tail",
    },
    {
      name: "(c) a turn that ended in error opens",
      status: "failed",
      manual: undefined,
      expected: "expanded",
    },
    {
      name: "a manual close beats the error rule",
      status: "failed",
      manual: false,
      expected: "collapsed",
    },
    {
      name: "a manual close beats the running tail",
      status: "running",
      manual: false,
      expected: "collapsed",
    },
    {
      name: "a manual open survives the turn finishing",
      status: "completed",
      manual: true,
      expected: "expanded",
    },
    {
      name: "a manual open shows a running turn in full",
      status: "running",
      manual: true,
      expected: "expanded",
    },
  ] as const;

  it.each(cases)("$name", ({ status, manual, expected }) => {
    expect(groupDisplay(status, manual)).toBe(expected);
  });

  it("(b) a step awaiting approval leaves the group and becomes a card", () => {
    const items = [
      user("u"),
      tool("read", detail.read("a.ts")),
      tool("cmd", detail.command(), { status: "running" }),
    ];
    const model = buildTurn("turn1", turn("turn1", "running"), items, [approval("req", "cmd")]);
    expect(model.segments[0]?.work?.steps.map((step) => step.id)).toEqual(["read"]);
    expect(model.requests).toHaveLength(1);
    expect(model.requests[0]?.item?.id).toBe("cmd");
  });

  it("shows a request with no tool call yet as a card of its own", () => {
    const model = buildTurn(
      "turn1",
      turn("turn1", "running"),
      [user("u")],
      [approval("req", null)],
    );
    expect(model.requests[0]?.item).toBeNull();
  });
});

describe("how a turn ends", () => {
  it("reports duration, tokens and the files changed", () => {
    const items = [
      user("u"),
      tool("e1", detail.edit("a.ts", 30, 5)),
      tool("e2", detail.edit("a.ts", 2, 1)),
      tool("e3", detail.edit("b.ts", 10, 1)),
      tool("e4", detail.edit("c.ts", 99, 99), { status: "denied" }),
      text("answer"),
    ];
    expect(buildTurn("turn1", turn(), items, []).footer).toMatchObject({
      durationMs: 72_000,
      tokens: 18_400,
      filesChanged: 2,
      additions: 42,
      deletions: 7,
    });
  });

  it("turns the interrupted notice into a neutral ending, not an extra row", () => {
    const items = [
      user("u"),
      tool("read", detail.read("a.ts")),
      notice("n", "turn1", "interrupted"),
    ];
    const model = buildTurn("turn1", turn("turn1", "interrupted"), items, []);
    expect(model.end).toEqual({ kind: "stopped", text: "Stopped." });
    expect(model.notices).toEqual([]);
  });

  it("turns the closing error notice into the error card, keeping its code", () => {
    const items = [
      user("u"),
      notice("info", "turn1", "context_compacted", "info", "Context was compacted."),
      notice("err", "turn1", "rate_limited", "error", "Rate limited."),
    ];
    const model = buildTurn("turn1", turn("turn1", "failed", "Rate limited."), items, []);
    expect(model.end).toEqual({ kind: "error", code: "rate_limited", detail: "Rate limited." });
    expect(model.notices.map((item) => item.id)).toEqual(["info"]);
  });
});

describe("createTimelineBuilder", () => {
  it("orders turns by first appearance and keeps session notices in place", () => {
    const build = createTimelineBuilder();
    const items = [
      user("u1", "a"),
      text("t1", "a"),
      notice("n", null, "generic"),
      user("u2", "b"),
      text("t2", "b"),
    ];
    const models = build(items, [turn("a"), turn("b")], []);
    expect(models.map((model) => model.key)).toEqual(["a", "item:n", "b"]);
    expect(models[1]?.notices).toHaveLength(1);
  });

  it("returns the same turn object while that turn's inputs are unchanged", () => {
    const build = createTimelineBuilder();
    const first = [user("u1", "a"), text("t1", "a")];
    const streaming = text("t2", "b", "He", true);
    const turns = [turn("a"), turn("b", "running")];
    const before = build([...first, user("u2", "b"), streaming], turns, []);
    const after = build(
      [
        ...first,
        before[1]?.segments[0]?.user ?? streaming,
        { ...streaming, text: "Hello" } as TimelineItem,
      ],
      turns,
      [],
    );
    expect(after[0]).toBe(before[0]);
    expect(after[1]).not.toBe(before[1]);
  });

  it("shows a turn that has started but has no items yet", () => {
    const build = createTimelineBuilder();
    expect(build([], [turn("a", "running")], []).map((model) => model.running)).toEqual([true]);
  });
});

describe("latestTodos", () => {
  it("returns the most recent task list", () => {
    const older = tool("t1", detail.todo());
    const newer = tool("t2", { type: "todo", entries: [{ text: "Only", status: "in_progress" }] });
    expect(latestTodos([older, newer])).toEqual([{ text: "Only", status: "in_progress" }]);
    expect(latestTodos([])).toBeNull();
  });
});
