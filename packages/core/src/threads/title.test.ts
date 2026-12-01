import { describe, expect, test } from "vitest";
import { titleFromMessage } from "./title.ts";

describe("titleFromMessage", () => {
  test("uses the first non-blank line with whitespace collapsed", () => {
    expect(titleFromMessage("\n\n  Fix   the\tlogin bug  \nsecond line")).toBe("Fix the login bug");
  });

  test("cuts long text to 60 characters ending in an ellipsis", () => {
    const title = titleFromMessage("word ".repeat(40));
    expect(title).not.toBeNull();
    expect(Array.from(title ?? "")).toHaveLength(60);
    expect(title?.endsWith("…")).toBe(true);
    expect(title).not.toMatch(/\s…$/);
  });

  test("keeps text of exactly 60 characters as it is", () => {
    const text = "x".repeat(60);
    expect(titleFromMessage(text)).toBe(text);
  });

  test("never splits an emoji", () => {
    const title = titleFromMessage("😀".repeat(80)) ?? "";
    expect(title).toBe(`${"😀".repeat(59)}…`);
  });

  test("returns null when there is no text", () => {
    expect(titleFromMessage("")).toBeNull();
    expect(titleFromMessage("  \n\t\n")).toBeNull();
  });
});
