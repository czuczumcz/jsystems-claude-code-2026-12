// Test helpers for SQLite integration tests: a seeded lab.db template built once, and a fresh temp DATA_DIR per test file.
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildLabDb, countRows, EXPECTED_COUNTS } from "../../scripts/db-lib.mjs";

const TEMPLATE_DIR = path.join(os.tmpdir(), "decision-copilot-test-template");
const TEMPLATE_DB = path.join(TEMPLATE_DIR, "lab.db");

function templateIsValid(): boolean {
  if (!existsSync(TEMPLATE_DB)) return false;
  try {
    const counts = countRows(TEMPLATE_DB);
    return Object.entries(EXPECTED_COUNTS).every(([t, n]) => (counts as Record<string, number>)[t] === n);
  } catch {
    return false;
  }
}

/**
 * Path of a seeded lab.db template (loader + indexes + ANALYZE). Built once per machine in the OS temp folder;
 * `tests/global-setup.ts` calls it, and it also works lazily when globalSetup is not registered.
 */
export function ensureLabTemplate(): string {
  if (templateIsValid()) return TEMPLATE_DB;
  const work = mkdtempSync(path.join(os.tmpdir(), "dc-lab-build-"));
  try {
    const { labDb } = buildLabDb(work);
    mkdirSync(TEMPLATE_DIR, { recursive: true });
    const staged = path.join(TEMPLATE_DIR, `lab.${process.pid}.${Date.now()}.tmp`);
    copyFileSync(labDb, staged);
    try {
      renameSync(staged, TEMPLATE_DB);
    } catch {
      // another process won the race; keep its file
      rmSync(staged, { force: true });
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  return TEMPLATE_DB;
}

export interface TestDataDir {
  dataDir: string;
  labDbPath: string;
  appDbPath: string;
  cleanup: () => void;
}

/** A fresh temp DATA_DIR containing a copy of the seeded lab.db. app.db is created and migrated on first writer open. */
export function createTestDataDir(): TestDataDir {
  const dataDir = mkdtempSync(path.join(os.tmpdir(), "dc-test-data-"));
  copyFileSync(ensureLabTemplate(), path.join(dataDir, "lab.db"));
  return {
    dataDir,
    labDbPath: path.join(dataDir, "lab.db"),
    appDbPath: path.join(dataDir, "app.db"),
    cleanup: () => rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }),
  };
}
