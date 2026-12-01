/** The slice of a pseudo-terminal the engine uses. Tests implement it without `node-pty`. */
export interface PtyProcess {
  write(data: string): void;
  resize(cols: number, rows: number): void;
  kill(signal: "SIGHUP" | "SIGKILL"): void;
  onData(listener: (data: string) => void): void;
  /** `exitCode` is null when the process was killed by a signal. */
  onExit(listener: (exitCode: number | null) => void): void;
}

export interface PtySpawnOptions {
  file: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
  cols: number;
  rows: number;
}

export interface PtyFactory {
  spawn(options: PtySpawnOptions): Promise<PtyProcess>;
}
