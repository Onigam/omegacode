import { describe, expect, test } from "vitest";
import { createNodeProcessRunner } from "./process-runner.ts";

const runner = createNodeProcessRunner();
const env = { PATH: process.env.PATH ?? "/usr/bin:/bin" };
const options = { env, timeoutMs: 10_000, maxOutputBytes: 1024 * 1024 };
const node = process.execPath;

describe("node process runner", () => {
  test("collects output and the exit code", async () => {
    const result = await runner.run(
      node,
      ["-e", "process.stdout.write('out'); process.stderr.write('err'); process.exit(3)"],
      options,
    );
    expect(result).toEqual({
      exitCode: 3,
      stdout: "out",
      stderr: "err",
      timedOut: false,
      truncated: false,
    });
  });

  test("passes arguments as they are, without a shell", async () => {
    const tricky = "a b; echo $HOME `id` 'quoted' \"double\"";
    const result = await runner.run(
      node,
      ["-e", "process.stdout.write(process.argv[1])", tricky],
      options,
    );
    expect(result.stdout).toBe(tricky);
  });

  test("runs in the given folder with exactly the given environment", async () => {
    const result = await runner.run(
      node,
      [
        "-e",
        "process.stdout.write(JSON.stringify([process.cwd(), process.env.ONLY, process.env.HOME]))",
      ],
      { ...options, cwd: "/", env: { ...env, ONLY: "this" } },
    );
    expect(JSON.parse(result.stdout)).toEqual(["/", "this", null]);
  });

  test("stops a process that produces more output than allowed", async () => {
    const result = await runner.run(
      node,
      ["-e", "setInterval(() => process.stdout.write('x'.repeat(65536)), 1)"],
      { ...options, maxOutputBytes: 100_000 },
    );
    expect(result.truncated).toBe(true);
    expect(result.stdout).toHaveLength(100_000);
    expect(result.exitCode).toBeNull();
  });

  test("stops a process that runs too long", async () => {
    const result = await runner.run(node, ["-e", "setInterval(() => {}, 1000)"], {
      ...options,
      timeoutMs: 100,
    });
    expect(result).toMatchObject({ timedOut: true, exitCode: null });
  });

  test("rejects when the command does not exist", async () => {
    await expect(runner.run("/nonexistent/omega-binary", [], options)).rejects.toThrow();
    await expect(runner.launch("/nonexistent/omega-binary", [], { env })).rejects.toThrow();
  });

  test("launch resolves once the process has started, without waiting for it", async () => {
    const started = Date.now();
    await runner.launch(node, ["-e", "setTimeout(() => {}, 1500)"], { env });
    expect(Date.now() - started).toBeLessThan(1000);
  });
});
