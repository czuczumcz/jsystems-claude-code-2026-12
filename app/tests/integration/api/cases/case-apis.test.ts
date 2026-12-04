// T14 integration: the real route handlers over a temp DATA_DIR (real lab.db copy, real sharp, no mocks).
import { randomUUID } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createTestDataDir } from "../../../support/db";

// Config is read lazily on the first handler call, so setting the env here (before the dynamic imports) is enough.
const env = createTestDataDir();
process.env.DATA_DIR = env.dataDir;
process.env.BUSINESS_DATE = "2026-07-01";

import { closeConnections } from "@/server/db/connections";
import { resetConfigCache } from "@/server/config";
import { ApiErrorSchema, CaseListResponseSchema, CaseViewSchema, MetaResponseSchema, OrderResponseSchema } from "@/shared";

type Handler = (req: Request, ctx?: { params: Promise<Record<string, string>> }) => Promise<Response>;
let ordersGET: Handler;
let casesPOST: Handler;
let casesGET: Handler;
let caseGET: Handler;
let imageGET: Handler;
let metaGET: Handler;
let raw: DatabaseSync;

const IMG_DIR = path.resolve(__dirname, "../../../../../assets/example-images");
const phoneJpg = () => readFileSync(path.join(IMG_DIR, "phone-1.jpg"));
const ctx = (params: Record<string, string>) => ({ params: Promise.resolve(params) });
const blob = (b: Buffer, type = "image/jpeg") => new Blob([new Uint8Array(b)], { type });

beforeAll(async () => {
  resetConfigCache();
  ordersGET = (await import("@/app/api/orders/[orderId]/route")).GET as Handler;
  const cases = await import("@/app/api/cases/route");
  casesPOST = cases.POST as Handler;
  casesGET = cases.GET as Handler;
  caseGET = (await import("@/app/api/cases/[id]/route")).GET as Handler;
  imageGET = (await import("@/app/api/cases/[id]/image/route")).GET as Handler;
  metaGET = (await import("@/app/api/meta/route")).GET as Handler;
  raw = new DatabaseSync(env.labDbPath, { readOnly: true });
});
afterAll(() => {
  raw.close();
  closeConnections();
  resetConfigCache();
  env.cleanup();
});

function formData(over: Record<string, string | null> = {}, image: Blob | null = blob(phoneJpg())) {
  const base: Record<string, string> = {
    submissionId: randomUUID(),
    caseType: "complaint",
    category: "smartphone",
    modelName: "Phone",
    purchaseDate: "2026-05-02",
    reasonCategory: "screen defect",
    description: "Pęknięty ekran po tygodniu",
  };
  const fd = new FormData();
  for (const [k, v] of Object.entries({ ...base, ...over })) {
    if (v !== null) fd.set(k, v);
  }
  if (image) fd.set("image", image, "zdjecie.jpg");
  return fd;
}
const post = (fd: FormData) => casesPOST(new Request("http://localhost/api/cases", { method: "POST", body: fd }));
const uploadsCount = () => {
  const dir = path.join(env.dataDir, "uploads");
  return existsSync(dir) ? readdirSync(dir).length : 0;
};
const getView = async (caseId: string) =>
  CaseViewSchema.parse(await (await caseGET(new Request("http://localhost"), ctx({ id: caseId }))).json());

describe("GET /api/orders/{orderId}", () => {
  it("order 4868: 200 within 2 s with items and history counts equal to SQL (AC-05, AC-09)", async () => {
    const t0 = performance.now();
    const res = await ordersGET(new Request("http://localhost/api/orders/4868"), ctx({ orderId: "4868" }));
    expect(performance.now() - t0).toBeLessThan(2000);
    expect(res.status).toBe(200);
    const body = OrderResponseSchema.parse(await res.json());
    expect(body.order.orderId).toBe(4868);
    const sqlItems = raw.prepare("SELECT COUNT(*) AS n FROM order_items WHERE order_id = 4868").get() as { n: number };
    expect(body.order.items).toHaveLength(sqlItems.n);
    const cust = (raw.prepare("SELECT customer_id AS c FROM orders WHERE id = 4868").get() as { c: number }).c;
    expect(body.order.customerId).toBe(cust);
    const count = (type: string) =>
      (
        raw
          .prepare("SELECT COUNT(*) AS n FROM complaints c JOIN orders o ON o.id = c.order_id WHERE o.customer_id = ? AND c.type = ?")
          .get(cust, type) as { n: number }
      ).n;
    expect(body.customerHistory.priorComplaints).toBe(count("complaint"));
    expect(body.customerHistory.priorReturns).toBe(count("return"));
  });

  it("unknown order 999999 -> 404 with the Polish message", async () => {
    const res = await ordersGET(new Request("http://localhost/api/orders/999999"), ctx({ orderId: "999999" }));
    expect(res.status).toBe(404);
    const body = ApiErrorSchema.parse(await res.json());
    expect(body.error.code).toBe("ORDER_NOT_FOUND");
    expect(body.error.message).toBe("Nie znaleziono zamówienia o numerze 999999");
  });

  it.each(["abc", "12x", "-5", "0", "1.5"])("non-numeric %s -> 400 VALIDATION", async (id) => {
    const res = await ordersGET(new Request(`http://localhost/api/orders/${id}`), ctx({ orderId: id }));
    expect(res.status).toBe(400);
    expect(ApiErrorSchema.parse(await res.json()).error.code).toBe("VALIDATION");
  });
});

describe("POST /api/cases", () => {
  it("valid complaint with an order: 201, image <= 1 MB JPEG, effective date = order date, mismatch warning", async () => {
    const order = raw.prepare("SELECT id, order_date FROM orders WHERE id = 4868").get() as { id: number; order_date: string };
    const item = raw
      .prepare(
        "SELECT oi.product_id AS pid, p.name AS name, p.category AS category FROM order_items oi JOIN products p ON p.id = oi.product_id WHERE oi.order_id = 4868 ORDER BY oi.id LIMIT 1",
      )
      .get() as { pid: number; name: string; category: string };
    const formDate = order.order_date === "2026-05-02" ? "2026-05-03" : "2026-05-02";
    const res = await post(
      formData({ orderId: "4868", productId: String(item.pid), category: item.category, modelName: item.name, purchaseDate: formDate }),
    );
    expect(res.status).toBe(201);
    const { caseId } = (await res.json()) as { caseId: string };

    const view = await getView(caseId);
    expect(view.analysisStatus).toBe("pending");
    expect(view.form.orderId).toBe(4868);
    expect(view.form.effectivePurchaseDate).toBe(order.order_date);
    expect(view.form.formPurchaseDate).toBe(formDate);
    expect(view.form.customerId).not.toBeNull();
    expect(view.warnings.map((w) => w.messagePl)).toContain(`Data zakupu: formularz ${formDate}, zamówienie ${order.order_date}`);
    expect(view.image.bytes).toBeLessThanOrEqual(1_048_576);

    const img = await imageGET(new Request("http://localhost"), ctx({ id: caseId }));
    expect(img.status).toBe(200);
    expect(img.headers.get("content-type")).toBe("image/jpeg");
    const bytes = Buffer.from(await img.arrayBuffer());
    expect(bytes.length).toBe(view.image.bytes);
    expect((await sharp(bytes).metadata()).format).toBe("jpeg");
  });

  it("same submissionId twice -> same caseId, 201 then 200, one row, one image file", async () => {
    const before = uploadsCount();
    const submissionId = randomUUID();
    const r1 = await post(formData({ submissionId }));
    const r2 = await post(formData({ submissionId }));
    expect(r1.status).toBe(201);
    expect(r2.status).toBe(200);
    const id1 = ((await r1.json()) as { caseId: string }).caseId;
    const id2 = ((await r2.json()) as { caseId: string }).caseId;
    expect(id2).toBe(id1);
    expect(uploadsCount()).toBe(before + 1);
    const app = new DatabaseSync(env.appDbPath, { readOnly: true });
    try {
      expect((app.prepare("SELECT COUNT(*) AS n FROM cases WHERE submission_id = ?").get(submissionId) as { n: number }).n).toBe(1);
    } finally {
      app.close();
    }
  });

  it("empty complaint description -> 400 with the Polish field error", async () => {
    const res = await post(formData({ description: "   " }));
    expect(res.status).toBe(400);
    const body = ApiErrorSchema.parse(await res.json());
    expect(body.error.code).toBe("VALIDATION");
    expect(body.error.fieldErrors?.description).toBe("Opis jest wymagany dla reklamacji");
  });

  it("missing image -> 400 fieldErrors.image", async () => {
    const res = await post(formData({}, null));
    expect(res.status).toBe(400);
    expect(ApiErrorSchema.parse(await res.json()).error.fieldErrors?.image).toBe("Dodaj jedno zdjęcie");
  });

  it("malformed submissionId -> 400 fieldErrors.submissionId", async () => {
    const res = await post(formData({ submissionId: "not-a-uuid" }));
    expect(res.status).toBe(400);
    expect(ApiErrorSchema.parse(await res.json()).error.fieldErrors?.submissionId).toBeTruthy();
  });

  it("non-multipart body -> 400 VALIDATION", async () => {
    const res = await casesPOST(new Request("http://localhost/api/cases", { method: "POST", body: "{}", headers: { "content-type": "application/json" } }));
    expect(res.status).toBe(400);
    expect(ApiErrorSchema.parse(await res.json()).error.code).toBe("VALIDATION");
  });

  it("text file as image -> 415 IMAGE_FORMAT", async () => {
    const res = await post(formData({}, blob(Buffer.from("to nie jest obraz"))));
    expect(res.status).toBe(415);
    const body = ApiErrorSchema.parse(await res.json());
    expect(body.error.code).toBe("IMAGE_FORMAT");
    expect(body.error.message).toBe("Dozwolone formaty: JPEG, PNG, WebP");
  });

  it("image over 10 MB -> 413 IMAGE_TOO_LARGE", async () => {
    const big = Buffer.concat([phoneJpg(), Buffer.alloc(10 * 1024 * 1024 + 1024)]);
    const res = await post(formData({}, blob(big)));
    expect(res.status).toBe(413);
    expect(ApiErrorSchema.parse(await res.json()).error.code).toBe("IMAGE_TOO_LARGE");
  });

  it("9.9 MB image is accepted and stored <= 1 MB (C-12)", async () => {
    const target = Math.floor(9.9 * 1024 * 1024);
    const jpg = phoneJpg();
    const padded = Buffer.concat([jpg, Buffer.alloc(target - jpg.length)]);
    expect(padded.length).toBeLessThanOrEqual(10 * 1024 * 1024);
    const res = await post(formData({}, blob(padded)));
    expect(res.status).toBe(201);
    const { caseId } = (await res.json()) as { caseId: string };
    const view = await getView(caseId);
    expect(view.image.bytes).toBeLessThanOrEqual(1_048_576);
    expect(view.image.originalType).toBe("jpeg");
  });

  it("no order: warning 'Brak weryfikacji zamówienia', productId resolved by name, effective date = form date", async () => {
    const p = raw.prepare("SELECT id, name, category FROM products ORDER BY id LIMIT 1").get() as { id: number; name: string; category: string };
    const res = await post(formData({ modelName: p.name.toUpperCase(), category: p.category, purchaseDate: "2026-06-20" }));
    expect(res.status).toBe(201);
    const { caseId } = (await res.json()) as { caseId: string };
    const view = await getView(caseId);
    expect(view.form.orderId).toBeNull();
    expect(view.form.productId).toBe(p.id);
    expect(view.form.effectivePurchaseDate).toBe("2026-06-20");
    expect(view.warnings.map((w) => w.messagePl)).toContain("Brak weryfikacji zamówienia");
  });

  it("no order and unknown model name: productId stays null", async () => {
    const res = await post(formData({ modelName: "Zupełnie nieznany model" }));
    expect(res.status).toBe(201);
    const { caseId } = (await res.json()) as { caseId: string };
    expect((await getView(caseId)).form.productId).toBeNull();
  });

  it("orderId not found -> 404 ORDER_NOT_FOUND and nothing is stored", async () => {
    const before = uploadsCount();
    const res = await post(formData({ orderId: "999999" }));
    expect(res.status).toBe(404);
    expect(ApiErrorSchema.parse(await res.json()).error.code).toBe("ORDER_NOT_FOUND");
    expect(uploadsCount()).toBe(before);
  });

  it("productId outside the order is still created (the rules flag it later)", async () => {
    const res = await post(formData({ orderId: "4868", productId: "99999" }));
    expect(res.status).toBe(201);
  });
});

describe("GET /api/cases/{id} and image", () => {
  it("unknown ids -> 404 CASE_NOT_FOUND", async () => {
    const id = randomUUID();
    for (const h of [caseGET, imageGET]) {
      const res = await h(new Request("http://localhost"), ctx({ id }));
      expect(res.status).toBe(404);
      expect(ApiErrorSchema.parse(await res.json()).error.code).toBe("CASE_NOT_FOUND");
    }
  });

  it("path traversal id -> 404, never a file read", async () => {
    const res = await imageGET(new Request("http://localhost"), ctx({ id: "..\\..\\lab" }));
    expect(res.status).toBe(404);
  });
});

describe("GET /api/cases", () => {
  it("lists newest first with AC-50 fields and paginates with a cursor", async () => {
    const res = await casesGET(new Request("http://localhost/api/cases?limit=2"));
    expect(res.status).toBe(200);
    const page1 = CaseListResponseSchema.parse(await res.json());
    expect(page1.rows).toHaveLength(2);
    expect(page1.rows[0]!.createdAt >= page1.rows[1]!.createdAt).toBe(true);
    expect(page1.rows[0]!).toMatchObject({ analysisStatus: "pending", proposalDecision: null, finalDecision: null });
    expect(page1.rows[0]!.productName).toBeTruthy();
    expect(page1.nextCursor).not.toBeNull();
    const page2 = CaseListResponseSchema.parse(
      await (await casesGET(new Request(`http://localhost/api/cases?limit=2&cursor=${encodeURIComponent(page1.nextCursor!)}`))).json(),
    );
    expect(page2.rows.length).toBeGreaterThan(0);
    expect(page2.rows.map((r) => r.id)).not.toContain(page1.rows[0]!.id);
  });

  it("bad limit -> 400 VALIDATION", async () => {
    const res = await casesGET(new Request("http://localhost/api/cases?limit=abc"));
    expect(res.status).toBe(400);
  });
});

describe("GET /api/meta", () => {
  it("returns Polish labels, business date and enableAnalytics", async () => {
    const res = await metaGET(new Request("http://localhost/api/meta"));
    expect(res.status).toBe(200);
    const meta = MetaResponseSchema.parse(await res.json());
    expect(meta.businessDate).toBe("2026-07-01");
    expect(meta.enableAnalytics).toBe(false);
    expect(meta.caseTypes).toContainEqual({ value: "complaint", label: "Reklamacja" });
    expect(meta.categories).toContainEqual({ value: "smartphone", label: "Smartfon" });
    expect(meta.reasonsByType.return.map((r) => r.value)).toContain("changed mind");
    expect(meta.reasonsByType.complaint.map((r) => r.value)).not.toContain("changed mind");
  });
});
