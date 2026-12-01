import { COMMAND_OUTPUT_LIMIT } from "@omegacode/contracts";
import { describe, expect, test } from "vitest";
import { appendCapped, capOutput } from "./output-cap.ts";

describe("command output cap", () => {
  test("output under the limit is kept whole", () => {
    expect(appendCapped("abc", "def", 10)).toEqual({ output: "abcdef", truncated: false });
    expect(capOutput("x".repeat(10), 10)).toEqual({ output: "x".repeat(10), truncated: false });
  });

  test("past the limit the tail is kept and the cut is reported", () => {
    expect(appendCapped("0123456789", "abc", 10)).toEqual({
      output: "3456789abc",
      truncated: true,
    });
  });

  test("a single huge delta is cut the same way", () => {
    const capped = appendCapped("", "x".repeat(COMMAND_OUTPUT_LIMIT + 5));
    expect(capped.output).toHaveLength(COMMAND_OUTPUT_LIMIT);
    expect(capped.truncated).toBe(true);
  });

  test("the cut never leaves half of a surrogate pair", () => {
    // "😀" is two UTF-16 code units; cutting at 3 would start on its second half.
    const capped = capOutput("a😀bc", 3);
    expect(capped.output).toBe("bc");
    expect(capped.truncated).toBe(true);
  });
});
