import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  CASE_TYPES,
  CATEGORIES,
  REASONS_BY_TYPE,
  buildCaseFormSchema,
  categoryLabel,
  decisionLabel,
  reasonLabel,
  routingLabel,
  ProposalSchema,
  JevAnswersSchema,
  ImageAnalysisSchema,
  ProgressDataSchema,
  isReasonAllowed,
} from "@/shared";

const BD = "2026-07-01";
const schema = buildCaseFormSchema(BD);

const validComplaint = {
  caseType: "complaint",
  orderId: 3164,
  productId: 1,
  category: "laptop",
  modelName: "Nexon X15",
  purchaseDate: "2025-10-11",
  reasonCategory: "battery issue",
  description: "Bateria trzyma 2 godziny.",
};

describe("enums and labels", () => {
  it("has 2 case types, 7 categories, 6 complaint and 3 return reasons (AC-01, AC-02)", () => {
    expect(CASE_TYPES).toEqual(["complaint", "return"]);
    expect(CATEGORIES).toHaveLength(7);
    expect(REASONS_BY_TYPE.complaint).toHaveLength(6);
    expect(REASONS_BY_TYPE.return).toHaveLength(3);
  });
  it("every enum value has a Polish label (AC-57)", () => {
    for (const c of CATEGORIES) expect(categoryLabel(c)).not.toBe(c);
    for (const r of [...REASONS_BY_TYPE.complaint, ...REASONS_BY_TYPE.return]) expect(reasonLabel(r)).not.toBe(r);
    expect(decisionLabel("partial_refund")).toBe("Częściowy zwrot");
    expect(routingLabel("auto")).toBe("Gotowe do zatwierdzenia");
    expect(routingLabel("human")).toBe("Wymaga oceny człowieka");
    expect(routingLabel("ask_info")).toBe("Potrzebne dodatkowe informacje");
  });
  it("reason allowed only for its case type", () => {
    expect(isReasonAllowed("complaint", "battery issue")).toBe(true);
    expect(isReasonAllowed("return", "battery issue")).toBe(false);
    expect(isReasonAllowed("return", "changed mind")).toBe(true);
  });
});

describe("case form schema", () => {
  it("accepts a valid complaint", () => {
    expect(schema.safeParse(validComplaint).success).toBe(true);
  });
  it("rejects an empty or whitespace complaint description with the Polish message (AC-03)", () => {
    for (const description of ["", "   \n"]) {
      const r = schema.safeParse({ ...validComplaint, description });
      expect(r.success).toBe(false);
      expect(r.error?.issues.find((i) => i.path[0] === "description")?.message).toBe("Opis jest wymagany dla reklamacji");
    }
  });
  it("allows an empty description for a return", () => {
    const r = schema.safeParse({ ...validComplaint, caseType: "return", reasonCategory: "changed mind", description: "" });
    expect(r.success).toBe(true);
  });
  it("rejects a purchase date after the business date (AC-04)", () => {
    const r = schema.safeParse({ ...validComplaint, purchaseDate: "2026-07-02" });
    expect(r.error?.issues.find((i) => i.path[0] === "purchaseDate")?.message).toBe(
      "Data zakupu nie może być późniejsza niż 2026-07-01",
    );
  });
  it("accepts the business date itself (day 0)", () => {
    expect(schema.safeParse({ ...validComplaint, purchaseDate: BD }).success).toBe(true);
  });
  it("rejects an invalid calendar date", () => {
    expect(schema.safeParse({ ...validComplaint, purchaseDate: "2026-02-30" }).success).toBe(false);
  });
  it("rejects a reason that does not belong to the case type", () => {
    const r = schema.safeParse({ ...validComplaint, reasonCategory: "changed mind" });
    expect(r.error?.issues.some((i) => i.path[0] === "reasonCategory")).toBe(true);
  });
  it("order and product are optional", () => {
    const rest: Record<string, unknown> = { ...validComplaint };
    delete rest.orderId;
    delete rest.productId;
    expect(schema.safeParse(rest).success).toBe(true);
  });
  it("requires a model name", () => {
    expect(schema.safeParse({ ...validComplaint, modelName: "  " }).success).toBe(false);
  });
});

describe("AI and data-part schemas", () => {
  it("ProposalSchema requires at least one cited rule and limits the justification", () => {
    const base = {
      decision: "accept",
      citedRuleIds: ["RK-4"],
      knownIssue: { cited: true, productName: "Nexon X15", text: "Degradacja baterii", cardVerdict: "qualifies" },
      justificationPl: "Objawy zgodne z kartą.",
      imageFindingsPl: "Brak uszkodzeń.",
      nextStepsAgent: ["Przyjmij sprzęt"],
      nextStepsCustomer: ["Dostarcz laptop"],
      customerQuestions: [],
      conflictNotePl: null,
      injectionSuspected: false,
    };
    expect(ProposalSchema.safeParse(base).success).toBe(true);
    expect(ProposalSchema.safeParse({ ...base, citedRuleIds: [] }).success).toBe(false);
    expect(ProposalSchema.safeParse({ ...base, justificationPl: "x".repeat(1501) }).success).toBe(false);
  });
  it("JevAnswersSchema accepts noul/choice/refusal and rejects invalid shapes", () => {
    const ok = {
      known_issue_match: { noul: 0.8 },
      user_caused_damage: { type: "refusal" },
      recommended_decision: { choice: "accept", probabilities: { reject: 0.1, partial_refund: 0.1, accept: 0.8 }, confidence: 0.8 },
      next_step: {
        choice: "send_to_human",
        probabilities: { send_to_human: 0.7, ask_customer: 0.2, decide_automatically: 0.1 },
        confidence: 0.7,
      },
    };
    expect(JevAnswersSchema.safeParse(ok).success).toBe(true);
    // Real capture (T09, tests/fixtures/recordings/jev-complaint-ok.json): every answer carries `type`.
    const recording = JSON.parse(
      readFileSync(path.join(process.cwd(), "tests/fixtures/recordings/jev-complaint-ok.json"), "utf8"),
    ) as { body: { answers: unknown } };
    expect(JevAnswersSchema.safeParse(recording.body.answers).success).toBe(true);
    // A refusal must say `type: "refusal"`; an untyped object is not a refusal.
    expect(JevAnswersSchema.safeParse({ ...ok, user_caused_damage: { refusal: "x" } }).success).toBe(false);
    // `type` must agree with the answer shape.
    expect(JevAnswersSchema.safeParse({ ...ok, known_issue_match: { type: "choice", noul: 0.5 } }).success).toBe(false);
    expect(JevAnswersSchema.safeParse({ ...ok, known_issue_match: { noul: 1.2 } }).success).toBe(false);
    const missing: Record<string, unknown> = { ...ok };
    delete missing.next_step;
    expect(JevAnswersSchema.safeParse(missing).success).toBe(false);
    expect(
      JevAnswersSchema.safeParse({ ...ok, recommended_decision: { ...ok.recommended_decision, choice: "maybe" } }).success,
    ).toBe(false);
    expect(
      JevAnswersSchema.safeParse({
        ...ok,
        recommended_decision: { choice: "accept", probabilities: { accept: 0.9 }, confidence: 0.9 },
      }).success,
    ).toBe(false);
  });
  it("ImageAnalysisSchema requires a Polish summary", () => {
    const img = {
      damageVisible: "no",
      damageType: null,
      damageLocation: null,
      likelyCause: "unknown",
      signsOfUse: "no",
      appearsComplete: "cannot_judge",
      originalPackagingVisible: "cannot_judge",
      resellableAsNew: "uncertain",
      visibleText: "",
      uncertaintyNote: "Zdjęcie z jednej strony.",
      summaryPl: "Urządzenie bez widocznych uszkodzeń.",
    };
    expect(ImageAnalysisSchema.safeParse(img).success).toBe(true);
    expect(ImageAnalysisSchema.safeParse({ ...img, summaryPl: "" }).success).toBe(false);
  });
  it("ProgressDataSchema has the four steps", () => {
    expect(
      ProgressDataSchema.safeParse({ steps: { image: "done", rules: "done", jev: "unavailable", agent: "running" } }).success,
    ).toBe(true);
  });
});
