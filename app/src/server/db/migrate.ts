// Minimal migration runner (ADR-003 §3.4, D-003-4). Dependency-free on purpose: `scripts/db-migrate.mjs` imports
// this file directly with Node's type stripping, so no `@/` aliases and no `server-only` here.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";

export class MigrationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MigrationError";
  }
}

export interface MigrationFile {
  version: number;
  name: string;
  sql: string;
  checksum: string;
}

/** SHA-256 of the file text with line endings normalised, so a CRLF checkout does not look like an edit. */
export function migrationChecksum(sql: string): string {
  return createHash("sha256").update(sql.replace(/\r\n/g, "\n")).digest("hex");
}

export function readMigrationFiles(dir: string): MigrationFile[] {
  const files = readdirSync(dir)
    .filter((f) => /^\d{4}_.+\.sql$/.test(f))
    .sort();
  const out: MigrationFile[] = files.map((f) => {
    const sql = readFileSync(path.join(dir, f), "utf8");
    return { version: Number.parseInt(f.slice(0, 4), 10), name: f, sql, checksum: migrationChecksum(sql) };
  });
  const seen = new Set<number>();
  for (const m of out) {
    if (seen.has(m.version)) throw new MigrationError(`Duplicate migration version ${m.version}`);
    seen.add(m.version);
  }
  return out;
}

export interface MigrationResult {
  applied: string[];
  total: number;
}

/**
 * Applies pending files in order, each in its own transaction. An applied file whose checksum changed, a missing
 * applied file or a new file numbered below the highest applied version stops the run (migrations are append-only).
 */
export function runMigrations(db: DatabaseSync, dir: string): MigrationResult {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version    INTEGER PRIMARY KEY,
    name       TEXT NOT NULL,
    checksum   TEXT NOT NULL,
    applied_at TEXT NOT NULL
  )`);
  const files = readMigrationFiles(dir);
  const appliedRows = db
    .prepare("SELECT version, name, checksum FROM schema_migrations ORDER BY version")
    .all() as unknown as { version: number; name: string; checksum: string }[];
  const applied = new Map(appliedRows.map((r) => [r.version, r]));
  const byVersion = new Map(files.map((f) => [f.version, f]));

  for (const row of appliedRows) {
    const file = byVersion.get(row.version);
    if (!file) throw new MigrationError(`Applied migration ${row.name} is missing from ${dir}`);
    if (file.checksum !== row.checksum) {
      throw new MigrationError(
        `Checksum mismatch for applied migration ${row.name}: migrations are append-only, add a new file instead of editing it`,
      );
    }
  }
  const maxApplied = appliedRows.reduce((m, r) => Math.max(m, r.version), 0);

  const done: string[] = [];
  for (const file of files) {
    if (applied.has(file.version)) continue;
    if (file.version < maxApplied) {
      throw new MigrationError(`Migration ${file.name} is numbered below the highest applied version ${maxApplied}`);
    }
    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec(file.sql);
      db.prepare("INSERT INTO schema_migrations (version, name, checksum, applied_at) VALUES (?, ?, ?, ?)").run(
        file.version,
        file.name,
        file.checksum,
        new Date().toISOString(),
      );
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw new MigrationError(`Migration ${file.name} failed: ${err instanceof Error ? err.message : String(err)}`);
    }
    done.push(file.name);
  }
  return { applied: done, total: files.length };
}
