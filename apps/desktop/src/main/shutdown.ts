/**
 * Bounded waiting, for the one place the app must never hang: quitting.
 */

export type Outcome = "completed" | "failed" | "timed_out";

/**
 * Runs `task` and reports how it ended, giving up after `timeoutMs`. The task is not
 * cancelled on timeout — the caller is about to exit the process anyway.
 */
export async function settleWithin(
  task: () => Promise<void>,
  timeoutMs: number,
  onError: (error: unknown) => void,
): Promise<Outcome> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<Outcome>((resolve) => {
    timer = setTimeout(() => resolve("timed_out"), timeoutMs);
  });
  const work = (async (): Promise<Outcome> => {
    try {
      await task();
      return "completed";
    } catch (error) {
      onError(error);
      return "failed";
    }
  })();
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

export interface QuitHandlerOptions {
  /** Stops agents, terminals and the database. */
  dispose(): Promise<void>;
  /** How long quitting waits for `dispose`. */
  timeoutMs: number;
  /** Asks the app to quit again, once `dispose` has settled or been given up on. */
  quit(): void;
  log: {
    info(message: string, detail?: unknown): void;
    warn(message: string, detail?: unknown): void;
    error(message: string, detail?: unknown): void;
  };
}

/**
 * The `before-quit` listener. The first request to quit is held back while the engine shuts
 * down, for at most `timeoutMs`; then the app is asked to quit again and that request goes
 * through. A request made while waiting — the user pressing ⌘Q a second time — also goes
 * through, at once: nobody should have to wait for a shutdown they have just overruled. The
 * process still exits the ordinary way, so Node's `exit` event fires and the engine's last
 * resort for leftover agent processes runs.
 */
export function createQuitHandler(
  options: QuitHandlerOptions,
): (event: { preventDefault(): void }) => void {
  let state: "running" | "disposing" | "disposed" = "running";
  return (event) => {
    if (state === "disposing") {
      options.log.warn("quit requested again: not waiting for shutdown to finish");
      return;
    }
    if (state === "disposed") {
      return;
    }
    state = "disposing";
    event.preventDefault();
    void settleWithin(options.dispose, options.timeoutMs, (error) =>
      options.log.error("engine dispose failed", error),
    ).then((outcome) => {
      state = "disposed";
      options.log.info("quitting", { engineDispose: outcome });
      options.quit();
    });
  };
}
