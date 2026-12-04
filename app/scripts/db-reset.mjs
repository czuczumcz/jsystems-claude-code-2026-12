// npm run db:reset [-- --yes] (ADR-003 §3.3): deletes app.db (+ WAL files) and uploads/, then runs db:setup.
import { spawnSync } from "node:child_process";
import { rmSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { assertNoServerLock, resolveDataDir } from "./db-lib.mjs";

const dataDir = resolveDataDir();
const yes = process.argv.includes("--yes");
const here = path.dirname(fileURLToPath(import.meta.url));

try {
  assertNoServerLock(dataDir);
  if (!yes) {
    if (!process.stdin.isTTY) {
      console.error("db:reset deletes all cases and uploaded images. Pass --yes to confirm in a non-interactive shell.");
      process.exit(1);
    }
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const answer = await rl.question(`Delete app.db and uploads/ in ${dataDir}? [y/N] `);
    rl.close();
    if (!/^y(es)?$/i.test(answer.trim())) {
      console.log("db:reset cancelled.");
      process.exit(0);
    }
  }
  for (const f of ["app.db", "app.db-wal", "app.db-shm"]) rmSync(path.join(dataDir, f), { force: true });
  rmSync(path.join(dataDir, "uploads"), { recursive: true, force: true });
  for (const script of ["db-seed.mjs", "db-migrate.mjs"]) {
    const res = spawnSync(process.execPath, [path.join(here, script)], { stdio: "inherit", env: process.env });
    if (res.status !== 0) process.exit(res.status ?? 1);
  }
  console.log("db:reset OK");
} catch (err) {
  console.error(`db:reset failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
