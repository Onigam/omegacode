/**
 * A toy shell behind the terminal RPCs: it echoes typing, understands a handful of commands
 * and prints a prompt, which is all the Terminal tab needs to be exercised without a PTY.
 */
import { TerminalId } from "@omegacode/contracts";
import type { MockTimers } from "./thread-runtime";

interface Session {
  cwd: string;
  line: string;
}

const RESPONSES: Record<string, string> = {
  ls: "README.md     package.json  pnpm-lock.yaml  src           test",
  pwd: "",
  "git status": "On branch main\nnothing to commit, working tree clean",
  "pnpm test":
    "\u001b[32m✓\u001b[0m test/auth/session.test.ts (6 tests) 212ms\n\n Test Files  1 passed (1)\n      Tests  6 passed (6)",
};

export class MockTerminals {
  private readonly sessions = new Map<string, Session>();
  private readonly pending = new Set<unknown>();

  constructor(
    private readonly timers: MockTimers,
    private readonly emit: (event: unknown) => void,
  ) {}

  open(id: string, cwd: string): TerminalId {
    const terminalId = TerminalId.parse(id);
    this.sessions.set(terminalId, { cwd, line: "" });
    // After the RPC has returned, as a real shell's first output would arrive.
    this.later(() => this.send(terminalId, this.prompt(cwd)));
    return terminalId;
  }

  write(terminalId: string, data: string): void {
    const session = this.sessions.get(terminalId);
    if (!session) return;
    for (const character of data) {
      if (character === "\r") {
        const command = session.line.trim();
        session.line = "";
        this.send(terminalId, `\r\n${this.run(command, session)}${this.prompt(session.cwd)}`);
      } else if (character === "\u007f") {
        if (session.line.length === 0) continue;
        session.line = session.line.slice(0, -1);
        this.send(terminalId, "\b \b");
      } else if (character >= " ") {
        session.line += character;
        this.send(terminalId, character);
      }
    }
  }

  close(terminalId: string): void {
    if (!this.sessions.delete(terminalId)) return;
    this.emit({ type: "terminal.exited", terminalId, exitCode: 0 });
  }

  dispose(): void {
    for (const handle of this.pending) this.timers.clear(handle);
    this.pending.clear();
    this.sessions.clear();
  }

  private run(command: string, session: Session): string {
    if (command === "") return "";
    if (command === "pwd") return `${session.cwd}\r\n`;
    const response = RESPONSES[command];
    if (response !== undefined) return `${response.replace(/\n/g, "\r\n")}\r\n`;
    return `zsh: command not found: ${command.split(" ")[0] ?? command}\r\n`;
  }

  private prompt(cwd: string): string {
    const folder = cwd.split("/").filter(Boolean).at(-1) ?? "~";
    return `\u001b[36m${folder}\u001b[0m \u001b[32m❯\u001b[0m `;
  }

  private send(terminalId: string, data: string): void {
    this.emit({ type: "terminal.data", terminalId, data });
  }

  private later(callback: () => void): void {
    const handle = this.timers.set(() => {
      this.pending.delete(handle);
      callback();
    }, 0);
    this.pending.add(handle);
  }
}
