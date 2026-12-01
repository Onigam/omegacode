/**
 * Local file logger for the main process: lifecycle and errors only.
 *
 * Callers must never pass thread messages, file contents or environment values here. The
 * log stays on disk in the user's data directory and is never uploaded anywhere.
 */
import { appendFileSync, mkdirSync, renameSync, statSync } from "node:fs";
import { join } from "node:path";

export type LogLevel = "debug" | "info" | "warn" | "error";

export interface Logger {
  debug(message: string, detail?: unknown): void;
  info(message: string, detail?: unknown): void;
  warn(message: string, detail?: unknown): void;
  error(message: string, detail?: unknown): void;
}

export interface FileLoggerOptions {
  /** Directory that holds `main.log`. Created if missing. */
  dir: string;
  /** The file is rotated to `main.log.1` before it would grow past this size. */
  maxBytes?: number;
  now?: () => Date;
  /** Receives every line as well; used to echo to the terminal during development. */
  mirror?: (line: string) => void;
  /** Whether `debug` lines are written. Off in production to keep the log to lifecycle and errors. */
  debug?: boolean;
}

const DEFAULT_MAX_BYTES = 1024 * 1024;
/** Name of the log file inside the log directory. */
export const LOG_FILE = "main.log";

function describe(detail: unknown): string {
  if (detail instanceof Error) {
    return detail.stack ?? `${detail.name}: ${detail.message}`;
  }
  if (typeof detail === "string") {
    return detail;
  }
  try {
    return JSON.stringify(detail) ?? String(detail);
  } catch {
    return String(detail);
  }
}

export function formatLogLine(
  time: Date,
  level: LogLevel,
  message: string,
  detail?: unknown,
): string {
  const head = `${time.toISOString()} ${level.toUpperCase().padEnd(5)} ${message}`;
  return detail === undefined ? `${head}\n` : `${head} ${describe(detail)}\n`;
}

function fileSize(path: string): number {
  try {
    return statSync(path).size;
  } catch {
    return 0;
  }
}

/**
 * Writes synchronously: the volume is tiny, and a line written just before a crash must
 * reach the disk. A logging failure never takes the app down.
 */
export function createFileLogger(options: FileLoggerOptions): Logger {
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const now = options.now ?? (() => new Date());
  const file = join(options.dir, LOG_FILE);
  let size: number | null = null;

  const write = (level: LogLevel, message: string, detail?: unknown): void => {
    const line = formatLogLine(now(), level, message, detail);
    options.mirror?.(line);
    try {
      if (size === null) {
        mkdirSync(options.dir, { recursive: true });
        size = fileSize(file);
      }
      const bytes = Buffer.byteLength(line);
      if (size > 0 && size + bytes > maxBytes) {
        renameSync(file, `${file}.1`);
        size = 0;
      }
      appendFileSync(file, line);
      size += bytes;
    } catch {
      // Forget the cached size so the next line re-creates the directory and file.
      size = null;
    }
  };

  return {
    debug: (message, detail) => {
      if (options.debug === true) {
        write("debug", message, detail);
      }
    },
    info: (message, detail) => write("info", message, detail),
    warn: (message, detail) => write("warn", message, detail),
    error: (message, detail) => write("error", message, detail),
  };
}

/** The same logger with every message prefixed, e.g. to tell engine lines from shell lines. */
export function withPrefix(logger: Logger, prefix: string): Logger {
  return {
    debug: (message, detail) => logger.debug(`${prefix}: ${message}`, detail),
    info: (message, detail) => logger.info(`${prefix}: ${message}`, detail),
    warn: (message, detail) => logger.warn(`${prefix}: ${message}`, detail),
    error: (message, detail) => logger.error(`${prefix}: ${message}`, detail),
  };
}
