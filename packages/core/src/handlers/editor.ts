import { basename } from "node:path";
import { splitCommandLine } from "./command-line.ts";

export interface CommandLine {
  command: string;
  args: string[];
}

/** Editors whose CLI takes `--goto file:line`. */
const GOTO_FLAG_EDITORS = new Set(["code", "code-insiders", "codium", "cursor", "windsurf"]);
/** Editors whose CLI takes a bare `file:line`. */
const LINE_SUFFIX_EDITORS = new Set(["zed", "subl"]);

/**
 * The argv that opens `path` (at `line`, when the editor's CLI is known to support it).
 * The configured command is split into words (quotes group, see `splitCommandLine`) and
 * never passed through a shell, so nothing in a path can be interpreted.
 *
 * With no command, macOS opens the file in the default text editor. `-t` matters: plain
 * `open` dispatches on the file's type, and would run a `.command` or an app bundle, or
 * follow a `.webloc`, that the agent wrote and the user merely clicked on.
 */
export function editorCommandLine(
  editorCommand: string | null,
  path: string,
  line?: number,
): CommandLine {
  const [command, ...flags] = splitCommandLine(editorCommand ?? "");
  if (command === undefined || command === "") {
    return { command: "/usr/bin/open", args: ["-t", path] };
  }
  const name = basename(command).toLowerCase();
  if (line !== undefined && GOTO_FLAG_EDITORS.has(name)) {
    return { command, args: [...flags, "--goto", `${path}:${line}`] };
  }
  if (line !== undefined && LINE_SUFFIX_EDITORS.has(name)) {
    return { command, args: [...flags, `${path}:${line}`] };
  }
  return { command, args: [...flags, path] };
}
