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
