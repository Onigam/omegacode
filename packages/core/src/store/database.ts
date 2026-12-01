import { DatabaseSync } from "node:sqlite";

export interface Database {
  readonly db: DatabaseSync;
  /** Runs `work` atomically. Nested calls join the outer transaction. */
  transaction<T>(work: () => T): T;
  close(): void;
}

/**
 * WAL keeps readers and the single writer out of each other's way and makes commits cheap;
 * NORMAL is the durability level SQLite recommends with WAL (a power cut can lose the last
 * commits, never corrupt the file). Foreign keys are off by default in SQLite and the schema
 * relies on cascades.
 */
const PRAGMAS = [
  "PRAGMA journal_mode = WAL",
  "PRAGMA synchronous = NORMAL",
  "PRAGMA foreign_keys = ON",
  "PRAGMA busy_timeout = 5000",
  "PRAGMA temp_store = MEMORY",
];

export function openDatabase(path: string): Database {
  const db = new DatabaseSync(path);
  for (const pragma of PRAGMAS) db.exec(pragma);

  let depth = 0;
  let closed = false;
  return {
    db,
    transaction(work) {
      if (depth > 0) return work();
      db.exec("BEGIN IMMEDIATE");
      depth += 1;
      try {
        const result = work();
        db.exec("COMMIT");
        return result;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      } finally {
        depth -= 1;
      }
    },
    close() {
      if (closed) return;
      closed = true;
      db.close();
    },
  };
}
