/**
 * Public surface of the engine. The desktop shell depends on this file only; everything
 * else in `core` is an implementation detail.
 */
import type { AppInfo, EngineEvent, RpcHandlers } from "@omegacode/contracts";
import type { Logger } from "./logger.ts";

/**
 * Capabilities only the host application can provide (native dialogs, the desktop).
 * The engine calls these; it never imports Electron.
 */
export interface EngineHost {
  /** Shows the native folder picker. Resolves to null when cancelled. */
  pickFolder(): Promise<string | null>;
  revealInFinder(path: string): Promise<void>;
}

export interface EngineOptions {
  /** Directory for the database and logs. Created if missing. */
  dataDir: string;
  appInfo: AppInfo;
  host: EngineHost;
  /**
   * Environment for child processes (agent CLIs, git, terminals). The shell resolves the
   * user's login-shell environment first, because apps launched from Finder get a bare PATH.
   */
  env: Record<string, string>;
  /** Where engine diagnostics go. Defaults to discarding them. */
  log?: Logger;
}

export interface Engine {
  /** One handler per entry of the `rpc` table. Params arrive already validated. */
  readonly handlers: RpcHandlers;
  /** Subscribes to every engine event. Returns an unsubscribe function. */
  subscribe(listener: (event: EngineEvent) => void): () => void;
  /** Stops agent sessions and terminals, then closes the database. Safe to call twice. */
  dispose(): Promise<void>;
}

export type CreateEngine = (options: EngineOptions) => Promise<Engine>;
