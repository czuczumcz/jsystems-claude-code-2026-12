// Shared helpers for the db:* scripts and for the test template (tests/support/db.ts). Plain Node, no TS aliases.
// ADR-003 §3.3: the existing loader runs unchanged with cwd = the target folder, so it writes lab.db there and
// never inside course-materials/exercise-data/.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

export const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const repoRoot = path.resolve(appDir, "..");
export const loaderPath = path.join(repoRoot, "course-materials", "exercise-data", "load-sqlite.mjs");
export const indexesPath = path.join(appDir, "db", "lab-indexes.sql");
export const migrationsDir = path.join(appDir, "db", "migrations");

/** Row counts of the exercise data (ADR-003 §3.3). */
export const EXPECTED_COUNTS = { products: 60, customers: 800, orders: 5042, order_items: 6880, complaints: 435 };

/** Same rule as src/server/config: `DATA_DIR` relative to app/, default ./data. Loads app/.env when present. */
export function resolveDataDir(env = process.env) {
  const envFile = path.join(appDir, ".env");
  if (env === process.env && existsSync(envFile) && typeof process.loadEnvFile === "function") {
    try {
      process.loadEnvFile(envFile);
    } catch {
      // ignore an unreadable .env; defaults apply
    }
  }
  const raw = (env.DATA_DIR ?? "").trim();
  return path.resolve(appDir, raw === "" ? "./data" : raw);
}

export const lockFile = (dataDir) => path.join(dataDir, ".server.lock");

/** Refuses while the dev/prod server holds the data dir (ADR-003 §3.3). Throws an Error with a clear message. */
export function assertNoServerLock(dataDir) {
  const lock = lockFile(dataDir);
  if (existsSync(lock)) {
    let info = "";
    try {
      info = ` (${readFileSync(lock, "utf8").trim()})`;
    } catch {
      // ignore
    }
    throw new Error(
      `${lock} exists${info}: the server holds the database. Stop the server first; delete the file only if it is stale after a crash.`,
    );
  }
}

/** Runs the unchanged loader with cwd = targetDir (creates targetDir/lab.db). */
export function runLoader(targetDir) {
  mkdirSync(targetDir, { recursive: true });
  const res = spawnSync(process.execPath, [loaderPath], { cwd: targetDir, encoding: "utf8" });
  if (res.status !== 0) {
    throw new Error(`load-sqlite.mjs failed (exit ${res.status}): ${res.stderr || res.stdout}`);
  }
  return res.stdout;
}

/** Applies app/db/lab-indexes.sql (5 indexes) and ANALYZE to a lab.db file (read-write, once). */
export function applyLabIndexes(labDbPath) {
  const db = new DatabaseSync(labDbPath);
  try {
    db.exec(readFileSync(indexesPath, "utf8"));
    db.exec("ANALYZE");
  } finally {
    db.close();
  }
}

export function countRows(labDbPath) {
  const db = new DatabaseSync(labDbPath, { readOnly: true });
  try {
    const out = {};
    for (const table of Object.keys(EXPECTED_COUNTS)) {
      out[table] = db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
    }
    return out;
  } finally {
    db.close();
  }
}

/** Fails loudly when a count differs. Returns the counts. */
export function verifyCounts(labDbPath) {
  const counts = countRows(labDbPath);
  const bad = Object.entries(EXPECTED_COUNTS).filter(([t, n]) => counts[t] !== n);
  if (bad.length > 0) {
    throw new Error(
      `Unexpected row counts: ${bad.map(([t, n]) => `${t} expected ${n}, got ${counts[t]}`).join("; ")}`,
    );
  }
  return counts;
}

/** Loader + indexes + ANALYZE + count check in `targetDir`. */
export function buildLabDb(targetDir) {
  runLoader(targetDir);
  const labDb = path.join(targetDir, "lab.db");
  applyLabIndexes(labDb);
  return { labDb, counts: verifyCounts(labDb) };
}

/** The five reference queries of ADR-003 §6 with sample parameters. */
export const EXPLAIN_QUERIES = [
  {
    name: "Items of an order",
    sql: "SELECT * FROM order_items WHERE order_id = 100",
  },
  {
    name: "Orders of a customer",
    sql: "SELECT * FROM orders WHERE customer_id = 681",
  },
  {
    name: "Complaints of a customer (join with orders)",
    sql: "SELECT c.* FROM complaints c JOIN orders o ON o.id = c.order_id WHERE o.customer_id = 681",
  },
  {
    name: "Supplier trend by month since a date",
    sql: `SELECT p.supplier, substr(c.created_at, 1, 7) AS month, COUNT(*) AS n
          FROM complaints c JOIN products p ON p.id = c.product_id
          WHERE c.created_at > '2026-01-01' GROUP BY p.supplier, month`,
  },
  {
    name: "Returns of one product in a quarter",
    sql: `SELECT COUNT(*) FROM complaints
          WHERE product_id = 1 AND type = 'return' AND created_at > '2026-03-31' AND created_at < '2026-07-01'`,
  },
];

export function explainPlan(db, sql) {
  return db
    .prepare(`EXPLAIN QUERY PLAN ${sql}`)
    .all()
    .map((r) => r.detail);
}
