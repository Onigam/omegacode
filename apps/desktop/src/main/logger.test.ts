// @vitest-environment node
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createFileLogger, formatLogLine, withPrefix } from "./logger.ts";

const FIXED = new Date("2026-01-02T03:04:05.006Z");

describe("formatLogLine", () => {
  it("writes time, level and message on one line", () => {
    expect(formatLogLine(FIXED, "info", "window created")).toBe(
      "2026-01-02T03:04:05.006Z INFO  window created\n",
    );
  });

  it("appends structured detail as JSON", () => {
    expect(formatLogLine(FIXED, "warn", "blocked", { origin: "https://example.test" })).toBe(
      '2026-01-02T03:04:05.006Z WARN  blocked {"origin":"https://example.test"}\n',
    );
  });

  it("includes the stack of an error", () => {
    const line = formatLogLine(FIXED, "error", "engine failed", new Error("boom"));
    expect(line).toContain("ERROR engine failed Error: boom");
    expect(line).toContain("logger.test.ts");
  });

  it("survives detail that cannot be serialised", () => {
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(formatLogLine(FIXED, "info", "odd", cyclic)).toContain("[object Object]");
  });
});

describe("createFileLogger", () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "omega-logger-"));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("creates the directory and appends lines", () => {
    const dir = join(root, "logs");
    const logger = createFileLogger({ dir, now: () => FIXED });
    logger.info("one");
    logger.error("two");
    expect(readFileSync(join(dir, "main.log"), "utf8")).toBe(
      "2026-01-02T03:04:05.006Z INFO  one\n2026-01-02T03:04:05.006Z ERROR two\n",
    );
  });

  it("rotates to main.log.1 instead of growing past the cap", () => {
    const logger = createFileLogger({ dir: root, now: () => FIXED, maxBytes: 100 });
    logger.info("first line that fills most of the budget");
    logger.info("second line that does not fit any more");
    expect(readFileSync(join(root, "main.log.1"), "utf8")).toContain("first line");
    const current = readFileSync(join(root, "main.log"), "utf8");
    expect(current).toContain("second line");
    expect(current).not.toContain("first line");
  });

  it("continues an existing file and counts its size towards the cap", () => {
    createFileLogger({ dir: root, now: () => FIXED, maxBytes: 100 }).info("x".repeat(50));
    createFileLogger({ dir: root, now: () => FIXED, maxBytes: 100 }).info("y".repeat(50));
    expect(readFileSync(join(root, "main.log.1"), "utf8")).toContain("x".repeat(50));
    expect(readFileSync(join(root, "main.log"), "utf8")).toContain("y".repeat(50));
  });

  it("writes debug lines only when asked to, and prefixes on request", () => {
    createFileLogger({ dir: root, now: () => FIXED }).debug("quiet");
    const verbose = createFileLogger({ dir: root, now: () => FIXED, debug: true });
    withPrefix(verbose, "engine").debug("store opened", { migrations: 3 });
    expect(readFileSync(join(root, "main.log"), "utf8")).toBe(
      '2026-01-02T03:04:05.006Z DEBUG engine: store opened {"migrations":3}\n',
    );
  });

  it("mirrors each line and never throws when the directory is unusable", () => {
    const lines: string[] = [];
    const logger = createFileLogger({
      // A path below a regular file cannot be created.
      dir: join(import.meta.filename, "nope"),
      now: () => FIXED,
      mirror: (line) => lines.push(line),
    });
    expect(() => logger.warn("still fine")).not.toThrow();
    expect(lines).toEqual(["2026-01-02T03:04:05.006Z WARN  still fine\n"]);
  });
});
