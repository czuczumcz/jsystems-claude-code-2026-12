// Read-only lookups over lab.db (+ attached app.db) for the form, the rules and the chat tools (ADR-003 §3.5, §5).
// Prepared, parameterized statements on the authorizer-guarded reader; no raw SQL ever comes from the model.
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import {
  CategorySchema,
  CustomerHistorySchema,
  OrderSnapshotSchema,
  OrderStatusSchema,
  type CustomerHistory,
  type CustomerHistoryRow,
  type OrderSnapshot,
} from "@/shared";
import { getReader, openReader } from "../connections";

const HISTORY_ROW_LIMIT = 50;

const OrderRowSchema = z.object({
  id: z.number().int(),
  customer_id: z.number().int(),
  order_date: z.string(),
  status: OrderStatusSchema,
});
const ItemRowSchema = z.object({
  product_id: z.number().int(),
  name: z.string(),
  category: CategorySchema,
  quantity: z.number().int(),
});
const ProductRowSchema = z.object({ id: z.number().int(), name: z.string(), category: z.string() });
const HistoryRowSchema = z.object({
  source: z.enum(["history", "app"]),
  type: z.enum(["complaint", "return"]),
  reason_category: z.string(),
  created_at: z.string(),
  product_name: z.string().nullable(),
  decision: z.string().nullable(),
});

export interface ProductSummary {
  id: number;
  name: string;
  category: string;
}

/** Source `complaints.decision` vocabulary -> the app's (ADR-003 §4 "Decision value mapping"). */
function normalizeDecision(decision: string | null): string | null {
  switch (decision) {
    case "accepted":
      return "accept";
    case "rejected":
      return "reject";
    case "partial refund":
      return "partial_refund";
    default:
      return decision;
  }
}

export class OrderReadRepository {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  getOrderSnapshot(orderId: number): OrderSnapshot | null {
    const order = this.db.prepare("SELECT id, customer_id, order_date, status FROM main.orders WHERE id = ?").get(orderId);
    if (!order) return null;
    const o = OrderRowSchema.parse({ ...order });
    const items = this.db
      .prepare(
        `SELECT oi.product_id, p.name, p.category, oi.quantity
         FROM main.order_items oi JOIN main.products p ON p.id = oi.product_id
         WHERE oi.order_id = ? ORDER BY oi.id`,
      )
      .all(orderId)
      .map((r) => ItemRowSchema.parse({ ...r }));
    return OrderSnapshotSchema.parse({
      orderId: o.id,
      orderDate: o.order_date,
      status: o.status,
      customerId: o.customer_id,
      items: items.map((i) => ({ productId: i.product_id, name: i.name, category: i.category, quantity: i.quantity })),
    });
  }

  /**
   * Earlier complaints/returns of a customer: source `complaints` joined with `orders`, plus the app's own cases
   * (with their final decision when decided). Counts and reason categories cover all rows; `rows` is capped at 50,
   * newest first. Pass `excludeCaseId` so the case being analysed does not count as its own history.
   */
  getCustomerHistory(customerId: number, opts: { excludeCaseId?: string } = {}): CustomerHistory {
    const all = this.db
      .prepare(
        `SELECT 'history' AS source, c.type AS type, c.reason_category AS reason_category, c.created_at AS created_at,
                p.name AS product_name, c.decision AS decision
         FROM main.complaints c
         JOIN main.orders o ON o.id = c.order_id
         LEFT JOIN main.products p ON p.id = c.product_id
         WHERE o.customer_id = ?
         UNION ALL
         SELECT 'app', k.case_type, k.reason_category, k.created_at, COALESCE(p.name, k.model_name), d.final_decision
         FROM app.cases k
         LEFT JOIN app.case_decisions d ON d.case_id = k.id
         LEFT JOIN main.products p ON p.id = k.product_id
         WHERE k.customer_id = ? AND k.id <> ?
         ORDER BY created_at DESC`,
      )
      .all(customerId, customerId, opts.excludeCaseId ?? "")
      .map((r) => HistoryRowSchema.parse({ ...r }));

    const rows: CustomerHistoryRow[] = all.slice(0, HISTORY_ROW_LIMIT).map((r) => ({
      source: r.source,
      type: r.type,
      reasonCategory: r.reason_category,
      createdAt: r.created_at,
      productName: r.product_name,
      decision: normalizeDecision(r.decision),
    }));
    return CustomerHistorySchema.parse({
      priorComplaints: all.filter((r) => r.type === "complaint").length,
      priorReturns: all.filter((r) => r.type === "return").length,
      reasonCategories: [...new Set(all.map((r) => r.reason_category))].sort(),
      rows,
    });
  }

  /** All products, for product-name resolution (the normalized exact match lives in `server/kb`). */
  listProducts(): ProductSummary[] {
    return this.db
      .prepare("SELECT id, name, category FROM main.products ORDER BY id")
      .all()
      .map((r) => ProductRowSchema.parse({ ...r }));
  }
}

export function createOrderReadRepository(dataDir: string): OrderReadRepository {
  return new OrderReadRepository(openReader(dataDir));
}

/** Repository over the process-wide reader (`DATA_DIR`). */
export function getOrderReadRepository(): OrderReadRepository {
  return new OrderReadRepository(getReader());
}
