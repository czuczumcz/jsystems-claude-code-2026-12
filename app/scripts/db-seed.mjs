// npm run db:seed (ADR-003 §3.3): unchanged loader with cwd = DATA_DIR, then lab-indexes.sql + ANALYZE, then verify counts.
import { mkdirSync } from "node:fs";
import path from "node:path";
import { assertNoServerLock, buildLabDb, resolveDataDir } from "./db-lib.mjs";

const dataDir = resolveDataDir();
try {
  assertNoServerLock(dataDir);
  mkdirSync(dataDir, { recursive: true });
  const { labDb, counts } = buildLabDb(dataDir);
  console.log(`db:seed OK -> ${path.relative(process.cwd(), labDb) || labDb}`);
  for (const [table, n] of Object.entries(counts)) console.log(`  ${table}: ${n}`);
} catch (err) {
  console.error(`db:seed failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
