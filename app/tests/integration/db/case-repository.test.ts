import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeConnections } from "@/server/db/connections";
import { CaseRepositoryError, createCaseRepository, type CaseRepository, type NewCaseInput, type NewProposal } from "@/server/db/repositories/case-repository";
import { CaseViewSchema, type CaseFormData } from "@/shared";
import { createTestDataDir } from "../../support/db";

const env = createTestDataDir();
let repo: CaseRepository;

beforeAll(() => {
  repo = createCaseRepository(env.dataDir);
});
afterAll(() => {
  closeConnections();
  env.cleanup();
});

function form(over: Partial<CaseFormData> = {}): CaseFormData {
  return {
    caseType: "complaint",
    orderId: 1,
    productId: 1,
    customerId: 681,
    category: "laptop",
    modelName: "Nexon X15",
    formPurchaseDate: "2026-01-10",
    effectivePurchaseDate: "2026-01-10",
    reasonCategory: "battery issue",
    description: "Bateria pada po godzinie",
    ...over,
  };
}

function newCase(over: Partial<NewCaseInput> = {}, formOver: Partial<CaseFormData> = {}): NewCaseInput {
  const id = randomUUID();
  return {
    id,
    submissionId: randomUUID(),
    businessDate: "2026-07-01",
    form: form(formOver),
    image: { path: `uploads/${id}.jpg`, sha256: "abc", originalType: "jpeg", originalBytes: 2000, width: 800, height: 600, bytes: 1000 },
    warnings: [],
    ...over,
  };
}

function proposal(over: Partial<NewProposal> = {}): NewProposal {
  return {
    decision: "accept",
    citedRuleIds: ["ZW-1"],
    knownIssue: { cited: false, productName: null, text: null, cardVerdict: "not_applicable" },
    justificationPl: "Uzasadnienie",
    imageFindingsPl: "",
    nextStepsAgent: [],
    nextStepsCustomer: [],
    customerQuestions: [],
    conflictNotePl: null,
    injectionSuspected: false,
    agentDecision: "accept",
    routing: "auto",
    routingReasons: [],
    hardRuleOverride: null,
    conflict: false,
    conflicts: [],
    ...over,
  };
}

describe("createCase", () => {
  it("is idempotent on submission_id: one row, same id, created=false the second time", () => {
    const input = newCase();
    const first = repo.createCase(input);
    const second = repo.createCase({ ...newCase(), submissionId: input.submissionId });
    expect(first).toEqual({ caseId: input.id, created: true });
    expect(second).toEqual({ caseId: input.id, created: false });
    expect(repo.countCases()).toBeGreaterThanOrEqual(1);
    const rows = repo.listCases({ limit: 100 }).rows.filter((r) => r.id === input.id);
    expect(rows).toHaveLength(1);
  });

  it("starts with analysisStatus pending and stores warnings", () => {
    const input = newCase({ warnings: [{ code: "MISMATCH", messagePl: "Niezgodność" }] });
    repo.createCase(input);
    const view = repo.getCaseView(input.id!);
    expect(view?.analysisStatus).toBe("pending");
    expect(view?.warnings).toEqual([{ code: "MISMATCH", messagePl: "Niezgodność" }]);
    expect(view?.image).toEqual({ width: 800, height: 600, bytes: 1000, originalType: "jpeg" });
  });

  it("generates an id when none is given", () => {
    const { caseId, created } = repo.createCase(newCase({ id: undefined }));
    expect(created).toBe(true);
    expect(caseId).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe("claimAnalysis / setAnalysisStatus", () => {
  it("two claims: exactly one true", () => {
    const { caseId } = repo.createCase(newCase());
    const results = [repo.claimAnalysis(caseId, ["pending"]), repo.claimAnalysis(caseId, ["pending"])];
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(repo.getCaseView(caseId)?.analysisStatus).toBe("running");
  });

  it("from done -> false; unknown case -> false", () => {
    const { caseId } = repo.createCase(newCase());
    expect(repo.claimAnalysis(caseId, ["pending"])).toBe(true);
    repo.setAnalysisStatus(caseId, "done");
    expect(repo.claimAnalysis(caseId, ["pending"])).toBe(false);
    expect(repo.claimAnalysis(randomUUID(), ["pending"])).toBe(false);
  });

  it("retry can claim from failed / done_with_failures", () => {
    const { caseId } = repo.createCase(newCase());
    repo.setAnalysisStatus(caseId, "done_with_failures");
    expect(repo.claimAnalysis(caseId, ["failed", "done_with_failures"])).toBe(true);
  });
});

describe("steps", () => {
  it("auto-increments attempt per step and returns the latest of each step", () => {
    const { caseId } = repo.createCase(newCase());
    const base = { caseId, startedAt: "2026-07-01T10:00:00.000Z", finishedAt: "2026-07-01T10:00:01.000Z" };
    expect(repo.saveStep({ ...base, step: "image", status: "failed", errorCode: "TIMEOUT", errorMessage: "slow" })).toBe(1);
    expect(repo.saveStep({ ...base, step: "image", status: "ok", output: { summaryPl: "ok" }, modelId: "m", promptVersion: "v1" })).toBe(2);
    expect(repo.saveStep({ ...base, step: "rules", status: "ok", output: { a: 1 } })).toBe(1);
    const steps = repo.getLatestSteps(caseId);
    expect(steps.map((s) => [s.step, s.attempt, s.status])).toEqual([
      ["image", 2, "ok"],
      ["rules", 1, "ok"],
    ]);
    expect(steps[0]).toMatchObject({ output: { summaryPl: "ok" }, modelId: "m", promptVersion: "v1", errorCode: null });
  });
});

describe("proposals", () => {
  it("assigns seq automatically; current is the highest seq; chat revisions keep source", () => {
    const { caseId } = repo.createCase(newCase());
    expect(repo.getCurrentProposal(caseId)).toBeNull();
    const p1 = repo.saveProposal(caseId, proposal(), "pipeline");
    const p2 = repo.saveProposal(caseId, proposal({ decision: "reject", agentDecision: "reject", routing: "human" }), "chat");
    expect([p1.sequence, p2.sequence]).toEqual([1, 2]);
    expect(p2.id).toBeGreaterThan(p1.id);
    const cur = repo.getCurrentProposal(caseId)!;
    expect(cur.id).toBe(p2.id);
    expect(cur.proposal).toMatchObject({ decision: "reject", routing: "human", source: "chat", sequence: 2 });
  });
});

describe("messages", () => {
  const msg = (id: string, role: "user" | "assistant", text: string) => ({ id, role, parts: [{ type: "text", text }] });

  it("saveMessages replaces the list; appendMessages continues the sequence and updates a known message id", () => {
    const { caseId } = repo.createCase(newCase());
    repo.saveMessages(caseId, [msg("m1", "user", "a"), msg("m2", "assistant", "b")]);
    repo.appendMessages(caseId, [msg("m3", "user", "c"), msg("m2", "assistant", "b2")]);
    expect(repo.getMessages(caseId).map((m) => [m.id, (m.parts[0] as { text: string }).text])).toEqual([
      ["m1", "a"],
      ["m2", "b2"],
      ["m3", "c"],
    ]);
    repo.saveMessages(caseId, [msg("n1", "user", "z")]);
    expect(repo.getMessages(caseId).map((m) => m.id)).toEqual(["n1"]);
  });
});

describe("saveFinalDecision", () => {
  it("second call -> CASE_LOCKED and the first decision is kept", () => {
    const { caseId } = repo.createCase(newCase());
    const p = repo.saveProposal(caseId, proposal(), "pipeline");
    const first = repo.saveFinalDecision(caseId, { finalDecision: "accept", decisionSource: "ai", proposalId: p.id });
    expect(first).toMatchObject({ finalDecision: "accept", decisionSource: "ai", overrideReason: null, proposalId: p.id });
    expect(() => repo.saveFinalDecision(caseId, { finalDecision: "reject", decisionSource: "human", overrideReason: "valid long reason" })).toThrowError(
      expect.objectContaining({ code: "CASE_LOCKED" }),
    );
    expect(repo.getFinalDecision(caseId)).toMatchObject({ finalDecision: "accept", decisionSource: "ai" });
  });

  it("human without a reason (or shorter than 10 chars) fails and does not lock the case", () => {
    const { caseId } = repo.createCase(newCase());
    for (const reason of [undefined, null, "", "short", "         a        "]) {
      expect(() => repo.saveFinalDecision(caseId, { finalDecision: "reject", decisionSource: "human", overrideReason: reason })).toThrow(CaseRepositoryError);
    }
    expect(repo.getFinalDecision(caseId)).toBeNull();
    const ok = repo.saveFinalDecision(caseId, { finalDecision: "reject", decisionSource: "human", overrideReason: "  uzasadniona zmiana  " });
    expect(ok.overrideReason).toBe("uzasadniona zmiana");
    expect(ok.decisionSource).toBe("human");
  });

  it("unknown case -> CASE_NOT_FOUND", () => {
    expect(() => repo.saveFinalDecision(randomUUID(), { finalDecision: "accept", decisionSource: "ai" })).toThrowError(
      expect.objectContaining({ code: "CASE_NOT_FOUND" }),
    );
  });
});

describe("getCaseView", () => {
  it("returns null for an unknown id and a schema-valid CaseView otherwise", () => {
    expect(repo.getCaseView(randomUUID())).toBeNull();
    const { caseId } = repo.createCase(newCase());
    repo.saveStep({ caseId, step: "jev", status: "failed", startedAt: "2026-07-01T10:00:00.000Z", finishedAt: null, errorCode: "JEV_DOWN", errorMessage: "x" });
    const p = repo.saveProposal(caseId, proposal(), "pipeline");
    repo.saveMessages(caseId, [{ id: "m1", role: "user", parts: [{ type: "text", text: "hi" }] }]);
    repo.saveFinalDecision(caseId, { finalDecision: "accept", decisionSource: "ai", proposalId: p.id });
    const view = repo.getCaseView(caseId)!;
    expect(CaseViewSchema.safeParse(view).success).toBe(true);
    expect(view).toMatchObject({
      id: caseId,
      proposalId: p.id,
      proposalCount: 1,
      ruleResults: null,
      jev: null,
      imageAnalysis: null,
      form: { caseType: "complaint", orderId: 1, customerId: 681, reasonCategory: "battery issue" },
      finalDecision: { finalDecision: "accept", decisionSource: "ai" },
    });
    expect(view.steps).toHaveLength(1);
    expect(view.messages).toHaveLength(1);
  });
});

describe("listCases (AC-50)", () => {
  it("returns the AC-50 columns newest first with product name, latest proposal and final decision", () => {
    const dir = createTestDataDir();
    try {
      const r = createCaseRepository(dir.dataDir);
      const a = r.createCase(newCase({ createdAt: "2026-07-01T10:00:00.000Z" }, { productId: 1 })).caseId;
      const b = r.createCase(newCase({ createdAt: "2026-07-01T11:00:00.000Z" }, { productId: null, modelName: "Nieznany model", caseType: "return", reasonCategory: "changed mind" })).caseId;
      const c = r.createCase(newCase({ createdAt: "2026-07-01T12:00:00.000Z" }, { productId: 2 })).caseId;
      r.saveProposal(a, proposal(), "pipeline");
      const latest = r.saveProposal(a, proposal({ decision: "partial_refund", agentDecision: "partial_refund", routing: "human" }), "chat");
      r.saveFinalDecision(a, { finalDecision: "reject", decisionSource: "human", overrideReason: "powód co najmniej 10", proposalId: latest.id });

      const { rows, nextCursor } = r.listCases({ limit: 50 });
      expect(nextCursor).toBeNull();
      expect(rows.map((x) => x.id)).toEqual([c, b, a]);
      expect(rows[2]).toEqual({
        id: a,
        createdAt: "2026-07-01T10:00:00.000Z",
        caseType: "complaint",
        productName: "Nexon X15",
        reasonCategory: "battery issue",
        proposalDecision: "partial_refund",
        routing: "human",
        finalDecision: "reject",
        decisionSource: "human",
        analysisStatus: "pending",
      });
      expect(rows[1]).toMatchObject({ productName: "Nieznany model", caseType: "return", proposalDecision: null, routing: null, finalDecision: null, decisionSource: null });
      expect(rows[0]?.productName).toBe("Nexon X13 Air");
      expect(r.countCases()).toBe(3);

      const page1 = r.listCases({ limit: 2 });
      expect(page1.rows.map((x) => x.id)).toEqual([c, b]);
      expect(page1.nextCursor).not.toBeNull();
      const page2 = r.listCases({ limit: 2, cursor: page1.nextCursor });
      expect(page2.rows.map((x) => x.id)).toEqual([a]);
      expect(page2.nextCursor).toBeNull();
    } finally {
      closeConnections();
      dir.cleanup();
    }
  });
});
