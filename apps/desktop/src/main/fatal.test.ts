// @vitest-environment node
import { describe, expect, it } from "vitest";
import { createFatalHandler, FATAL_TITLE } from "./fatal.ts";
import type { Logger } from "./logger.ts";

function setup(showError?: () => void, isQuitting = false) {
  const steps: string[] = [];
  const errors: [string, unknown][] = [];
  const logger: Logger = {
    debug: () => {},
    info: () => {},
    warn: () => {},
    error: (message, detail) => {
      steps.push(`log ${message}`);
      errors.push([message, detail]);
    },
  };
  const dialogs: [string, string][] = [];
  const onFatal = createFatalHandler({
    logger,
    logFile: "/Users/ada/Library/Application Support/Omega Code/logs/main.log",
    isQuitting: () => isQuitting,
    showError(title, detail) {
      steps.push("dialog");
      dialogs.push([title, detail]);
      showError?.();
    },
    quit: () => steps.push("quit"),
  });
  return { onFatal, steps, errors, dialogs };
}

describe("createFatalHandler", () => {
  it("logs, tells the user where the log is, then quits", () => {
    const { onFatal, steps, errors, dialogs } = setup();
    const failure = new Error("database is locked");

    onFatal("uncaught exception", failure);

    expect(steps).toEqual(["log uncaught exception", "dialog", "quit"]);
    expect(errors).toEqual([["uncaught exception", failure]]);
    expect(dialogs).toEqual([
      [
        FATAL_TITLE,
        "The details are in the log:\n/Users/ada/Library/Application Support/Omega Code/logs/main.log",
      ],
    ]);
  });

  it("keeps the error itself out of the dialog", () => {
    const { onFatal, dialogs } = setup();
    onFatal("unhandled rejection", new Error("token sk-secret was rejected"));
    expect(JSON.stringify(dialogs)).not.toContain("sk-secret");
  });

  it("shows the dialog and quits only once, and still logs what follows", () => {
    const { onFatal, steps } = setup();

    onFatal("uncaught exception", new Error("first"));
    onFatal("unhandled rejection", new Error("second"));
    onFatal("uncaught exception", new Error("third"));

    expect(steps).toEqual([
      "log uncaught exception",
      "dialog",
      "quit",
      "log unhandled rejection",
      "log uncaught exception",
    ]);
  });

  it("does not start over when an error arrives while the dialog is open", () => {
    const steps: string[] = [];
    let onFatal: ReturnType<typeof createFatalHandler> | null = null;
    onFatal = createFatalHandler({
      logger: {
        debug() {},
        info() {},
        warn() {},
        error: (message) => steps.push(`log ${message}`),
      },
      logFile: "/logs/main.log",
      isQuitting: () => false,
      showError() {
        steps.push("dialog");
        onFatal?.("unhandled rejection", new Error("while the dialog is open"));
      },
      quit: () => steps.push("quit"),
    });

    onFatal("uncaught exception", new Error("first"));

    expect(steps).toEqual(["log uncaught exception", "dialog", "log unhandled rejection", "quit"]);
  });

  it("only logs an error that arrives while the app is already quitting", () => {
    const { onFatal, steps } = setup(undefined, true);

    onFatal("unhandled rejection", new Error("the database closed under a late write"));

    expect(steps).toEqual(["log unhandled rejection"]);
  });

  it("quits even when the dialog cannot be shown", () => {
    const { onFatal, steps } = setup(() => {
      throw new Error("no display");
    });

    onFatal("uncaught exception", new Error("boom"));

    expect(steps).toEqual([
      "log uncaught exception",
      "dialog",
      "log could not show the error dialog",
      "quit",
    ]);
  });
});
