import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, describe, expect, it } from "vitest";
import { REASON_CATEGORIES } from "@/shared";
import { MigrationError, migrationChecksum, runMigrations } from "@/server/db/migrate";
import { appDir, countRows, EXPECTED_COUNTS, migrationsDir, repoRoot } from "../../../scripts/db-lib.mjs";
import { createTestDataDir } from "../../support/db";

const exerciseDir = path.join(repoRoot, "course-materials", "exercise-data");

function hashTree(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out[path.relative(dir, p)] = createHash("sha256").update(readFileSync(p)).digest("hex");
    }
  };
  walk(dir);
  return out;
}

function runScript(script: string, dataDir: string, args: string[] = []) {
  return spawnSync(process.execPath, [path.join(appDir, "scripts", script), ...args], {
    cwd: appDir,
    env: { ...process.env, DATA_DIR: dataDir },
    encoding: "utf8",
  });
}

const cleanups: (() => void)[] = [];
afterAll(() => cleanups.forEach((c) => c()));

describe("seed (template built like db:seed)", () => {
  const env = createTestDataDir();
  cleanups.push(env.cleanup);

  it("has the exact row counts 60/800/5042/6880/435", () => {
    expect(countRows(env.labDbPath)).toEqual(EXPECTED_COUNTS);
    expect(EXPECTED_COUNTS).toEqual({ products: 60, customers: 800, orders: 5042, order_items: 6880, complaints: 435 });
  });

  it("has the five lab indexes", () => {
    const db = new DatabaseSync(env.labDbPath, { readOnly: true });
    const names = (db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name LIKE 'idx_%'").all() as { name: string }[])
      .map((r) => r.name)
      .sort();
    db.close();
    expect(names).toEqual(
      [
        "idx_complaints_created",
        "idx_complaints_order",
        "idx_complaints_product_type_created",
        "idx_order_items_order",
        "idx_orders_customer",
      ].sort(),
    );
  });
});

describe("db:seed / db:migrate scripts", () => {
  it("refuses while DATA_DIR/.server.lock exists and leaves lab.db alone", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "dc-seed-lock-"));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    writeFileSync(path.join(dir, ".server.lock"), JSON.stringify({ pid: process.pid }));
    const res = runScript("db-seed.mjs", dir);
    expect(res.status).not.toBe(0);
    expect(res.stderr).toContain(".server.lock");
    expect(readdirSync(dir)).toEqual([".server.lock"]);
  });

  it("db:reset requires --yes when not interactive", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "dc-reset-"));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const res = runScript("db-reset.mjs", dir);
    expect(res.status).not.toBe(0);
    expect(res.stderr).toContain("--yes");
  });

  it("setup twice gives identical counts, db:reset --yes rebuilds, course-materials stays unchanged (TAC-003-01)", () => {
    const before = hashTree(exerciseDir);
    const dir = mkdtempSync(path.join(os.tmpdir(), "dc-setup-"));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));

    const results: Record<string, number>[] = [];
    for (let i = 0; i < 2; i++) {
      const seed = runScript("db-seed.mjs", dir);
      expect(seed.stderr).toBe("");
      expect(seed.status).toBe(0);
      const migrate = runScript("db-migrate.mjs", dir);
      expect(migrate.stderr).toBe("");
      expect(migrate.status).toBe(0);
      results.push(countRows(path.join(dir, "lab.db")) as Record<string, number>);
    }
    expect(results[1]).toEqual(results[0]);
    expect(results[0]).toEqual(EXPECTED_COUNTS);
    // the second migrate run was a no-op
    expect(runScript("db-migrate.mjs", dir).stdout).toContain("nothing to apply");

    mkdirSync(path.join(dir, "uploads"));
    writeFileSync(path.join(dir, "uploads", "x.jpg"), "x");
    const reset = runScript("db-reset.mjs", dir, ["--yes"]);
    expect(reset.status).toBe(0);
    expect(readdirSync(dir).sort()).toEqual(["app.db", "lab.db"].sort());

    expect(hashTree(exerciseDir)).toEqual(before);
  });
});

describe("migration runner", () => {
  function tempMigrations() {
    const dir = mkdtempSync(path.join(os.tmpdir(), "dc-mig-"));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    cpSync(migrationsDir, dir, { recursive: true });
    return dir;
  }

  it("creates all Phase 1 tables and records version, name, checksum", () => {
    const db = new DatabaseSync(":memory:");
    const res = runMigrations(db, migrationsDir);
    expect(res.applied).toEqual(["0001_init.sql"]);
    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map((r) => r.name);
    for (const t of ["schema_migrations", "cases", "case_steps", "case_proposals", "chat_messages", "case_decisions"]) {
      expect(tables).toContain(t);
    }
    const row = db.prepare("SELECT * FROM schema_migrations").get() as { version: number; name: string; checksum: string };
    expect(row.version).toBe(1);
    expect(row.checksum).toBe(migrationChecksum(readFileSync(path.join(migrationsDir, "0001_init.sql"), "utf8")));
    db.close();
  });

  it("is a no-op on rerun", () => {
    const db = new DatabaseSync(":memory:");
    runMigrations(db, migrationsDir);
    expect(runMigrations(db, migrationsDir).applied).toEqual([]);
    expect(db.prepare("SELECT COUNT(*) AS n FROM schema_migrations").get()).toMatchObject({ n: 1 });
    db.close();
  });

  it("stops with a checksum error when an applied file was edited", () => {
    const dir = tempMigrations();
    const db = new DatabaseSync(":memory:");
    runMigrations(db, dir);
    writeFileSync(path.join(dir, "0001_init.sql"), readFileSync(path.join(dir, "0001_init.sql"), "utf8") + "\n-- edited\n");
    expect(() => runMigrations(db, dir)).toThrow(MigrationError);
    expect(() => runMigrations(db, dir)).toThrow(/append-only/);
    db.close();
  });

  it("ignores CRLF vs LF when checksumming", () => {
    const dir = tempMigrations();
    const db = new DatabaseSync(":memory:");
    runMigrations(db, dir);
    const p = path.join(dir, "0001_init.sql");
    writeFileSync(p, readFileSync(p, "utf8").replace(/\r?\n/g, "\r\n"));
    expect(runMigrations(db, dir).applied).toEqual([]);
    db.close();
  });

  it("applies new files in order, each in its own transaction (a failing file rolls back)", () => {
    const dir = tempMigrations();
    const db = new DatabaseSync(":memory:");
    runMigrations(db, dir);
    writeFileSync(path.join(dir, "0002_bad.sql"), "CREATE TABLE ok_table(a); CREATE TABLE ok_table(a);");
    expect(() => runMigrations(db, dir)).toThrow(/0002_bad.sql failed/);
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name='ok_table'").get()).toBeUndefined();
    writeFileSync(path.join(dir, "0002_bad.sql"), "CREATE TABLE ok_table(a);");
    expect(runMigrations(db, dir).applied).toEqual(["0002_bad.sql"]);
    db.close();
  });

  it("rejects a missing applied file", () => {
    const dir = tempMigrations();
    const db = new DatabaseSync(":memory:");
    runMigrations(db, dir);
    rmSync(path.join(dir, "0001_init.sql"));
    expect(() => runMigrations(db, dir)).toThrow(/missing/);
    db.close();
  });
});

describe("0001_init constraints", () => {
  function freshDb() {
    const db = new DatabaseSync(":memory:");
    db.exec("PRAGMA foreign_keys = ON");
    runMigrations(db, migrationsDir);
    return db;
  }
  const insertCase = (db: DatabaseSync, over: Record<string, string> = {}) => {
    const id = randomUUID();
    const v = { case_type: "complaint", reason_category: "battery issue", analysis_status: "pending", ...over };
    db.prepare(
      `INSERT INTO cases (id, submission_id, created_at, updated_at, business_date, case_type, category, model_name,
        form_purchase_date, effective_purchase_date, reason_category, image_path, image_sha256, image_original_type,
        image_original_bytes, image_width, image_height, image_bytes, analysis_status)
       VALUES (?, ?, 't', 't', '2026-07-01', ?, 'laptop', 'X', '2026-01-01', '2026-01-01', ?, 'p', 's', 'jpeg', 1, 1, 1, 1, ?)`,
    ).run(id, randomUUID(), v.case_type, v.reason_category, v.analysis_status);
    return id;
  };

  it("accepts every shared REASON_CATEGORIES value and rejects an unknown one", () => {
    const db = freshDb();
    for (const reason of REASON_CATEGORIES) expect(() => insertCase(db, { reason_category: reason })).not.toThrow();
    expect(() => insertCase(db, { reason_category: "because" })).toThrow(/CHECK/);
    expect(() => insertCase(db, { case_type: "refund" })).toThrow(/CHECK/);
    expect(() => insertCase(db, { analysis_status: "weird" })).toThrow(/CHECK/);
    db.close();
  });

  it("case_decisions: human needs an override reason of at least 10 characters", () => {
    const db = freshDb();
    const id = insertCase(db);
    const ins = db.prepare(
      "INSERT INTO case_decisions (case_id, final_decision, decision_source, override_reason, decided_at) VALUES (?, 'accept', ?, ?, 't')",
    );
    expect(() => ins.run(id, "human", null)).toThrow(/CHECK/);
    expect(() => ins.run(id, "human", "too short")).toThrow(/CHECK/);
    expect(() => ins.run(id, "human", "          x          ")).toThrow(/CHECK/);
    expect(() => ins.run(id, "human", "long enough reason")).not.toThrow();
    db.close();
  });

  it("case_decisions: one row per case (primary key lock)", () => {
    const db = freshDb();
    const id = insertCase(db);
    const ins = db.prepare("INSERT INTO case_decisions (case_id, final_decision, decision_source, decided_at) VALUES (?, 'accept', 'ai', 't')");
    ins.run(id);
    expect(() => ins.run(id)).toThrow(/UNIQUE|PRIMARY/);
    db.close();
  });

  it("foreign keys are enforced for steps", () => {
    const db = freshDb();
    expect(() =>
      db.prepare("INSERT INTO case_steps (case_id, step, attempt, status, started_at) VALUES ('nope','image',1,'ok','t')").run(),
    ).toThrow(/FOREIGN KEY/);
    db.close();
  });
});
