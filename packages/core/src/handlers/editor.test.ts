import { describe, expect, test } from "vitest";
import { editorCommandLine } from "./editor.ts";

describe("editorCommandLine", () => {
  test("without a configured editor macOS opens the file as text, whatever its type", () => {
    // `-t`: plain `open` would dispatch on the type and run a `.command` or open a `.webloc`.
    expect(editorCommandLine(null, "/p/a.ts", 3)).toEqual({
      command: "/usr/bin/open",
      args: ["-t", "/p/a.ts"],
    });
    expect(editorCommandLine("   ", "/p/run.command")).toEqual({
      command: "/usr/bin/open",
      args: ["-t", "/p/run.command"],
    });
  });

  test("a quoted command may contain spaces", () => {
    const subl = "/Applications/Sublime Text.app/Contents/SharedSupport/bin/subl";
    expect(editorCommandLine(`"${subl}" --wait`, "/p/a.ts", 7)).toEqual({
      command: subl,
      args: ["--wait", "/p/a.ts:7"],
    });
    expect(
      editorCommandLine("'/opt/my editor/bin/edit' --profile 'Work stuff'", "/p/a.ts"),
    ).toEqual({ command: "/opt/my editor/bin/edit", args: ["--profile", "Work stuff", "/p/a.ts"] });
    expect(editorCommandLine("/opt/my\\ editor/edit", "/p/a.ts").command).toBe(
      "/opt/my editor/edit",
    );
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
