import { describe, expect, test } from "vitest";
import { editorCommandLine } from "./editor.ts";

describe("editorCommandLine", () => {
  test("without a configured editor macOS opens the file with its default app", () => {
    expect(editorCommandLine(null, "/p/a.ts", 3)).toEqual({
      command: "/usr/bin/open",
      args: ["/p/a.ts"],
    });
    expect(editorCommandLine("   ", "/p/a.ts")).toEqual({
      command: "/usr/bin/open",
      args: ["/p/a.ts"],
    });
  });

  test("VS Code and its relatives get --goto file:line", () => {
    expect(editorCommandLine("code", "/p/a.ts", 12)).toEqual({
      command: "code",
      args: ["--goto", "/p/a.ts:12"],
    });
    expect(editorCommandLine("/usr/local/bin/cursor", "/p/a.ts", 1).args).toEqual([
      "--goto",
      "/p/a.ts:1",
    ]);
  });

  test("Zed and Sublime get file:line", () => {
    expect(editorCommandLine("zed", "/p/a.ts", 7).args).toEqual(["/p/a.ts:7"]);
  });

  test("an unknown editor, or no line, gets the bare path", () => {
    expect(editorCommandLine("nova", "/p/a.ts", 7).args).toEqual(["/p/a.ts"]);
    expect(editorCommandLine("code", "/p/a.ts").args).toEqual(["/p/a.ts"]);
  });

  test("extra words in the command are passed as separate arguments, the path last", () => {
    expect(editorCommandLine("code --reuse-window", "/p/my file;rm -rf ~.ts", 2)).toEqual({
      command: "code",
      args: ["--reuse-window", "--goto", "/p/my file;rm -rf ~.ts:2"],
    });
  });
});
