// npm run db:explain (ADR-003 §6, TAC-003-05): EXPLAIN QUERY PLAN of the five reference queries before
// (fresh unindexed lab.db in a temp folder) and after applying app/db/lab-indexes.sql + ANALYZE.
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { applyLabIndexes, EXPLAIN_QUERIES, explainPlan, runLoader } from "./db-lib.mjs";

const tmp = mkdtempSync(path.join(os.tmpdir(), "dc-explain-"));
let failed = false;
try {
  runLoader(tmp);
  const labDb = path.join(tmp, "lab.db");

  const plans = () => {
    const db = new DatabaseSync(labDb, { readOnly: true });
    try {
      return EXPLAIN_QUERIES.map((q) => ({ name: q.name, plan: explainPlan(db, q.sql) }));
    } finally {
      db.close();
    }
  };

  const before = plans();
  applyLabIndexes(labDb);
  const after = plans();

  EXPLAIN_QUERIES.forEach((q, i) => {
    console.log(`\n[${i + 1}] ${q.name}`);
    console.log("  before:");
    for (const line of before[i].plan) console.log(`    ${line}`);
    console.log("  after:");
    for (const line of after[i].plan) console.log(`    ${line}`);
    const ok = after[i].plan.some((l) => /USING (COVERING )?INDEX/.test(l));
    console.log(`  => ${ok ? "USING INDEX: OK" : "USING INDEX: MISSING"}`);
    if (!ok) failed = true;
  });
} catch (err) {
  console.error(`db:explain failed: ${err instanceof Error ? err.message : String(err)}`);
  failed = true;
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
