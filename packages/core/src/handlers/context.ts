import type { AppInfo } from "@omegacode/contracts";
import type { EngineHost } from "../api.ts";
import type { Clock } from "../deps.ts";
import type { EventBus } from "../event-bus.ts";
import type { FileSearch } from "../files/file-search.ts";
import type { GitService } from "../git/git-service.ts";
import type { IdFactory } from "../ids.ts";
import type { Logger } from "../logger.ts";
import type { ProcessRunner } from "../process/process-runner.ts";
import type { ProviderRegistry } from "../providers/registry.ts";
import type { Store } from "../store/store.ts";
import type { TerminalService } from "../terminal/terminal-service.ts";
import type { ThreadManager } from "../threads/thread-manager.ts";
import type { ThreadWriter } from "../threads/thread-writer.ts";

/** Everything the RPC handlers work with. Built once by the engine. */
export interface HandlerContext {
  appInfo: AppInfo;
  host: EngineHost;
  /** The host environment for child processes. */
  env: Record<string, string>;
  store: Store;
  bus: EventBus;
  clock: Clock;
  ids: IdFactory;
  log: Logger;
  processRunner: ProcessRunner;
  providers: ProviderRegistry;
  threads: ThreadWriter;
  runtimes: ThreadManager;
  git: GitService;
  files: FileSearch;
  terminals: TerminalService;
}
