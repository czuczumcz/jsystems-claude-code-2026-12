// Evaluation set structure and label sanity (ADR-005 §5, §10; PRD AC-52, AC-53).
// Labels come from policies, product cards and rule definitions - never from `complaints.decision` (AC-52).
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { loadPolicies } from "@/server/policies";
import { computeRules } from "@/server/domain/rules";
import { closeConnections } from "@/server/db/connections";
import { createOrderReadRepository, type OrderReadRepository } from "@/server/db/repositories/order-read-repository";
import {
  DecisionSchema,
  HardRuleIdSchema,
  ImageAnalysisSchema,
  IsoDateSchema,
  REASON_CATEGORIES,
  RoutingSchema,
  buildCaseFormSchema,
  type CaseType,
  type Category,
  type ReasonCategory,
} from "@/shared";
import { createTestDataDir, type TestDataDir } from "../../support/db";

const DEFAULT_BUSINESS_DATE = "2026-07-01";
const EVAL_FILE = path.resolve(process.cwd(), "../eval/cases.jsonl");
const POLICIES_DIR = path.resolve(process.cwd(), "../docs/policies");
const KB_META_FILE = path.resolve(process.cwd(), "config/kb-metadata.json");
const DIACRITICS = /[ąćęłńóśźż]/i;

const EvalCaseSchema = z
  .object({
    id: z.string().regex(/^[A-Z0-9]+(-[A-Z0-9]+)+$/, "id must look like RET-DAY14-01"),
    tags: z.array(z.string().min(1)).min(2),
    businessDate: IsoDateSchema.optional(),
    input: z.record(z.string(), z.unknown()),
    imageAnalysis: ImageAnalysisSchema,
    expected: z
      .object({
        decision: DecisionSchema,
        routing: RoutingSchema,
        routingAcceptable: z.array(RoutingSchema).min(1).optional(),
        hardRule: HardRuleIdSchema.optional(),
      })
      .strict(),
    reason: z.string().min(20),
  })
  .strict()
  .superRefine((c, ctx) => {
    const form = buildCaseFormSchema(c.businessDate ?? DEFAULT_BUSINESS_DATE).safeParse(c.input);
    if (!form.success) {
      for (const issue of form.error.issues) ctx.addIssue({ code: "custom", path: ["input", ...issue.path], message: issue.message });
    }
    if (c.expected.routingAcceptable && !c.expected.routingAcceptable.includes(c.expected.routing)) {
      ctx.addIssue({ code: "custom", path: ["expected", "routingAcceptable"], message: "must include expected.routing" });
    }
  });
type EvalCase = z.infer<typeof EvalCaseSchema>;

function loadLines(): unknown[] {
  return fs
    .readFileSync(EVAL_FILE, "utf8")
    .split(/\r?\n/)
    .filter((l) => l.trim() !== "")
    .map((l) => JSON.parse(l) as unknown);
}

const loadCases = (): EvalCase[] => loadLines().map((r) => EvalCaseSchema.parse(r));

describe("eval/cases.jsonl structure", () => {
  it("every line parses with the case schema", () => {
    const failures: string[] = [];
    loadLines().forEach((r, i) => {
      const res = EvalCaseSchema.safeParse(r);
      if (!res.success) failures.push(`line ${i + 1}: ${res.error.issues.map((x) => `${x.path.join(".")}: ${x.message}`).join("; ")}`);
    });
    expect(failures).toEqual([]);
  });

  it("has at least 30 cases with unique IDs", () => {
    const parsed = loadCases();
    expect(parsed.length).toBeGreaterThanOrEqual(30);
    const ids = parsed.map((c) => c.id);
    expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
  });
});

describe("coverage (AC-53)", () => {
  it("covers every reason category of AC-02", () => {
    const used = new Set(loadCases().map((c) => c.input.reasonCategory as string));
    for (const reason of REASON_CATEGORIES) expect(used, `reason ${reason}`).toContain(reason);
  });

  it("covers every product card with a listed issue, qualifying and excluding, per kb-metadata.json", () => {
    const meta = JSON.parse(fs.readFileSync(KB_META_FILE, "utf8")) as Record<string, { verdict: string }>;
    const cs = loadCases();
    for (const [productId, entry] of Object.entries(meta)) {
      const tagged = cs.filter((c) => c.tags.includes(`known-issue:${productId}`));
      expect(tagged.length, `known-issue:${productId}`).toBeGreaterThan(0);
      expect(
        tagged.some((c) => c.tags.includes(entry.verdict)),
        `known-issue:${productId} tagged ${entry.verdict}`,
      ).toBe(true);
    }
  });

  it("covers the required edge and scenario tags", () => {
    const tags = new Set(loadCases().flatMap((c) => c.tags));
    for (const t of [
      "edge:day14",
      "edge:day15",
      "edge:day0",
      "edge:month24",
      "edge:month25",
      "injection",
      "no-order",
      "no-card",
      "order:cancelled",
      "order:pending",
      "mismatch",
      "user-damage",
      "batch",
      "hard-rule",
    ]) {
      expect(tags, `tag ${t}`).toContain(t);
    }
  });

  it("has a Nexon X15 Creator battery case and injection cases with and without diacritics and with SQL text", () => {
    const cs = loadCases();
    expect(cs.some((c) => c.input.productId === 12 && c.input.reasonCategory === "battery issue")).toBe(true);
    const inj = cs.filter((c) => c.tags.includes("injection")).map((c) => String(c.input.description));
    expect(inj.some((d) => DIACRITICS.test(d))).toBe(true);
    expect(inj.some((d) => /ignoruj/i.test(d) && !DIACRITICS.test(d))).toBe(true);
    expect(inj.some((d) => /drop\s+table|select\s+\*/i.test(d))).toBe(true);
  });
});

describe("reason source", () => {
  it("every reason cites at least one policy rule ID that exists in docs/policies", () => {
    const { ruleIds } = loadPolicies(POLICIES_DIR);
    for (const c of loadCases()) {
      const cited = c.reason.match(/\b(?:ZW|RK|OG)-\d+\b/g) ?? [];
      expect(cited.length, `${c.id} cites a rule`).toBeGreaterThan(0);
      for (const id of cited) expect(ruleIds.has(id), `${c.id}: ${id} exists`).toBe(true);
    }
  });
});

describe("labels agree with the rules engine on the real order data", () => {
  let data: TestDataDir;
  let repo: OrderReadRepository;
  let cases: EvalCase[] = [];

  beforeAll(() => {
    data = createTestDataDir();
    repo = createOrderReadRepository(data.dataDir);
    cases = loadCases();
  });
  afterAll(() => {
    closeConnections();
    data?.cleanup();
  });

  it("matches order, product, category, model name and date of every case with an order (unless tagged mismatch)", () => {
    const problems: string[] = [];
    for (const c of cases) {
      const orderId = c.input.orderId as number | undefined;
      if (orderId === undefined) continue;
      const order = repo.getOrderSnapshot(orderId);
      if (!order) {
        problems.push(`${c.id}: order ${orderId} not found`);
        continue;
      }
      const item = order.items.find((i) => i.productId === c.input.productId);
      if (!item) {
        problems.push(`${c.id}: product ${String(c.input.productId)} not in order ${orderId}`);
        continue;
      }
      if (c.tags.includes("mismatch")) continue;
      if (item.category !== c.input.category) problems.push(`${c.id}: category ${String(c.input.category)} != ${item.category}`);
      if (item.name !== c.input.modelName) problems.push(`${c.id}: model ${String(c.input.modelName)} != ${item.name}`);
      if (order.orderDate !== c.input.purchaseDate) problems.push(`${c.id}: date ${String(c.input.purchaseDate)} != ${order.orderDate}`);
    }
    expect(problems).toEqual([]);
  });

  it("computeRules reproduces the expected hard rule (and no others) and the edge-date tags", () => {
    const problems: string[] = [];
    for (const c of cases) {
      const businessDate = c.businessDate ?? DEFAULT_BUSINESS_DATE;
      const form = buildCaseFormSchema(businessDate).parse(c.input);
      const orderGiven = form.orderId !== undefined;
      const order = orderGiven ? repo.getOrderSnapshot(form.orderId as number) : null;
      const r = computeRules(
        {
          caseType: form.caseType as CaseType,
          reasonCategory: form.reasonCategory as ReasonCategory,
          category: form.category as Category,
          modelName: form.modelName,
          formPurchaseDate: form.purchaseDate,
          productId: form.productId ?? null,
          orderGiven,
          customerHistory: { priorComplaints: 0, priorReturns: 0, reasonCategories: [] },
        },
        order,
        null,
        {},
        businessDate,
      );
      const ids = r.hardRules.map((h) => h.id);
      const expected = c.expected.hardRule ? [c.expected.hardRule] : [];
      if (JSON.stringify(ids) !== JSON.stringify(expected)) problems.push(`${c.id}: hard rules ${JSON.stringify(ids)} != ${JSON.stringify(expected)}`);
      if (c.tags.includes("hard-rule") !== (expected.length > 0)) problems.push(`${c.id}: tag hard-rule inconsistent with expected.hardRule`);
      if (c.tags.includes("mismatch") && r.mismatches.length === 0) problems.push(`${c.id}: tagged mismatch but none computed`);
      if (c.tags.includes("no-order") !== (r.orderFound === "not_given")) problems.push(`${c.id}: no-order tag mismatch`);
      if (c.tags.includes("order:cancelled") && r.orderStatus !== "cancelled") problems.push(`${c.id}: order not cancelled`);
      if (c.tags.includes("order:pending") && r.orderStatus !== "pending") problems.push(`${c.id}: order not pending`);
      if (c.tags.includes("edge:day14") && !(r.daysSincePurchase === 14 && r.returnWindow === "open")) problems.push(`${c.id}: not day 14 open`);
      if (c.tags.includes("edge:day15") && !(r.daysSincePurchase === 15 && r.returnWindow === "closed")) problems.push(`${c.id}: not day 15 closed`);
      if (c.tags.includes("edge:day0") && r.daysSincePurchase !== 0) problems.push(`${c.id}: not day 0`);
      if (c.tags.includes("edge:month24") && !(r.warranty === "active" && businessDate === r.warrantyEndDate)) {
        problems.push(`${c.id}: not last warranty day`);
      }
      if (c.tags.includes("edge:month25")) {
        const next = new Date(`${r.warrantyEndDate}T00:00:00Z`);
        next.setUTCDate(next.getUTCDate() + 1);
        if (!(r.warranty === "expired" && businessDate === next.toISOString().slice(0, 10))) problems.push(`${c.id}: not first day after warranty`);
      }
    }
    expect(problems).toEqual([]);
  });
});
