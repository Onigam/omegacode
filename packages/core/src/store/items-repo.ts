import type { DatabaseSync, SQLOutputValue } from "node:sqlite";
import { type ItemId, type ThreadId, TimelineItem } from "@omegacode/contracts";

export interface ItemsRepo {
  /** In timeline order. */
  listByThread(threadId: ThreadId): TimelineItem[];
  /** Items still marked as streaming text or as a running tool call. */
  listUnsettled(threadId: ThreadId): TimelineItem[];
  get(id: ItemId): TimelineItem | null;
  insert(item: TimelineItem): void;
  /** Replaces the stored item. Identity, thread, turn and position never change. */
  update(item: TimelineItem): void;
}

type Row = Record<string, SQLOutputValue>;

/** The payload column is the validated item; the other columns only exist to be indexed. */
function toItem(row: Row): TimelineItem {
  if (typeof row.payload_json !== "string") throw new Error("items.payload_json is not text");
  return TimelineItem.parse(JSON.parse(row.payload_json));
}

export function createItemsRepo(db: DatabaseSync): ItemsRepo {
  const listByThread = db.prepare(
    "SELECT payload_json FROM items WHERE thread_id = ? ORDER BY position",
  );
  const listUnsettled = db.prepare(
    `SELECT payload_json FROM items
       WHERE thread_id = ?
         AND kind IN ('assistant_message', 'reasoning', 'tool_call')
         AND (json_extract(payload_json, '$.streaming') = 1
           OR json_extract(payload_json, '$.status') = 'running')
       ORDER BY position`,
  );
  const get = db.prepare("SELECT payload_json FROM items WHERE id = ?");
  const insert = db.prepare(
    "INSERT INTO items (id, thread_id, turn_id, position, kind, payload_json) VALUES (?, ?, ?, ?, ?, ?)",
  );
  const update = db.prepare("UPDATE items SET payload_json = ? WHERE id = ?");

  return {
    listByThread: (threadId) => listByThread.all(threadId).map(toItem),
    listUnsettled: (threadId) => listUnsettled.all(threadId).map(toItem),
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
