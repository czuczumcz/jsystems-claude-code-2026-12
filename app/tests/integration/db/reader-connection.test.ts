import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeConnections, openReader } from "@/server/db/connections";
import { openWriter } from "@/server/db/writer-connection";
import { createTestDataDir } from "../../support/db";

const env = createTestDataDir();
let reader: DatabaseSync;

beforeAll(() => {
  openWriter(env.dataDir); // creates and migrates app.db
  reader = openReader(env.dataDir);
});
afterAll(() => {
  closeConnections();
  env.cleanup();
});

describe("reader connection (read-only + authorizer)", () => {
  it("reads lab.db and the attached app database", () => {
    expect(reader.prepare("SELECT COUNT(*) AS n FROM products").get()).toMatchObject({ n: 60 });
    expect(reader.prepare("SELECT COUNT(*) AS n FROM app.cases").get()).toMatchObject({ n: 0 });
    expect(reader.prepare("WITH c AS (SELECT 1 AS a) SELECT a FROM c").get()).toMatchObject({ a: 1 });
  });

  it.each([
    ["INSERT into lab", "INSERT INTO products (id, name, category, price, supplier) VALUES (999, 'x', 'laptop', 1, 's')"],
    ["UPDATE lab", "UPDATE products SET name = 'x'"],
    ["DELETE lab", "DELETE FROM orders"],
    ["CREATE in lab", "CREATE TABLE hax (a)"],
    ["DROP lab", "DROP TABLE products"],
    ["INSERT into app", "INSERT INTO app.schema_migrations (version, name, checksum, applied_at) VALUES (99, 'x', 'x', 'x')"],
    ["UPDATE app", "UPDATE app.cases SET analysis_status = 'done'"],
    ["CREATE in app", "CREATE TABLE app.hax (a)"],
  ])("rejects %s", (_label, sql) => {
    expect(() => reader.exec(sql)).toThrow(/not authorized|readonly/i);
  });

  it("denies PRAGMA, ATTACH and recursive CTEs", () => {
    expect(() => reader.prepare("PRAGMA table_info(products)").all()).toThrow(/not authorized/);
    expect(() => reader.exec("PRAGMA journal_mode = DELETE")).toThrow(/not authorized/);
    expect(() => reader.exec("ATTACH DATABASE ':memory:' AS evil")).toThrow(/not authorized/);
    expect(() => reader.prepare("WITH RECURSIVE c(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM c WHERE n < 3) SELECT n FROM c").all()).toThrow(
      /not authorized/,
    );
  });

  it("sees rows committed later through the writer (WAL)", () => {
    const writer = openWriter(env.dataDir);
    const before = (reader.prepare("SELECT COUNT(*) AS n FROM app.schema_migrations").get() as { n: number }).n;
    writer.exec("INSERT INTO schema_migrations (version, name, checksum, applied_at) VALUES (98, 'later', 'x', 't')");
    expect(reader.prepare("SELECT COUNT(*) AS n FROM app.schema_migrations").get()).toMatchObject({ n: before + 1 });
    writer.exec("DELETE FROM schema_migrations WHERE version = 98");
  });

  it("read-only flags alone (without the authorizer) already block writes to lab and attached app", () => {
    const raw = new DatabaseSync(env.labDbPath, { readOnly: true });
    raw.exec(`ATTACH DATABASE '${env.appDbPath.replace(/'/g, "''")}' AS app`);
    expect(() => raw.exec("INSERT INTO products (id, name, category, price, supplier) VALUES (998, 'x', 'laptop', 1, 's')")).toThrow(/readonly/i);
    expect(() => raw.exec("UPDATE app.cases SET analysis_status = 'done'")).toThrow(/readonly/i);
    raw.close();
  });
});

describe("writer connection", () => {
  it("uses WAL, foreign keys and busy_timeout and auto-migrates on open", () => {
    const writer = openWriter(env.dataDir);
    expect(writer.prepare("PRAGMA journal_mode").get()).toMatchObject({ journal_mode: "wal" });
    expect(writer.prepare("PRAGMA foreign_keys").get()).toMatchObject({ foreign_keys: 1 });
    expect(writer.prepare("PRAGMA busy_timeout").get()).toMatchObject({ timeout: 5000 });
    expect(writer.prepare("SELECT COUNT(*) AS n FROM schema_migrations").get()).toMatchObject({ n: 1 });
  });

  it("returns the same connection per data dir until closed", () => {
    expect(openWriter(env.dataDir)).toBe(openWriter(env.dataDir));
  });
});
