import type { DatabaseSync, SQLOutputValue } from "node:sqlite";
import { type ThreadId, Turn, type TurnId } from "@omegacode/contracts";

export interface TurnsRepo {
  /** Oldest first. */
  listByThread(threadId: ThreadId): Turn[];
  countByThread(threadId: ThreadId): number;
  /** Turns whose stored status is `running`, across all threads. */
  listRunning(): Turn[];
  get(id: TurnId): Turn | null;
  insert(turn: Turn): void;
  update(turn: Turn): void;
}

type Row = Record<string, SQLOutputValue>;

function toTurn(row: Row): Turn {
  return Turn.parse({
    id: row.id,
    threadId: row.thread_id,
    status: row.status,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    usage: typeof row.usage_json === "string" ? JSON.parse(row.usage_json) : null,
    error: row.error,
  });
}

export function createTurnsRepo(db: DatabaseSync): TurnsRepo {
  const columns = "id, thread_id, status, started_at, completed_at, usage_json, error";
  const listByThread = db.prepare(
    `SELECT ${columns} FROM turns WHERE thread_id = ? ORDER BY started_at, rowid`,
  );
  const countByThread = db.prepare("SELECT count(*) AS n FROM turns WHERE thread_id = ?");
  const listRunning = db.prepare(`SELECT ${columns} FROM turns WHERE status = 'running'`);
  const get = db.prepare(`SELECT ${columns} FROM turns WHERE id = ?`);
  const insert = db.prepare(`INSERT INTO turns (${columns}) VALUES (?, ?, ?, ?, ?, ?, ?)`);
  const update = db.prepare(
    "UPDATE turns SET status = ?, completed_at = ?, usage_json = ?, error = ? WHERE id = ?",
  );
  const usageJson = (turn: Turn) => (turn.usage ? JSON.stringify(turn.usage) : null);

  return {
    listByThread: (threadId) => listByThread.all(threadId).map(toTurn),
    countByThread(threadId) {
      const n = countByThread.get(threadId)?.n;
      return typeof n === "number" ? n : 0;
    },
    listRunning: () => listRunning.all().map(toTurn),
    get(id) {
      const row = get.get(id);
      return row ? toTurn(row) : null;
    },
    insert(turn) {
      insert.run(
        turn.id,
        turn.threadId,
        turn.status,
        turn.startedAt,
        turn.completedAt,
        usageJson(turn),
        turn.error,
      );
    },
    update(turn) {
      update.run(turn.status, turn.completedAt, usageJson(turn), turn.error, turn.id);
    },
  };
}
