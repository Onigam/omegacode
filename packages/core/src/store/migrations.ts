/**
 * Forward-only schema migrations. Each runs once, in its own transaction, and is recorded in
 * `schema_migrations`. Never edit a released migration: add a new one.
 */
import type { DatabaseSync } from "node:sqlite";

export interface Migration {
  /** Strictly increasing, starting at 1. */
  version: number;
  name: string;
  sql: string;
}

export const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: "initial schema",
    sql: `
      CREATE TABLE projects (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        path TEXT NOT NULL UNIQUE,
        created_at INTEGER NOT NULL,
        last_opened_at INTEGER NOT NULL
      ) STRICT;

      CREATE TABLE threads (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        provider TEXT NOT NULL,
        model TEXT,
        effort TEXT,
        permission_mode TEXT NOT NULL,
        status TEXT NOT NULL,
        unread INTEGER NOT NULL DEFAULT 0,
        cwd TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        archived_at INTEGER,
        -- Engine-private: the provider's opaque resume token and the next item position.
        resume_cursor TEXT,
        next_position INTEGER NOT NULL DEFAULT 0
      ) STRICT;
      CREATE INDEX threads_by_project ON threads(project_id);

      CREATE TABLE turns (
        id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
        status TEXT NOT NULL,
        started_at INTEGER NOT NULL,
        completed_at INTEGER,
        usage_json TEXT,
        error TEXT
      ) STRICT;
      CREATE INDEX turns_by_thread ON turns(thread_id, started_at);
      CREATE INDEX turns_running ON turns(status) WHERE status = 'running';

      CREATE TABLE items (
        id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
        turn_id TEXT REFERENCES turns(id) ON DELETE CASCADE,
        position INTEGER NOT NULL,
        kind TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        UNIQUE (thread_id, position)
      ) STRICT;
      CREATE INDEX items_by_turn ON items(turn_id);

      CREATE TABLE settings (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        json TEXT NOT NULL
      ) STRICT;
    `,
  },
];

function assertWellFormed(migrations: readonly Migration[]): void {
  migrations.forEach((migration, index) => {
    if (migration.version !== index + 1) {
      throw new Error(`Migration "${migration.name}" must have version ${index + 1}`);
    }
  });
}

/**
 * Applies every migration newer than what the database has. Returns the versions applied.
 * A database written by a newer build is refused instead of being guessed at: there is no
 * way down.
 */
export function migrate(
  db: DatabaseSync,
  now: number,
  migrations: readonly Migration[] = MIGRATIONS,
): number[] {
  assertWellFormed(migrations);
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at INTEGER NOT NULL
    ) STRICT;
  `);
  const row = db.prepare("SELECT max(version) AS version FROM schema_migrations").get();
  const current = typeof row?.version === "number" ? row.version : 0;
  if (current > migrations.length) {
    throw new Error(
      `The database is at schema version ${current}, newer than this build understands (${migrations.length}).`,
    );
  }

  const record = db.prepare(
    "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)",
  );
  const applied: number[] = [];
  for (const migration of migrations.slice(current)) {
    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec(migration.sql);
      record.run(migration.version, migration.name, now);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw new Error(`Migration ${migration.version} (${migration.name}) failed`, {
        cause: error,
      });
    }
    applied.push(migration.version);
  }
  return applied;
}
