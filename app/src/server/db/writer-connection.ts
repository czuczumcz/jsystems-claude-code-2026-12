// The WRITER connection to app.db (ADR-003 §3.2, D-003-3). Importing this module is restricted by ESLint to
// case-repository*, analytics-log*, migrate* and connections.ts. Everything else reads through the reader.
import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { runMigrations } from "./migrate";
import { APP_DB_FILE } from "./paths";

type Store = Map<string, DatabaseSync>;
const globalKey = Symbol.for("decision-copilot.db.writers");
// Survives Next.js dev module reloads; one connection per data dir and process.
const writers: Store = ((globalThis as Record<symbol, unknown>)[globalKey] ??= new Map()) as Store;

/** Default location of the SQL migrations: `<app root>/db/migrations` (Next.js and Vitest run with cwd = app/). */
export function defaultMigrationsDir(): string {
  return path.resolve(process.cwd(), "db", "migrations");
}

/** Opens (once per data dir) app.db read-write: WAL, foreign keys, busy timeout, pending migrations applied. */
export function openWriter(dataDir: string, opts: { migrationsDir?: string } = {}): DatabaseSync {
  const key = path.resolve(dataDir);
  const existing = writers.get(key);
  if (existing?.isOpen) return existing;
  mkdirSync(key, { recursive: true });
  const db = new DatabaseSync(path.join(key, APP_DB_FILE));
  try {
    db.exec("PRAGMA journal_mode = WAL");
    db.exec("PRAGMA foreign_keys = ON");
    db.exec("PRAGMA busy_timeout = 5000");
    runMigrations(db, opts.migrationsDir ?? defaultMigrationsDir());
  } catch (err) {
    db.close();
    throw err;
  }
  writers.set(key, db);
  return db;
}

/** Closes the writer of one data dir, or all writers. */
export function closeWriter(dataDir?: string): void {
  const keys = dataDir === undefined ? [...writers.keys()] : [path.resolve(dataDir)];
  for (const key of keys) {
    const db = writers.get(key);
    if (db?.isOpen) db.close();
    writers.delete(key);
  }
}

/** Runs `fn` in a BEGIN IMMEDIATE transaction; commits on return, rolls back on throw. */
export function runInTransaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (err) {
    if (db.isTransaction) db.exec("ROLLBACK");
    throw err;
  }
}
