import "server-only";
import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { getConfig } from "@/server/config";
import { getCaseRepository, type CaseRepository } from "@/server/db/repositories/case-repository";
import { getOrderReadRepository, type OrderReadRepository } from "@/server/db/repositories/order-read-repository";
import { computeRules } from "@/server/domain/rules";
import { processUpload, readCaseImage, storeCaseImage, type ImageLimits } from "@/server/images";
import { resolveProductByName } from "@/server/kb";
import {
  CASE_TYPES,
  CASE_TYPE_LABELS,
  CATEGORIES,
  CATEGORY_LABELS,
  FORM_MESSAGES,
  REASONS_BY_TYPE,
  REASON_LABELS,
  buildCaseFormSchema,
  categoryLabel,
  type CaseListResponse,
  type CaseView,
  type KbMetadata,
  type MetaResponse,
  type OrderResponse,
  type OrderSnapshot,
  type Warning,
} from "@/shared";
import { ApiException } from "./http";

// Case APIs (ADR-000 §4, §6): thin route handlers call these functions with explicit dependencies.

export interface CaseServiceDeps {
  dataDir: string;
  businessDate: string;
  enableAnalytics: boolean;
  limits: ImageLimits;
  kbMetadata: KbMetadata;
  orders: OrderReadRepository;
  cases: CaseRepository;
}

/** Process-wide dependencies from `getConfig()` (the case repository runs first: it creates and migrates app.db). */
export function getCaseServiceDeps(): CaseServiceDeps {
  const config = getConfig();
  const cases = getCaseRepository();
  return {
    dataDir: config.dataDir,
    businessDate: config.businessDate,
    enableAnalytics: config.enableAnalytics,
    limits: config.decision.images,
    kbMetadata: config.kbMetadata,
    orders: getOrderReadRepository(),
    cases,
  };
}

const CASE_ID_RE = /^[A-Za-z0-9_-]+$/;

// --- orders ------------------------------------------------------------------------------------------------

export function parseOrderId(raw: string): number {
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(Number(raw)) || Number(raw) <= 0) {
    throw new ApiException(400, "VALIDATION", "Numer zamówienia musi być dodatnią liczbą całkowitą", {
      orderId: "Numer zamówienia musi być dodatnią liczbą całkowitą",
    });
  }
  return Number(raw);
}

export function getOrderWithHistory(deps: Pick<CaseServiceDeps, "orders">, orderId: number): OrderResponse {
  const order = deps.orders.getOrderSnapshot(orderId);
  if (!order) throw new ApiException(404, "ORDER_NOT_FOUND", FORM_MESSAGES.orderNotFound(orderId));
  // History counts cover every order of the customer (AC-09), not only this one.
  return { order, customerHistory: deps.orders.getCustomerHistory(order.customerId) };
}

// --- case creation -----------------------------------------------------------------------------------------

const FORM_FIELDS = ["caseType", "orderId", "productId", "category", "modelName", "purchaseDate", "reasonCategory", "description"] as const;
const SubmissionIdSchema = z.string().uuid("Nieprawidłowy identyfikator zgłoszenia");

function firstErrors(issues: readonly { path: PropertyKey[]; message: string }[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const i of issues) {
    const key = String(i.path[0] ?? "form");
    out[key] ??= i.message;
  }
  return out;
}

function mismatchWarnings(
  deps: CaseServiceDeps,
  order: OrderSnapshot,
  form: z.output<ReturnType<typeof buildCaseFormSchema>>,
  productId: number | null,
): Warning[] {
  // Same computation as the rules step, so the form warning and the rule results cannot disagree.
  const rules = computeRules(
    {
      caseType: form.caseType,
      reasonCategory: form.reasonCategory,
      category: form.category,
      modelName: form.modelName,
      formPurchaseDate: form.purchaseDate,
      productId,
      orderGiven: true,
      customerHistory: { priorComplaints: 0, priorReturns: 0, reasonCategories: [] },
    },
    order,
    null,
    deps.kbMetadata,
    deps.businessDate,
  );
  return rules.mismatches.map((m) => {
    switch (m.field) {
      case "purchaseDate":
        return { code: "MISMATCH_PURCHASE_DATE", messagePl: `Data zakupu: formularz ${m.formValue}, zamówienie ${m.orderValue}` };
      case "category":
        return {
          code: "MISMATCH_CATEGORY",
          messagePl: `Kategoria: formularz ${categoryLabel(m.formValue)}, zamówienie ${categoryLabel(m.orderValue)}`,
        };
      case "modelName":
        return { code: "MISMATCH_MODEL_NAME", messagePl: `Model: formularz "${m.formValue}", zamówienie "${m.orderValue}"` };
    }
  });
}

export interface CreateCaseResult {
  caseId: string;
  created: boolean;
}

/** Creates a case from a multipart body. No AI calls. Idempotent on `submissionId`. */
export async function createCaseFromFormData(deps: CaseServiceDeps, fd: FormData): Promise<CreateCaseResult> {
  const raw: Record<string, unknown> = {};
  for (const k of FORM_FIELDS) {
    const v = fd.get(k);
    raw[k] = typeof v === "string" ? v : undefined;
  }
  const parsed = buildCaseFormSchema(deps.businessDate).safeParse(raw);
  const sub = SubmissionIdSchema.safeParse(fd.get("submissionId"));
  const imageField = fd.get("image");
  const errors: Record<string, string> = {};
  if (!sub.success) errors.submissionId = sub.error.issues[0]?.message ?? "Nieprawidłowy identyfikator zgłoszenia";
  if (!parsed.success) Object.assign(errors, firstErrors(parsed.error.issues));
  if (imageField === null || typeof imageField === "string" || imageField.size === 0) errors.image = FORM_MESSAGES.imageRequired;
  if (!parsed.success || !sub.success || imageField === null || typeof imageField === "string" || Object.keys(errors).length > 0) {
    throw new ApiException(400, "VALIDATION", "Formularz zawiera błędy. Popraw zaznaczone pola.", errors);
  }
  const form = parsed.data;

  let order: OrderSnapshot | null = null;
  if (form.orderId !== undefined) {
    order = deps.orders.getOrderSnapshot(form.orderId);
    if (!order) throw new ApiException(404, "ORDER_NOT_FOUND", FORM_MESSAGES.orderNotFound(form.orderId));
  }

  // The product id comes from the picker when an order is loaded; otherwise (or when absent) resolve the typed name.
  const productId =
    form.productId ??
    resolveProductByName(
      form.modelName,
      deps.orders.listProducts().map((p) => ({ productId: p.id, name: p.name })),
    );

  const warnings: Warning[] = order
    ? mismatchWarnings(deps, order, form, productId)
    : [{ code: "NO_ORDER", messagePl: "Brak weryfikacji zamówienia" }];

  const upload = Buffer.from(await imageField.arrayBuffer());
  let processed;
  try {
    processed = await processUpload(upload, deps.limits);
  } catch {
    // Valid magic bytes but undecodable content.
    throw new ApiException(415, "IMAGE_FORMAT", FORM_MESSAGES.imageFormat);
  }
  if (!processed.ok) throw new ApiException(processed.status, processed.code, processed.messagePl);

  const caseId = randomUUID();
  const stored = await storeCaseImage(deps.dataDir, caseId, processed);
  const storedAbs = path.join(deps.dataDir, stored.relativePath);
  let result: CreateCaseResult;
  try {
    result = deps.cases.createCase({
      id: caseId,
      submissionId: sub.data,
      businessDate: deps.businessDate,
      form: {
        caseType: form.caseType,
        orderId: order ? order.orderId : null,
        productId,
        customerId: order ? order.customerId : null,
        category: form.category,
        modelName: form.modelName,
        formPurchaseDate: form.purchaseDate,
        effectivePurchaseDate: order ? order.orderDate : form.purchaseDate,
        reasonCategory: form.reasonCategory,
        description: form.description,
      },
      image: {
        path: stored.relativePath,
        sha256: stored.sha256,
        originalType: processed.originalType,
        originalBytes: processed.originalBytes,
        width: processed.width,
        height: processed.height,
        bytes: processed.bytes,
      },
      warnings,
    });
  } catch (err) {
    await rm(storedAbs, { force: true });
    throw err;
  }
  if (!result.created) {
    // Repeated submission: the earlier case keeps its own image; drop the one stored under the new id.
    await rm(storedAbs, { force: true });
  }
  return result;
}

// --- reads -------------------------------------------------------------------------------------------------

export function getCaseViewOrThrow(deps: Pick<CaseServiceDeps, "cases">, caseId: string): CaseView {
  const view = CASE_ID_RE.test(caseId) ? deps.cases.getCaseView(caseId) : null;
  if (!view) throw new ApiException(404, "CASE_NOT_FOUND", "Nie znaleziono sprawy");
  return view;
}

export async function getCaseImageBytes(deps: Pick<CaseServiceDeps, "cases" | "dataDir">, caseId: string): Promise<Buffer> {
  getCaseViewOrThrow(deps, caseId);
  try {
    return await readCaseImage(deps.dataDir, `uploads/${caseId}.jpg`);
  } catch {
    throw new ApiException(404, "CASE_NOT_FOUND", "Nie znaleziono zdjęcia sprawy");
  }
}

export function listCases(deps: Pick<CaseServiceDeps, "cases">, params: URLSearchParams): CaseListResponse {
  const limitRaw = params.get("limit");
  let limit: number | undefined;
  if (limitRaw !== null && limitRaw !== "") {
    limit = Number(limitRaw);
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
      throw new ApiException(400, "VALIDATION", "Limit musi być liczbą od 1 do 200", { limit: "Limit musi być liczbą od 1 do 200" });
    }
  }
  const cursor = params.get("cursor") || null;
  try {
    return deps.cases.listCases({ limit, cursor });
  } catch (err) {
    if (cursor) throw new ApiException(400, "VALIDATION", "Nieprawidłowy kursor", { cursor: "Nieprawidłowy kursor" });
    throw err;
  }
}

export function getMeta(deps: Pick<CaseServiceDeps, "businessDate" | "enableAnalytics">): MetaResponse {
  return {
    businessDate: deps.businessDate,
    caseTypes: CASE_TYPES.map((value) => ({ value, label: CASE_TYPE_LABELS[value] })),
    categories: CATEGORIES.map((value) => ({ value, label: CATEGORY_LABELS[value] })),
    reasonsByType: {
      complaint: REASONS_BY_TYPE.complaint.map((value) => ({ value, label: REASON_LABELS[value] })),
      return: REASONS_BY_TYPE.return.map((value) => ({ value, label: REASON_LABELS[value] })),
    },
    enableAnalytics: deps.enableAnalytics,
  };
}
