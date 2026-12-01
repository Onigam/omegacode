import type { PtyFactory, PtyProcess, PtySpawnOptions } from "../terminal/pty.ts";

export interface FakePty {
  readonly options: PtySpawnOptions;
  readonly written: string[];
  readonly sizes: { cols: number; rows: number }[];
  readonly signals: string[];
  /** Plays the shell: prints output. */
  print(data: string): void;
  /** Plays the shell: exits. */
  exit(exitCode: number | null): void;
}

export interface FakePtyFactory extends PtyFactory {
  readonly spawned: FakePty[];
  /** Whether a shell exits when it gets SIGHUP. Turn off to test the SIGKILL fallback. */
  exitOnHangup: boolean;
}

export function createFakePtyFactory(): FakePtyFactory {
  const factory: FakePtyFactory = {
    spawned: [],
    exitOnHangup: true,
    async spawn(options) {
      let onData: (data: string) => void = () => {};
      let onExit: (exitCode: number | null) => void = () => {};
      let exited = false;
      const fake: FakePty = {
        options,
        written: [],
        sizes: [],
        signals: [],
        print: (data) => onData(data),
        exit(exitCode) {
          if (exited) return;
          exited = true;
          onExit(exitCode);
        },
      };
      factory.spawned.push(fake);
      const process: PtyProcess = {
        write: (data) => {
          fake.written.push(data);
        },
        resize: (cols, rows) => {
          fake.sizes.push({ cols, rows });
        },
        kill(signal) {
          fake.signals.push(signal);
          if (signal === "SIGKILL" || factory.exitOnHangup) fake.exit(null);
        },
        onData: (listener) => {
          onData = listener;
        },
        onExit: (listener) => {
          onExit = listener;
        },
      };
      return process;
    },
  };
  return factory;
}
