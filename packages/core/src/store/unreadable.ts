/**
 * Rows are validated when read, one at a time. A row that fails (written by a newer build,
 * hand-edited, damaged) is reported and left out or replaced; it is never rewritten, and it
 * never takes the rows around it down with it.
 */
import type { SQLOutputValue } from "node:sqlite";
import type { Logger } from "../logger.ts";

export type Row = Record<string, SQLOutputValue>;

/** Reports a row by id, once: the same lists are read again for every snapshot. */
export type ReportUnreadable = (row: Row) => void;

export function createUnreadableReport(log: Logger, table: string): ReportUnreadable {
  const reported = new Set<unknown>();
  return (row) => {
    if (reported.has(row.id)) return;
    reported.add(row.id);
    // The id only: a row's content may be conversation text.
    log.warn("unreadable row skipped", { table, id: row.id });
  };
}

/** The rows that parse, in order. `parse` returns null for one that does not. */
export function readable<T>(rows: readonly Row[], parse: (row: Row) => T | null): T[] {
  const result: T[] = [];
  for (const row of rows) {
    const parsed = parse(row);
    if (parsed !== null) result.push(parsed);
  }
  return result;
}
