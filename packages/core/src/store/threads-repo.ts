import type { DatabaseSync, SQLOutputValue } from "node:sqlite";
import { type ProjectId, Thread, type ThreadId } from "@omegacode/contracts";

export interface ThreadsRepo {
  /** Every thread, archived ones included, oldest first. */
  list(): Thread[];
  listByProject(projectId: ProjectId): Thread[];
  /** Threads whose stored status says a turn is in progress. */
  listInProgress(): Thread[];
  get(id: ThreadId): Thread | null;
  insert(thread: Thread): void;
  update(thread: Thread): void;
  /** Deletes the thread and, by cascade, its turns and items. */
  remove(id: ThreadId): void;
  /** Reserves the next timeline position of the thread. Positions are never reused. */
  takePosition(id: ThreadId): number;
  getResumeCursor(id: ThreadId): string | null;
  setResumeCursor(id: ThreadId, cursor: string | null): void;
}

type Row = Record<string, SQLOutputValue>;

function toThread(row: Row): Thread {
  return Thread.parse({
    id: row.id,
    projectId: row.project_id,
    title: row.title,
    provider: row.provider,
    model: row.model,
    effort: row.effort,
    permissionMode: row.permission_mode,
    status: row.status,
    unread: row.unread === 1,
    cwd: row.cwd,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    archivedAt: row.archived_at,
  });
}

export function createThreadsRepo(db: DatabaseSync): ThreadsRepo {
  const columns =
    "id, project_id, title, provider, model, effort, permission_mode, status, unread, cwd, created_at, updated_at, archived_at";
  const list = db.prepare(`SELECT ${columns} FROM threads ORDER BY created_at, rowid`);
  const listByProject = db.prepare(
    `SELECT ${columns} FROM threads WHERE project_id = ? ORDER BY created_at, rowid`,
  );
  const listInProgress = db.prepare(
    `SELECT ${columns} FROM threads WHERE status IN ('running', 'awaiting_input')`,
  );
  const get = db.prepare(`SELECT ${columns} FROM threads WHERE id = ?`);
  const insert = db.prepare(
    `INSERT INTO threads (${columns}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const update = db.prepare(
    `UPDATE threads SET title = ?, model = ?, effort = ?, permission_mode = ?, status = ?,
       unread = ?, cwd = ?, updated_at = ?, archived_at = ? WHERE id = ?`,
  );
  const remove = db.prepare("DELETE FROM threads WHERE id = ?");
  const takePosition = db.prepare(
    "UPDATE threads SET next_position = next_position + 1 WHERE id = ? RETURNING next_position",
  );
  const getCursor = db.prepare("SELECT resume_cursor FROM threads WHERE id = ?");
  const setCursor = db.prepare("UPDATE threads SET resume_cursor = ? WHERE id = ?");

  return {
    list: () => list.all().map(toThread),
    listByProject: (projectId) => listByProject.all(projectId).map(toThread),
    listInProgress: () => listInProgress.all().map(toThread),
    get(id) {
      const row = get.get(id);
      return row ? toThread(row) : null;
    },
    insert(thread) {
      insert.run(
        thread.id,
        thread.projectId,
        thread.title,
        thread.provider,
        thread.model,
        thread.effort,
        thread.permissionMode,
        thread.status,
        thread.unread ? 1 : 0,
        thread.cwd,
        thread.createdAt,
        thread.updatedAt,
        thread.archivedAt,
      );
    },
    update(thread) {
      update.run(
        thread.title,
        thread.model,
        thread.effort,
        thread.permissionMode,
        thread.status,
        thread.unread ? 1 : 0,
        thread.cwd,
        thread.updatedAt,
        thread.archivedAt,
        thread.id,
      );
    },
    remove(id) {
      remove.run(id);
    },
    takePosition(id) {
      const row = takePosition.get(id);
      if (typeof row?.next_position !== "number") {
        throw new Error(`Cannot reserve a position: thread ${id} does not exist`);
      }
      return row.next_position - 1;
    },
    getResumeCursor(id) {
      const value = getCursor.get(id)?.resume_cursor;
      return typeof value === "string" ? value : null;
    },
    setResumeCursor(id, cursor) {
      setCursor.run(cursor, id);
    },
  };
}
