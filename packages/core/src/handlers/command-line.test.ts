import { describe, expect, test } from "vitest";
import { splitCommandLine } from "./command-line.ts";

describe("splitCommandLine", () => {
  test("splits on whitespace outside quotes", () => {
    expect(splitCommandLine("  code   --reuse-window\t-n ")).toEqual([
      "code",
      "--reuse-window",
      "-n",
    ]);
    expect(splitCommandLine("")).toEqual([]);
  });

  test("single quotes are literal; double quotes allow escaping a quote or a backslash", () => {
    expect(splitCommandLine(`'a "b" \\c' "d 'e' \\"f\\" \\\\g"`)).toEqual([
      'a "b" \\c',
      "d 'e' \"f\" \\g",
    ]);
    expect(splitCommandLine('"C:\\tools\\x"')).toEqual(["C:\\tools\\x"]);
  });

  test("adjacent quoted and bare parts are one word, and an empty quote is an empty word", () => {
    expect(splitCommandLine(`--flag="two words" pre'fix'post ""`)).toEqual([
      "--flag=two words",
      "prefixpost",
      "",
    ]);
  });

  test("a backslash outside quotes keeps the next character; nothing is expanded", () => {
    expect(splitCommandLine("my\\ editor $HOME ~ *.ts `id`")).toEqual([
      "my editor",
      "$HOME",
      "~",
      "*.ts",
      "`id`",
    ]);
  });

  test("an unclosed quote runs to the end instead of losing the text", () => {
    expect(splitCommandLine(`code "half open`)).toEqual(["code", "half open"]);
  });
});
