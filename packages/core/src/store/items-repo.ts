import type { DatabaseSync } from "node:sqlite";
import {
  type ItemId,
  NoticeItem,
  type ThreadId,
  TimelineItem,
  Timestamp,
} from "@omegacode/contracts";
import type { Logger } from "../logger.ts";
import { createUnreadableReport, type Row, readable } from "./unreadable.ts";

export interface ItemsRepo {
  /**
   * In timeline order. An item that cannot be read is replaced by a notice saying so, in its
   * position: one bad row must not make the thread unreadable.
   */
  listByThread(threadId: ThreadId): TimelineItem[];
  /** Items still marked as streaming text or as a running tool call. Unreadable ones are left out. */
  listUnsettled(threadId: ThreadId): TimelineItem[];
  /** Null for an unknown id, and for an item that cannot be read. */
  get(id: ItemId): TimelineItem | null;
  insert(item: TimelineItem): void;
  /** Replaces the stored item. Identity, thread, turn and position never change. */
  update(item: TimelineItem): void;
}

export const UNREADABLE_ITEM_TEXT = "This step could not be displayed.";

function parseJson(text: unknown): unknown {
  if (typeof text !== "string") return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** The payload column is the validated item; the other columns only exist to be indexed. */
function toItem(row: Row): TimelineItem | null {
  const parsed = TimelineItem.safeParse(parseJson(row.payload_json));
  return parsed.success ? parsed.data : null;
}

/** Stands in for an unreadable item, built from the row's indexed columns. */
function placeholder(row: Row): TimelineItem | null {
  const payload = parseJson(row.payload_json);
  const createdAt = Timestamp.safeParse(
    typeof payload === "object" && payload !== null && "createdAt" in payload
      ? payload.createdAt
      : undefined,
  );
  const notice = NoticeItem.safeParse({
    id: row.id,
    threadId: row.thread_id,
    turnId: row.turn_id,
    position: row.position,
    createdAt: createdAt.success ? createdAt.data : 0,
    kind: "notice",
    level: "warning",
    code: "generic",
    text: UNREADABLE_ITEM_TEXT,
  });
  return notice.success ? notice.data : null;
}

export function createItemsRepo(db: DatabaseSync, log: Logger): ItemsRepo {
  const columns = "id, thread_id, turn_id, position, payload_json";
  const listByThread = db.prepare(
    `SELECT ${columns} FROM items WHERE thread_id = ? ORDER BY position`,
  );
  // `json_valid` first: `json_extract` raises on a payload that is not JSON, and that would
  // fail the whole query — at start-up, where this is used to recover interrupted work.
  const listUnsettled = db.prepare(
    `SELECT ${columns} FROM items
       WHERE thread_id = ?
         AND kind IN ('assistant_message', 'reasoning', 'tool_call')
         AND json_valid(payload_json)
         AND (json_extract(payload_json, '$.streaming') = 1
           OR json_extract(payload_json, '$.status') = 'running')
       ORDER BY position`,
  );
  const get = db.prepare(`SELECT ${columns} FROM items WHERE id = ?`);
  const insert = db.prepare(
    "INSERT INTO items (id, thread_id, turn_id, position, kind, payload_json) VALUES (?, ?, ?, ?, ?, ?)",
  );
  const update = db.prepare("UPDATE items SET payload_json = ? WHERE id = ?");
  const report = createUnreadableReport(log, "items");

  return {
    listByThread: (threadId) =>
      readable(listByThread.all(threadId), (row) => {
        const item = toItem(row);
        if (item !== null) return item;
        report(row);
        return placeholder(row);
      }),
    listUnsettled: (threadId) => readable(listUnsettled.all(threadId), toItem),
    get(id) {
      const row = get.get(id);
      return row ? toItem(row) : null;
    },
    insert(item) {
      insert.run(
        item.id,
        item.threadId,
        item.turnId,
        item.position,
        item.kind,
        JSON.stringify(item),
      );
    },
    update(item) {
      update.run(JSON.stringify(item), item.id);
    },
  };
}
