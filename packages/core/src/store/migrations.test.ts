import { DatabaseSync } from "node:sqlite";
import { describe, expect, test } from "vitest";
import { MIGRATIONS, type Migration, migrate } from "./migrations.ts";

const first: Migration = { version: 1, name: "one", sql: "CREATE TABLE a (x INTEGER) STRICT;" };
const second: Migration = { version: 2, name: "two", sql: "CREATE TABLE b (y TEXT) STRICT;" };

function tables(db: DatabaseSync): string[] {
  return db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
    .all()
    .map((row) => String(row.name));
}

function versions(db: DatabaseSync): number[] {
  return db
    .prepare("SELECT version FROM schema_migrations ORDER BY version")
    .all()
    .map((row) => Number(row.version));
}

describe("migrate", () => {
  test("applies every migration to a new database and records each", () => {
    const db = new DatabaseSync(":memory:");
    expect(migrate(db, 1000, [first, second])).toEqual([1, 2]);
    expect(tables(db)).toEqual(["a", "b", "schema_migrations"]);
    expect(versions(db)).toEqual([1, 2]);
  });

  test("running again changes nothing", () => {
    const db = new DatabaseSync(":memory:");
    migrate(db, 1000, [first, second]);
    expect(migrate(db, 2000, [first, second])).toEqual([]);
    expect(versions(db)).toEqual([1, 2]);
    const row = db.prepare("SELECT applied_at FROM schema_migrations WHERE version = 1").get();
    expect(row?.applied_at).toBe(1000);
  });

  test("applies only what is new", () => {
    const db = new DatabaseSync(":memory:");
    migrate(db, 1000, [first]);
    db.exec("INSERT INTO a VALUES (7)");
    expect(migrate(db, 2000, [first, second])).toEqual([2]);
    expect(db.prepare("SELECT x FROM a").get()?.x).toBe(7);
  });

  test("a failing migration is rolled back whole and not recorded", () => {
    const db = new DatabaseSync(":memory:");
    const broken: Migration = {
      version: 2,
      name: "broken",
      sql: "CREATE TABLE b (y TEXT) STRICT; CREATE TABLE a (dup INTEGER) STRICT;",
    };
    expect(() => migrate(db, 1000, [first, broken])).toThrow(/Migration 2 \(broken\) failed/);
    expect(tables(db)).toEqual(["a", "schema_migrations"]);
    expect(versions(db)).toEqual([1]);
    // The fixed build can carry on from where the database is.
    expect(migrate(db, 2000, [first, second])).toEqual([2]);
  });

  test("refuses a database written by a newer build", () => {
    const db = new DatabaseSync(":memory:");
    migrate(db, 1000, [first, second]);
    expect(() => migrate(db, 2000, [first])).toThrow(/newer than this build/);
  });

  test("rejects a migration list whose versions are not 1, 2, 3…", () => {
    const db = new DatabaseSync(":memory:");
    expect(() => migrate(db, 1000, [second])).toThrow(/must have version 1/);
  });

  test("the real migrations apply cleanly and are numbered in order", () => {
    const db = new DatabaseSync(":memory:");
    expect(migrate(db, 1000)).toEqual(MIGRATIONS.map((migration) => migration.version));
    expect(tables(db)).toEqual(
      expect.arrayContaining(["items", "projects", "settings", "threads", "turns"]),
    );
  });
});
