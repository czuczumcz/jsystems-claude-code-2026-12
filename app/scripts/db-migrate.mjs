// npm run db:migrate (ADR-003 §3.4): applies pending app/db/migrations/*.sql to DATA_DIR/app.db.
// Imports the TypeScript runner directly (Node strips types; migrate.ts has no aliases).
import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { migrationsDir, resolveDataDir } from "./db-lib.mjs";
import { runMigrations } from "../src/server/db/migrate.ts";

const dataDir = resolveDataDir();
try {
  mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(path.join(dataDir, "app.db"));
  try {
    db.exec("PRAGMA journal_mode = WAL");
    db.exec("PRAGMA foreign_keys = ON");
    db.exec("PRAGMA busy_timeout = 5000");
    const res = runMigrations(db, migrationsDir);
    console.log(
      res.applied.length > 0
        ? `db:migrate applied: ${res.applied.join(", ")} (${res.total} total)`
        : `db:migrate: nothing to apply (${res.total} total)`,
    );
  } finally {
    db.close();
  }
} catch (err) {
  console.error(`db:migrate failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
