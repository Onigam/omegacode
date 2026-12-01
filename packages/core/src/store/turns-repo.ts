import type { DatabaseSync } from "node:sqlite";
import { type ThreadId, TokenUsage, Turn, type TurnId } from "@omegacode/contracts";
import type { Logger } from "../logger.ts";
import { createUnreadableReport, type Row, readable } from "./unreadable.ts";

export interface TurnsRepo {
  /** Oldest first. A row that cannot be read is left out, here and in the reads below. */
  listByThread(threadId: ThreadId): Turn[];
  countByThread(threadId: ThreadId): number;
  /** Turns whose stored status is `running`, across all threads. */
  listRunning(): Turn[];
  get(id: TurnId): Turn | null;
  insert(turn: Turn): void;
  update(turn: Turn): void;
}

/** Usage is a detail of a turn: unreadable usage costs the numbers, not the turn. */
function toUsage(json: unknown): TokenUsage | null {
  if (typeof json !== "string") return null;
  try {
    const parsed = TokenUsage.safeParse(JSON.parse(json));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function toTurn(row: Row): Turn | null {
  const parsed = Turn.safeParse({
    id: row.id,
    threadId: row.thread_id,
    status: row.status,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    usage: toUsage(row.usage_json),
    error: row.error,
  });
  return parsed.success ? parsed.data : null;
}

export function createTurnsRepo(db: DatabaseSync, log: Logger): TurnsRepo {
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

  const report = createUnreadableReport(log, "turns");
  const read = (row: Row): Turn | null => {
    const turn = toTurn(row);
    if (turn === null) report(row);
    return turn;
  };

  return {
    listByThread: (threadId) => readable(listByThread.all(threadId), read),
    countByThread(threadId) {
      const n = countByThread.get(threadId)?.n;
      return typeof n === "number" ? n : 0;
    },
    listRunning: () => readable(listRunning.all(), read),
    get(id) {
      const row = get.get(id);
      return row ? read(row) : null;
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
