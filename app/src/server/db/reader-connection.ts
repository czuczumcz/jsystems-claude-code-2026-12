// The READER connection (ADR-003 §3.2): lab.db read-only + app.db attached read-only (it inherits the flag),
// then an authorizer that allows only SELECT / READ / FUNCTION. Order matters: ATTACH first, authorizer last.
import path from "node:path";
import { constants, DatabaseSync } from "node:sqlite";
import { APP_DB_FILE, LAB_DB_FILE } from "./paths";

type Store = Map<string, DatabaseSync>;
const globalKey = Symbol.for("decision-copilot.db.readers");
const readers: Store = ((globalThis as Record<symbol, unknown>)[globalKey] ??= new Map()) as Store;

function sqlString(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

/** Opens a new read-only connection. app.db must exist (the writer creates and migrates it). */
export function createReader(dataDir: string): DatabaseSync {
  const dir = path.resolve(dataDir);
  const db = new DatabaseSync(path.join(dir, LAB_DB_FILE), { readOnly: true });
  try {
    db.exec(`ATTACH DATABASE ${sqlString(path.join(dir, APP_DB_FILE))} AS app`);
    db.exec("PRAGMA query_only = ON");
    db.setAuthorizer((action) =>
      action === constants.SQLITE_SELECT || action === constants.SQLITE_READ || action === constants.SQLITE_FUNCTION
        ? constants.SQLITE_OK
        : constants.SQLITE_DENY,
    );
  } catch (err) {
    db.close();
    throw err;
  }
  return db;
}

/** Cached reader per data dir. */
export function getReaderFor(dataDir: string): DatabaseSync {
  const key = path.resolve(dataDir);
  const existing = readers.get(key);
  if (existing?.isOpen) return existing;
  const db = createReader(key);
  readers.set(key, db);
  return db;
}

export function closeReader(dataDir?: string): void {
  const keys = dataDir === undefined ? [...readers.keys()] : [path.resolve(dataDir)];
  for (const key of keys) {
    const db = readers.get(key);
    if (db?.isOpen) db.close();
    readers.delete(key);
  }
}
