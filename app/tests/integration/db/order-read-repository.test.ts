import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeConnections } from "@/server/db/connections";
import { createCaseRepository, type CaseRepository } from "@/server/db/repositories/case-repository";
import { createOrderReadRepository, type OrderReadRepository } from "@/server/db/repositories/order-read-repository";
import { CustomerHistorySchema, OrderSnapshotSchema } from "@/shared";
import { createTestDataDir } from "../../support/db";

const env = createTestDataDir();
let orders: OrderReadRepository;
let cases: CaseRepository;
let raw: DatabaseSync;

beforeAll(() => {
  cases = createCaseRepository(env.dataDir); // creates and migrates app.db first
  orders = createOrderReadRepository(env.dataDir);
  raw = new DatabaseSync(env.labDbPath, { readOnly: true });
});
afterAll(() => {
  raw.close();
  closeConnections();
  env.cleanup();
});

describe("getOrderSnapshot", () => {
  it("returns order, customer and items (schema-valid)", () => {
    const snap = orders.getOrderSnapshot(1)!;
    expect(OrderSnapshotSchema.safeParse(snap).success).toBe(true);
    expect(snap).toMatchObject({ orderId: 1, customerId: 681, orderDate: "2024-07-12", status: "completed" });
    const manual = raw.prepare("SELECT COUNT(*) AS n FROM order_items WHERE order_id = 1").get() as { n: number };
    expect(snap.items).toHaveLength(manual.n);
    expect(snap.items.length).toBeGreaterThan(0);
  });

  it("returns null for an unknown order", () => {
    expect(orders.getOrderSnapshot(99999999)).toBeNull();
  });
});

describe("listProducts", () => {
  it("returns all 60 products", () => {
    const products = orders.listProducts();
    expect(products).toHaveLength(60);
    expect(products.find((p) => p.id === 1)).toMatchObject({ name: "Nexon X15", category: "laptop" });
  });
});

describe("getCustomerHistory", () => {
  const top = () =>
    (raw.prepare(`SELECT o.customer_id AS id FROM complaints c JOIN orders o ON o.id = c.order_id GROUP BY o.customer_id ORDER BY COUNT(*) DESC, o.customer_id LIMIT 1`).get() as { id: number }).id;

  it.each([["681", () => 681], ["the customer with most complaints", top]])("matches a manual SQL count for customer %s", (_l, pick) => {
    const customerId = pick();
    const counts = raw
      .prepare(
        `SELECT c.type AS type, COUNT(*) AS n FROM complaints c JOIN orders o ON o.id = c.order_id
         WHERE o.customer_id = ? GROUP BY c.type`,
      )
      .all(customerId) as { type: string; n: number }[];
    const complaints = counts.find((c) => c.type === "complaint")?.n ?? 0;
    const returns = counts.find((c) => c.type === "return")?.n ?? 0;
    const reasons = (
      raw
        .prepare(
          `SELECT DISTINCT c.reason_category AS r FROM complaints c JOIN orders o ON o.id = c.order_id WHERE o.customer_id = ? ORDER BY r`,
        )
        .all(customerId) as { r: string }[]
    ).map((r) => r.r);

    const h = orders.getCustomerHistory(customerId);
    expect(CustomerHistorySchema.safeParse(h).success).toBe(true);
    expect(h.priorComplaints).toBe(complaints);
    expect(h.priorReturns).toBe(returns);
    expect([...h.reasonCategories].sort()).toEqual(reasons);
    expect(h.rows).toHaveLength(Math.min(50, complaints + returns));
    expect(h.rows.every((r) => r.source === "history")).toBe(true);
    expect(h.priorComplaints + h.priorReturns).toBe(complaints + returns);
    if (customerId !== 681) expect(complaints + returns).toBeGreaterThan(0);
  });

  it("customer without complaints -> zeros", () => {
    const row = raw
      .prepare(
        `SELECT c.id AS id FROM customers c WHERE NOT EXISTS
           (SELECT 1 FROM orders o JOIN complaints k ON k.order_id = o.id WHERE o.customer_id = c.id) LIMIT 1`,
      )
      .get() as { id: number };
    expect(orders.getCustomerHistory(row.id)).toEqual({ priorComplaints: 0, priorReturns: 0, reasonCategories: [], rows: [] });
  });

  it("includes app cases (with their final decision) and can exclude the current case; rows capped at 50", () => {
    const customerId = 777;
    const make = (reason: "battery issue" | "screen defect", type: "complaint" | "return" = "complaint") => {
      const id = randomUUID();
      cases.createCase({
        id,
        submissionId: randomUUID(),
        businessDate: "2026-07-01",
        form: {
          caseType: type,
          orderId: null,
          productId: 1,
          customerId,
          category: "laptop",
          modelName: "Nexon X15",
          formPurchaseDate: "2026-01-01",
          effectivePurchaseDate: "2026-01-01",
          reasonCategory: type === "return" ? "changed mind" : reason,
          description: "x",
        },
        image: { path: `uploads/${id}.jpg`, sha256: "a", originalType: "jpeg", originalBytes: 1, width: 1, height: 1, bytes: 1 },
        warnings: [],
      });
      return id;
    };
    const before = orders.getCustomerHistory(customerId);
    const a = make("battery issue");
    const b = make("screen defect");
    make("battery issue", "return");
    cases.saveFinalDecision(a, { finalDecision: "partial_refund", decisionSource: "ai" });

    const h = orders.getCustomerHistory(customerId);
    expect(h.priorComplaints).toBe(before.priorComplaints + 2);
    expect(h.priorReturns).toBe(before.priorReturns + 1);
    expect(h.reasonCategories).toEqual(expect.arrayContaining(["battery issue", "screen defect", "changed mind"]));
    const appRows = h.rows.filter((r) => r.source === "app");
    expect(appRows).toHaveLength(3);
    expect(appRows.find((r) => r.decision === "partial_refund")).toBeDefined();
    expect(appRows.find((r) => r.decision === null)).toBeDefined();

    const excl = orders.getCustomerHistory(customerId, { excludeCaseId: b });
    expect(excl.priorComplaints).toBe(h.priorComplaints - 1);

    // cap: 681 has history rows; add 60 app cases and expect max 50 rows while counts still grow
    const base = orders.getCustomerHistory(681);
    for (let i = 0; i < 60; i++) {
      const id = randomUUID();
      cases.createCase({
        id,
        submissionId: randomUUID(),
        businessDate: "2026-07-01",
        form: {
          caseType: "complaint",
          orderId: null,
          productId: 1,
          customerId: 681,
          category: "laptop",
          modelName: "Nexon X15",
          formPurchaseDate: "2026-01-01",
          effectivePurchaseDate: "2026-01-01",
          reasonCategory: "battery issue",
          description: "x",
        },
        image: { path: `uploads/${id}.jpg`, sha256: "a", originalType: "jpeg", originalBytes: 1, width: 1, height: 1, bytes: 1 },
        warnings: [],
      });
    }
    const capped = orders.getCustomerHistory(681);
    expect(capped.rows).toHaveLength(50);
    expect(capped.priorComplaints).toBe(base.priorComplaints + 60);
  });
});
