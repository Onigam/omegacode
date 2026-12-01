/**
 * What happens when the main process hits an error nobody caught.
 *
 * Carrying on would leave an engine that stopped half-way through an update still serving
 * the window. So the first such error is logged, the user is told once, and the app quits
 * the ordinary way — agents, terminals and the database get their bounded shutdown. Errors
 * that follow, and errors while the app is already closing, are only logged.
 */
import type { Logger } from "./logger.ts";

export type FatalKind = "uncaught exception" | "unhandled rejection";

export const FATAL_TITLE = "Omega Code hit an unexpected error and needs to close.";

export interface FatalHandlerOptions {
  logger: Logger;
  /** Shown to the user so they can find, and choose to share, the details. */
  logFile: string;
  /** True once the app has been asked to quit: there is nothing left to tell the user. */
  isQuitting(): boolean;
  /** Shows a native error dialog; returns when the user has dismissed it. */
  showError(title: string, detail: string): void;
  /** Starts the normal quit. */
  quit(): void;
}

export function createFatalHandler(
  options: FatalHandlerOptions,
): (kind: FatalKind, error: unknown) => void {
  let handled = false;
  return (kind, error) => {
    options.logger.error(kind, error);
    if (handled || options.isQuitting()) {
      return;
    }
    handled = true;
    try {
      options.showError(FATAL_TITLE, `The details are in the log:\n${options.logFile}`);
    } catch (dialogError) {
      options.logger.error("could not show the error dialog", dialogError);
    } finally {
      options.quit();
    }
  };
}
