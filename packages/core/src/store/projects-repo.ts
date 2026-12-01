import type { DatabaseSync, SQLOutputValue } from "node:sqlite";
import { Project, type ProjectId } from "@omegacode/contracts";

export interface ProjectsRepo {
  list(): Project[];
  get(id: ProjectId): Project | null;
  findByPath(path: string): Project | null;
  insert(project: Project): void;
  update(project: Project): void;
  /** Deletes the project and, by cascade, its threads, turns and items. */
  remove(id: ProjectId): void;
}

type Row = Record<string, SQLOutputValue>;

function toProject(row: Row): Project {
  return Project.parse({
    id: row.id,
    name: row.name,
    path: row.path,
    createdAt: row.created_at,
    lastOpenedAt: row.last_opened_at,
  });
}

export function createProjectsRepo(db: DatabaseSync): ProjectsRepo {
  const columns = "id, name, path, created_at, last_opened_at";
  const list = db.prepare(`SELECT ${columns} FROM projects ORDER BY created_at, rowid`);
  const get = db.prepare(`SELECT ${columns} FROM projects WHERE id = ?`);
  const findByPath = db.prepare(`SELECT ${columns} FROM projects WHERE path = ?`);
  const insert = db.prepare(
    "INSERT INTO projects (id, name, path, created_at, last_opened_at) VALUES (?, ?, ?, ?, ?)",
  );
  const update = db.prepare(
    "UPDATE projects SET name = ?, path = ?, last_opened_at = ? WHERE id = ?",
  );
  const remove = db.prepare("DELETE FROM projects WHERE id = ?");

  return {
    list: () => list.all().map(toProject),
    get(id) {
      const row = get.get(id);
      return row ? toProject(row) : null;
    },
    findByPath(path) {
      const row = findByPath.get(path);
      return row ? toProject(row) : null;
    },
    insert(project) {
      insert.run(project.id, project.name, project.path, project.createdAt, project.lastOpenedAt);
    },
    update(project) {
      update.run(project.name, project.path, project.lastOpenedAt, project.id);
    },
    remove(id) {
      remove.run(id);
    },
  };
}
