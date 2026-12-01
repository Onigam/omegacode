// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  buildCaptureCommand,
  commonToolDirs,
  type Env,
  type FsProbe,
  fallbackEnv,
  loginShellCandidates,
  mergePath,
  nvmCurrentBinDir,
  parseCapturedEnv,
  type RunShell,
  resolveShellEnv,
  type ShellRunResult,
} from "./shell-env.ts";

const TOKEN = "t0k3n";
const HOME = "/Users/ada";
const START = `__OMEGA_ENV_${TOKEN}_START__`;
const END = `__OMEGA_ENV_${TOKEN}_END__`;

const emptyFs: FsProbe = { listDir: () => [], readText: () => null };

function captured(env: Env): string {
  const body = Object.entries(env)
    .map(([name, value]) => `${name}=${value}\0`)
    .join("");
  return `${START}${body}${END}`;
}

function ok(stdout: string): ShellRunResult {
  return { stdout, exitCode: 0, timedOut: false };
}

interface Call {
  file: string;
  args: readonly string[];
  env: Env;
  timeoutMs: number;
}

function fakeRun(answers: Record<string, ShellRunResult | Error>): {
  run: RunShell;
  calls: Call[];
} {
  const calls: Call[] = [];
  const run: RunShell = async (file, args, options) => {
    calls.push({ file, args, env: options.env, timeoutMs: options.timeoutMs });
    const answer = answers[file];
    if (answer === undefined || answer instanceof Error) {
      throw answer ?? new Error("spawn ENOENT");
    }
    return answer;
  };
  return { run, calls };
}

describe("loginShellCandidates", () => {
  it("prefers $SHELL, then the account shell, then zsh, without duplicates", () => {
    expect(loginShellCandidates("/opt/homebrew/bin/fish", "/bin/bash")).toEqual([
      "/opt/homebrew/bin/fish",
      "/bin/bash",
      "/bin/zsh",
    ]);
    expect(loginShellCandidates(" /bin/zsh ", "/bin/zsh")).toEqual(["/bin/zsh"]);
    expect(loginShellCandidates(undefined, "")).toEqual(["/bin/zsh"]);
  });
});

describe("mergePath", () => {
  it("keeps the first occurrence and drops empty entries", () => {
    expect(mergePath("/a:/b::/a", undefined, "/c:/b:")).toBe("/a:/b:/c");
  });
});

describe("buildCaptureCommand", () => {
  it("never contains the markers it makes the shell print", () => {
    const command = buildCaptureCommand(TOKEN);
    expect(command).not.toContain(START);
    expect(command).not.toContain(END);
    expect(command).toContain("/usr/bin/env -0");
  });
});

describe("parseCapturedEnv", () => {
  it("reads NUL-separated entries between the markers", () => {
    const output = `motd banner\n${captured({ PATH: "/a:/b", EDITOR: "vim" })}\nlogout\n`;
    expect(parseCapturedEnv(output, TOKEN)).toEqual({ PATH: "/a:/b", EDITOR: "vim" });
  });

  it("keeps multi-line values and values containing '='", () => {
    const env = { KEY: "-----BEGIN-----\nabc\n-----END-----", OPTS: "a=b=c", EMPTY: "" };
    expect(parseCapturedEnv(captured(env), TOKEN)).toEqual(env);
  });

  it("skips entries that are not NAME=value", () => {
    const output = `${START}garbage\0=nameless\0BASH_FUNC_x%%=() { :; }\0OK=1\0${END}`;
    expect(parseCapturedEnv(output, TOKEN)).toEqual({ OK: "1" });
  });

  it("returns null when a marker is missing or belongs to another run", () => {
    expect(parseCapturedEnv("PATH=/a\0", TOKEN)).toBeNull();
    expect(parseCapturedEnv(`${START}PATH=/a\0`, TOKEN)).toBeNull();
    expect(parseCapturedEnv(captured({ PATH: "/a" }), "other")).toBeNull();
  });
});

describe("nvmCurrentBinDir", () => {
  const versions = `${HOME}/.nvm/versions/node`;
  const fsWith = (installed: string[], alias: string | null): FsProbe => ({
    listDir: (path) => (path === versions ? installed : []),
    readText: (path) => (path === `${HOME}/.nvm/alias/default` ? alias : null),
  });

  it("is null without nvm", () => {
    expect(nvmCurrentBinDir(HOME, emptyFs)).toBeNull();
  });

  it("follows a numeric default alias", () => {
    const fs = fsWith(["v18.20.4", "v20.9.0", "v20.11.1", "v22.3.0"], "20");
    expect(nvmCurrentBinDir(HOME, fs)).toBe(`${versions}/v20.11.1/bin`);
  });

  it("falls back to the newest installed version", () => {
    const installed = ["v9.11.2", "v22.3.0", "v10.24.1", "system"];
    expect(nvmCurrentBinDir(HOME, fsWith(installed, "lts/*"))).toBe(`${versions}/v22.3.0/bin`);
    expect(nvmCurrentBinDir(HOME, fsWith(installed, "16"))).toBe(`${versions}/v22.3.0/bin`);
    expect(nvmCurrentBinDir(HOME, fsWith(installed, null))).toBe(`${versions}/v22.3.0/bin`);
  });
});

describe("fallbackEnv", () => {
  it("adds the common tool directories ahead of a bare Finder PATH", () => {
    const env = fallbackEnv({ PATH: "/usr/bin:/bin", HOME }, HOME, emptyFs);
    expect(env.PATH).toBe(
      `${HOME}/.local/bin:${HOME}/.bun/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin`,
    );
    expect(env.HOME).toBe(HOME);
  });

  it("does not reorder directories that are already on PATH", () => {
    const env = fallbackEnv({ PATH: "/custom:/opt/homebrew/bin:/usr/bin" }, HOME, emptyFs);
    expect(env.PATH).toBe(
      `${HOME}/.local/bin:${HOME}/.bun/bin:/usr/local/bin:/custom:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin`,
    );
  });

  it("works with no PATH at all and sets a UTF-8 character type", () => {
    const env = fallbackEnv({}, HOME, emptyFs);
    expect(env.PATH?.endsWith("/usr/bin:/bin:/usr/sbin:/sbin")).toBe(true);
    expect(env.LC_CTYPE).toBe("en_US.UTF-8");
  });

  it("leaves an existing locale alone", () => {
    expect(fallbackEnv({ LANG: "de_DE.UTF-8" }, HOME, emptyFs).LC_CTYPE).toBeUndefined();
  });

  it("lists the active nvm version first", () => {
    const fs: FsProbe = { listDir: () => ["v22.3.0"], readText: () => null };
    expect(commonToolDirs(HOME, fs)[0]).toBe(`${HOME}/.nvm/versions/node/v22.3.0/bin`);
  });
});

describe("resolveShellEnv", () => {
  const baseEnv: Env = { PATH: "/usr/bin:/bin", HOME, SHELL: "/bin/zsh", PWD: "/" };
  const options = (run: RunShell, shells = ["/bin/zsh"]) => ({
    baseEnv,
    homeDir: HOME,
    shells,
    token: TOKEN,
    run,
    fs: emptyFs,
  });

  it("uses the login shell's environment, with its PATH order first", async () => {
    const { run, calls } = fakeRun({
      "/bin/zsh": ok(
        captured({
          PATH: "/opt/homebrew/bin:/usr/bin",
          HOME,
          LANG: "en_GB.UTF-8",
          ANTHROPIC_BASE: "from-profile",
          SHLVL: "1",
          PWD: HOME,
          OLDPWD: "/tmp",
          _: "/usr/bin/env",
          DISABLE_AUTO_UPDATE: "true",
        }),
      ),
    });

    const result = await resolveShellEnv(options(run));

    expect(result.source).toBe("login-shell");
    expect(result.shell).toBe("/bin/zsh");
    expect(result.failures).toEqual([]);
    expect(result.env).toEqual({
      PATH: "/opt/homebrew/bin:/usr/bin:/bin",
      HOME,
      SHELL: "/bin/zsh",
      LANG: "en_GB.UTF-8",
      ANTHROPIC_BASE: "from-profile",
      // The app's own value, not the probe shell's.
      PWD: "/",
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.args[0]).toBe("-ilc");
    expect(calls[0]?.timeoutMs).toBe(5000);
    expect(calls[0]?.env.DISABLE_AUTO_UPDATE).toBe("true");
  });

  it("accepts a complete capture even when the shell failed or timed out afterwards", async () => {
    const stdout = captured({ PATH: "/opt/homebrew/bin" });
    for (const answer of [
      { stdout, exitCode: 1, timedOut: false },
      { stdout, exitCode: null, timedOut: true },
    ]) {
      const result = await resolveShellEnv(options(fakeRun({ "/bin/zsh": answer }).run));
      expect(result.source).toBe("login-shell");
    }
  });

  it("tries the next shell when one fails, and reports why", async () => {
    const { run, calls } = fakeRun({
      "/opt/homebrew/bin/fish": { stdout: "", exitCode: null, timedOut: true },
      "/bin/zsh": ok(captured({ PATH: "/zsh/bin" })),
    });

    const result = await resolveShellEnv(
      options(run, ["/missing/shell", "/opt/homebrew/bin/fish", "/bin/zsh"]),
    );

    expect(result.shell).toBe("/bin/zsh");
    expect(result.env.PATH).toBe("/zsh/bin:/usr/bin:/bin");
    expect(result.failures).toEqual([
      "/missing/shell: spawn ENOENT",
      "/opt/homebrew/bin/fish: timed out after 5000 ms",
    ]);
    expect(calls.map((call) => call.file)).toEqual([
      "/missing/shell",
      "/opt/homebrew/bin/fish",
      "/bin/zsh",
    ]);
  });

  it("falls back to the common directories when no shell answers", async () => {
    const { run } = fakeRun({
      "/bin/zsh": { stdout: "command not found", exitCode: 127, timedOut: false },
    });

    const result = await resolveShellEnv(options(run));

    expect(result.source).toBe("fallback");
    expect(result.shell).toBeNull();
    expect(result.failures).toEqual(["/bin/zsh: no environment in output (exit code 127)"]);
    expect(result.env.PATH).toContain("/opt/homebrew/bin");
    expect(result.env.PATH).toContain(`${HOME}/.local/bin`);
    expect(result.env.HOME).toBe(HOME);
  });

  it("treats a capture without PATH as a failure", async () => {
    const { run } = fakeRun({ "/bin/zsh": ok(captured({ HOME })) });
    expect((await resolveShellEnv(options(run))).source).toBe("fallback");
  });

  it("never puts environment values into the failure report", async () => {
    const { run } = fakeRun({
      "/bin/zsh": ok(`${START}SECRET=hunter2\0`),
    });
    const result = await resolveShellEnv(options(run));
    expect(JSON.stringify(result.failures)).not.toContain("hunter2");
  });
});
