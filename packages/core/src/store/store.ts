/**
 * The persistence boundary. All SQL lives in this directory; the rest of the engine sees
 * repositories that take and return domain objects.
 */
import type { Clock } from "../deps.ts";
import { systemClock } from "../deps.ts";
import type { Logger } from "../logger.ts";
import { silentLogger } from "../logger.ts";
import { openDatabase } from "./database.ts";
import { createItemsRepo, type ItemsRepo } from "./items-repo.ts";
import { migrate } from "./migrations.ts";
import { createProjectsRepo, type ProjectsRepo } from "./projects-repo.ts";
import { createSettingsRepo, type SettingsRepo } from "./settings-repo.ts";
import { createThreadsRepo, type ThreadsRepo } from "./threads-repo.ts";
import { createTurnsRepo, type TurnsRepo } from "./turns-repo.ts";

export interface Store {
  readonly projects: ProjectsRepo;
  readonly threads: ThreadsRepo;
  readonly turns: TurnsRepo;
  readonly items: ItemsRepo;
  readonly settings: SettingsRepo;
  /** Runs `work` atomically. Nested calls join the outer transaction. */
  transaction<T>(work: () => T): T;
  /** Idempotent. */
  close(): void;
}

export interface OpenStoreOptions {
  /** A file path, or `:memory:`. */
  path: string;
  clock?: Clock;
  log?: Logger;
}

export function openStore(options: OpenStoreOptions): Store {
  const log = options.log ?? silentLogger;
  const clock = options.clock ?? systemClock;
  const database = openDatabase(options.path);
  try {
    const applied = migrate(database.db, clock.now());
    if (applied.length > 0) log.info("database migrated", { applied });
  } catch (error) {
    database.close();
    throw error;
  }
  return {
    projects: createProjectsRepo(database.db, log),
    threads: createThreadsRepo(database.db, log),
    turns: createTurnsRepo(database.db, log),
    items: createItemsRepo(database.db, log),
    settings: createSettingsRepo(database.db, log),
    transaction: (work) => database.transaction(work),
    close: () => database.close(),
  };
}
