import { describe, expect, it } from "vitest";
import { splitMarkdownBlocks } from "./split";

describe("splitMarkdownBlocks", () => {
  it("splits paragraphs and headings at blank lines", () => {
    expect(splitMarkdownBlocks("# Title\n\nFirst.\nStill first.\n\n\nSecond.")).toEqual([
      "# Title",
      "First.\nStill first.",
      "Second.",
    ]);
  });

  it("keeps a fenced code block whole, blank lines and all", () => {
    const code = "```ts\nconst a = 1;\n\nconst b = 2;\n```";
    expect(splitMarkdownBlocks(`Before.\n\n${code}\n\nAfter.`)).toEqual([
      "Before.",
      code,
      "After.",
    ]);
  });

  it("treats an unclosed fence as running to the end, as it does while streaming", () => {
    expect(splitMarkdownBlocks("Text.\n\n```sh\npnpm test\n\nstill code")).toEqual([
      "Text.",
      "```sh\npnpm test\n\nstill code",
    ]);
  });

  it("does not close a fence on a shorter or different marker", () => {
    const code = "````md\n```\ninner\n```\n````";
    expect(splitMarkdownBlocks(`${code}\n\nAfter.`)).toEqual([code, "After."]);
  });

  it("keeps a loose list together so numbering does not restart", () => {
    const list = "1. One\n\n2. Two\n\n   continued\n\n3. Three";
    expect(splitMarkdownBlocks(`Intro.\n\n${list}\n\nOutro.`)).toEqual(["Intro.", list, "Outro."]);
  });

  it("ends a list at the next unindented paragraph", () => {
    expect(splitMarkdownBlocks("- a\n- b\n\nParagraph.\n\n- c")).toEqual([
      "- a\n- b",
      "Paragraph.",
      "- c",
    ]);
  });

  it("keeps a table in one block", () => {
    const table = "| a | b |\n| --- | --- |\n| 1 | 2 |";
    expect(splitMarkdownBlocks(`${table}\n\nAfter.`)).toEqual([table, "After."]);
  });

  it("only ever changes the last block as text is appended", () => {
    const full = "First paragraph.\n\n- one\n- two\n\n```ts\nlet x;\n```\n\nLast words here.";
    let previous: string[] = [];
    for (let length = 1; length <= full.length; length += 1) {
      const blocks = splitMarkdownBlocks(full.slice(0, length));
      // Every block but the last is identical to before, or the split grew by one block.
      const stable = blocks.slice(0, -1);
      expect(previous.slice(0, stable.length - 1)).toEqual(stable.slice(0, -1));
      previous = blocks;
    }
    expect(previous).toHaveLength(4);
  });

  it("returns nothing for empty text", () => {
    expect(splitMarkdownBlocks("")).toEqual([]);
    expect(splitMarkdownBlocks("\n\n")).toEqual([]);
  });
});
