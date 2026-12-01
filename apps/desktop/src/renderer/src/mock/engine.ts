/**
 * An in-browser stand-in for the engine, implementing `OmegaBridge`. It keeps real state,
 * validates params against the `rpc` table and emits contract events with correct `seq`, so
 * the UI runs unchanged in `dev:ui`, in component tests and for screenshots. Nothing here
 * touches the network or the disk.
 */
import {
  type AppInfo,
  type ChangedFile,
  DEFAULT_SETTINGS,
  type GitStatus,
  type OmegaBridge,
  type PermissionMode,
  type Project,
  ProjectId,
  type ProviderInfo,
  type RpcEnvelope,
  type RpcErrorCode,
  type RpcHandlers,
  type RpcMethod,
  rpc,
  type Settings,
  type Thread,
  ThreadId,
  type ThreadSnapshot,
} from "@omegacode/contracts";
import type { ScriptStep } from "./script";
import { MockTerminals } from "./terminals";
import { MockThread, type MockTimers, type RuntimeHost } from "./thread-runtime";

export interface SeedTurn {
  user: string;
  script: ScriptStep[];
  /** How long ago the turn started. */
  ageMs: number;
}

export interface SeedThread {
  id: string;
  title: string;
  /** Age of the last activity, for threads whose turns do not say. */
  ageMs: number;
  mode?: PermissionMode;
  model?: string | null;
  unread?: boolean;
  turns?: SeedTurn[];
  /** What the mock agent does when the user sends a message here. */
  reply?: ScriptStep[];
}

export interface SeedProject {
  id: string;
  name: string;
  path: string;
  /** Null for a folder that is not a Git repository. */
  git: { branch: string; files: { file: ChangedFile; diff: string }[] } | null;
  files: string[];
  threads: SeedThread[];
}

export interface MockSeed {
  providers: ProviderInfo[];
  settings?: Partial<Settings>;
  projects: SeedProject[];
}

export interface MockOptions {
  now?: () => number;
  timers?: MockTimers;
  /** The reply for threads the seed gives none, and for threads created later. */
  defaultReply?: ScriptStep[];
}

export interface RecordedCall {
  method: string;
  params: unknown;
}

class MockRpcError extends Error {
  constructor(
    readonly code: RpcErrorCode,
    message: string,
  ) {
    super(message);
  }
}

const APP_INFO: AppInfo = {
  name: "Omega Code",
  version: "0.1.0",
  platform: "darwin",
  arch: "arm64",
  dataDir: "/Users/you/Library/Application Support/Omega Code",
  electronVersion: null,
};

const browserTimers: MockTimers = {
  set: (callback, ms) => setTimeout(callback, ms),
  // The handle is whatever `set` returned; only this module ever passes it back.
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export class MockEngine {
  /** Every RPC call received, for tests to assert on. */
  readonly calls: RecordedCall[] = [];
  /** Methods that fail with this message until cleared, for error-path tests and scenarios. */
  readonly failures = new Map<RpcMethod, string>();

  private settings: Settings;
  private providers: ProviderInfo[];
  private readonly projects = new Map<string, Project>();
  private readonly git = new Map<string, SeedProject["git"]>();
  private readonly files = new Map<string, string[]>();
  private readonly threads = new Map<string, MockThread>();
  private readonly listeners = new Set<(event: unknown) => void>();
  private readonly terminals: MockTerminals;
  private readonly host: RuntimeHost;
  private readonly defaultReply: ScriptStep[];
  private onScreen: string | null = null;
  private skew = 0;
  private counter = 0;
  private pickedFolders = 0;

  constructor(seed: MockSeed, options: MockOptions = {}) {
    const baseNow = options.now ?? Date.now;
    const timers = options.timers ?? browserTimers;
    this.defaultReply = options.defaultReply ?? [];
    this.settings = { ...DEFAULT_SETTINGS, ...seed.settings };
    this.providers = seed.providers;
    this.host = {
      now: () => baseNow() + this.skew,
      advance: (ms) => {
        this.skew += ms;
      },
      syncClock: () => {
        this.skew = 0;
      },
      timers,
      nextId: (prefix) => {
        this.counter += 1;
        return `${prefix}-${this.counter}`;
      },
      emit: (event) => this.emit(event),
      threadChanged: (thread) => this.emit({ type: "thread.upserted", thread }),
      isOnScreen: (threadId) => this.onScreen === threadId,
    };
    this.terminals = new MockTerminals(timers, (event) => this.emit(event));
    for (const project of seed.projects) this.seedProject(project);
  }

  readonly bridge: OmegaBridge = {
    invoke: (method, params) => this.invoke(method, params),
    onEvent: (listener) => {
      this.listeners.add(listener);
      return () => {
        this.listeners.delete(listener);
      };
    },
  };

  /** The engine's own view of a thread, for tests that compare it with the UI's cache. */
  snapshot(threadId: string): ThreadSnapshot {
    return structuredClone(this.requireThread(threadId).snapshot());
  }

  /** Stops every timer. Call when a test or a page is done with the engine. */
  dispose(): void {
    for (const thread of this.threads.values()) thread.dispose();
    this.terminals.dispose();
    this.listeners.clear();
  }

  // ── Seeding ────────────────────────────────────────────────────────────────

  private seedProject(seed: SeedProject): void {
    const now = this.host.now();
    const project: Project = {
      id: ProjectId.parse(seed.id),
      name: seed.name,
      path: seed.path,
      createdAt: now - 30 * 86_400_000 + this.projects.size,
      lastOpenedAt: now,
    };
    this.projects.set(project.id, project);
    this.git.set(project.id, seed.git);
    this.files.set(project.id, seed.files);
    for (const thread of seed.threads) this.seedThread(project, thread);
  }

  private seedThread(project: Project, seed: SeedThread): void {
    const now = this.host.now();
    const runtime = new MockThread(
      {
        id: ThreadId.parse(seed.id),
        projectId: project.id,
        title: seed.title,
        provider: "claude",
        model: seed.model ?? null,
        effort: null,
        permissionMode: seed.mode ?? "ask",
        status: "idle",
        unread: false,
        cwd: project.path,
        createdAt: now - seed.ageMs - 3_600_000,
        updatedAt: now - seed.ageMs,
        archivedAt: null,
      },
      seed.reply ?? this.defaultReply,
      this.host,
    );
    this.threads.set(seed.id, runtime);

    for (const turn of seed.turns ?? []) {
      // Rewind the clock to when the turn started and play it; a script that reaches its
      // `live` marker keeps going on timers after the clock is restored.
      this.skew = -turn.ageMs;
      runtime.send({ text: turn.user, attachments: [] }, turn.script, true);
      this.skew = 0;
    }
    // Seeding counted as activity; restore what the scenario asked for.
    if (!runtime.running) {
      runtime.thread = {
        ...runtime.thread,
        title: seed.title,
        unread: seed.unread ?? false,
        updatedAt: now - seed.ageMs,
      };
    } else {
      runtime.thread = { ...runtime.thread, title: seed.title, unread: false };
    }
  }

  // ── Transport ──────────────────────────────────────────────────────────────

  private emit(event: unknown): void {
    // Cloned like a real IPC message, so the UI can never share objects with the engine.
    for (const listener of [...this.listeners]) listener(structuredClone(event));
  }

  private async invoke(method: string, params: unknown): Promise<RpcEnvelope> {
    await Promise.resolve();
    this.calls.push({ method, params: structuredClone(params) });
    if (!isRpcMethod(method)) return failure("invalid_params", `Unknown method ${method}.`);
    const forced = this.failures.get(method);
    if (forced !== undefined) return failure("internal", forced);
    const parsed = rpc[method].params.safeParse(params);
    if (!parsed.success) return failure("invalid_params", `Invalid params for ${method}.`);
    try {
      // The handler table is typed per method; this dispatch erases the pairing, which the
      // parse above has just re-established at runtime.
      const handler = this.handlers[method] as (input: unknown) => unknown;
      const result = rpc[method].result.parse(await handler(parsed.data));
      return { ok: true, result: structuredClone(result) };
    } catch (error) {
      if (error instanceof MockRpcError) return failure(error.code, error.message);
      return failure("internal", error instanceof Error ? error.message : String(error));
    }
  }

  private requireThread(threadId: string): MockThread {
    const thread = this.threads.get(threadId);
    if (!thread) throw new MockRpcError("not_found", "This thread no longer exists.");
    return thread;
  }

  private requireProject(projectId: string): Project {
    const project = this.projects.get(projectId);
    if (!project) throw new MockRpcError("not_found", "This project no longer exists.");
    return project;
  }

  private gitStatus(threadId: string): GitStatus {
    const git = this.git.get(this.requireThread(threadId).thread.projectId);
    if (!git) return { isRepository: false, branch: null, files: [] };
    return { isRepository: true, branch: git.branch, files: git.files.map((entry) => entry.file) };
  }

  // ── Handlers ───────────────────────────────────────────────────────────────

  private readonly handlers: RpcHandlers = {
    "app.bootstrap": () => ({
      app: APP_INFO,
      settings: this.settings,
      projects: [...this.projects.values()],
      threads: [...this.threads.values()].map((runtime) => runtime.thread),
      providers: this.providers,
    }),
    "app.pickFolder": () => {
      this.pickedFolders += 1;
      return this.pickedFolders === 1
        ? "/Users/you/dev/checkout"
        : `/Users/you/dev/checkout-${this.pickedFolders}`;
    },
    "app.revealInFinder": () => null,
    "app.openInEditor": () => null,

    "settings.update": (changes) => {
      // `partial()` leaves absent keys undefined; only the keys that were sent are applied.
      const defined = Object.fromEntries(
        Object.entries(changes).filter(([, value]) => value !== undefined),
      );
      this.settings = { ...this.settings, ...defined };
      this.emit({ type: "settings.changed", settings: this.settings });
      return this.settings;
    },

    "providers.refresh": () => {
      this.emit({ type: "providers.changed", providers: this.providers });
      return this.providers;
    },

    "projects.add": ({ path }) => {
      const existing = [...this.projects.values()].find((project) => project.path === path);
      if (existing) return existing;
      const now = this.host.now();
      const project: Project = {
        id: ProjectId.parse(this.host.nextId("project")),
        name: path.split("/").filter(Boolean).at(-1) ?? path,
        path,
        createdAt: now,
        lastOpenedAt: now,
      };
      this.projects.set(project.id, project);
      this.git.set(project.id, { branch: "main", files: [] });
      this.files.set(project.id, ["README.md", "package.json", "src/index.ts"]);
      this.emit({ type: "project.upserted", project });
      return project;
    },
    "projects.rename": ({ projectId, name }) => {
      const project = { ...this.requireProject(projectId), name };
      this.projects.set(projectId, project);
      this.emit({ type: "project.upserted", project });
      return project;
    },
    "projects.remove": ({ projectId }) => {
      this.requireProject(projectId);
      for (const [threadId, runtime] of this.threads) {
        if (runtime.thread.projectId !== projectId) continue;
        runtime.dispose();
        this.threads.delete(threadId);
        this.emit({ type: "thread.removed", threadId });
      }
      this.projects.delete(projectId);
      this.emit({ type: "project.removed", projectId });
      return null;
    },

    "threads.create": (params) => {
      const project = this.requireProject(params.projectId);
      const now = this.host.now();
      const thread: Thread = {
        id: ThreadId.parse(this.host.nextId("thread")),
        projectId: project.id,
        title: "New thread",
        provider: params.provider ?? this.settings.defaultProvider,
        model: params.model ?? null,
        effort: params.effort ?? null,
        permissionMode: params.permissionMode ?? this.settings.defaultPermissionMode,
        status: "idle",
        unread: false,
        cwd: project.path,
        createdAt: now,
        updatedAt: now,
        archivedAt: null,
      };
      this.threads.set(thread.id, new MockThread(thread, this.defaultReply, this.host));
      this.emit({ type: "thread.upserted", thread });
      return thread;
    },
    "threads.open": ({ threadId }) => {
      const runtime = this.requireThread(threadId);
      this.onScreen = threadId;
      if (runtime.thread.unread) runtime.patch({ unread: false });
      return runtime.snapshot();
    },
    "threads.update": ({ threadId, archived, ...changes }) => {
      const runtime = this.requireThread(threadId);
      const defined = Object.fromEntries(
        Object.entries(changes).filter(([, value]) => value !== undefined),
      );
      runtime.patch({
        ...defined,
        ...(archived === undefined ? {} : { archivedAt: archived ? this.host.now() : null }),
      });
      return runtime.thread;
    },
    "threads.remove": ({ threadId }) => {
      this.requireThread(threadId).dispose();
      this.threads.delete(threadId);
      this.emit({ type: "thread.removed", threadId });
      return null;
    },

    "turns.send": ({ threadId, text, attachments }) => {
      const runtime = this.requireThread(threadId);
      const provider = this.providers.find((candidate) => candidate.id === runtime.thread.provider);
      if (!provider?.available) {
        throw new MockRpcError("provider_unavailable", provider?.problem ?? "No agent available.");
      }
      runtime.send({ text, attachments });
      return null;
    },
    "turns.interrupt": ({ threadId }) => {
      this.requireThread(threadId).interrupt();
      return null;
    },

    "requests.respond": ({ requestId, response }) => {
      for (const runtime of this.threads.values()) {
        if (runtime.respond(requestId, response)) return null;
      }
      throw new MockRpcError("not_found", "This request is no longer open.");
    },

    "git.status": ({ threadId }) => this.gitStatus(threadId),
    "git.diff": ({ threadId, path }) => {
      const git = this.git.get(this.requireThread(threadId).thread.projectId);
      if (!git) return "";
      return git.files
        .filter((entry) => path === undefined || entry.file.path === path)
        .map((entry) => entry.diff)
        .join("\n");
    },

    "files.search": ({ threadId, query, limit }) => {
      const files = this.files.get(this.requireThread(threadId).thread.projectId) ?? [];
      const needle = query.toLowerCase();
      return files.filter((file) => isSubsequence(needle, file.toLowerCase())).slice(0, limit);
    },

    "terminal.open": ({ threadId }) => {
      const { thread } = this.requireThread(threadId);
      return { terminalId: this.terminals.open(this.host.nextId("terminal"), thread.cwd) };
    },
    "terminal.write": ({ terminalId, data }) => {
      this.terminals.write(terminalId, data);
      return null;
    },
    "terminal.resize": () => null,
    "terminal.close": ({ terminalId }) => {
      this.terminals.close(terminalId);
      return null;
    },
  };
}

function isRpcMethod(method: string): method is RpcMethod {
  return Object.hasOwn(rpc, method);
}

function failure(code: RpcErrorCode, message: string): RpcEnvelope {
  return { ok: false, error: { code, message } };
}

/** The loosest useful fuzzy match: the query's characters appear in order. */
function isSubsequence(needle: string, haystack: string): boolean {
  let index = 0;
  for (const character of haystack) {
    if (character === needle[index]) index += 1;
    if (index === needle.length) return true;
  }
  return needle.length === 0;
}
