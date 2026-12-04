// T17 integration: POST /api/cases/{id}/decision over a temp DATA_DIR (real repository, no mocks).
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createTestDataDir } from "../../../support/db";

const env = createTestDataDir();
process.env.DATA_DIR = env.dataDir;
process.env.BUSINESS_DATE = "2026-07-01";

import { closeConnections } from "@/server/db/connections";
import { resetConfigCache } from "@/server/config";
import { getCaseRepository, type CaseRepository, type NewProposal } from "@/server/db/repositories/case-repository";
import { ApiErrorSchema, FinalDecisionSchema } from "@/shared";

type Handler = (req: Request, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>;
let decisionPOST: Handler;
let repo: CaseRepository;

beforeAll(async () => {
  resetConfigCache();
  decisionPOST = (await import("@/app/api/cases/[id]/decision/route")).POST as Handler;
  repo = getCaseRepository();
});
afterAll(() => {
  closeConnections();
  resetConfigCache();
  env.cleanup();
});

function makeCase(withProposal = true, decision: NewProposal["decision"] = "partial_refund"): string {
  const id = randomUUID();
  repo.createCase({
    id,
    submissionId: randomUUID(),
    businessDate: "2026-07-01",
    form: {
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
    },
    image: { path: `uploads/${id}.jpg`, sha256: "abc", originalType: "jpeg", originalBytes: 2000, width: 800, height: 600, bytes: 1000 },
    warnings: [],
  });
  if (withProposal) {
    repo.saveProposal(
      id,
      {
        decision,
        citedRuleIds: ["ZW-1"],
        knownIssue: { cited: false, productName: null, text: null, cardVerdict: "not_applicable" },
        justificationPl: "Uzasadnienie",
        imageFindingsPl: "",
        nextStepsAgent: [],
        nextStepsCustomer: [],
        customerQuestions: [],
        conflictNotePl: null,
        injectionSuspected: false,
        agentDecision: decision,
        routing: "human",
        routingReasons: [],
        hardRuleOverride: null,
        conflict: false,
        conflicts: [],
      },
      "pipeline",
    );
  }
  return id;
}

const post = (id: string, body: unknown) =>
  decisionPOST(
    new Request(`http://localhost/api/cases/${id}/decision`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) },
  );

describe("POST /api/cases/{id}/decision", () => {
  it("confirm -> 200, decision from the current proposal, source ai, proposalId set", async () => {
    const id = makeCase();
    const res = await post(id, { action: "confirm" });
    expect(res.status).toBe(200);
    const body = FinalDecisionSchema.parse(await res.json());
    expect(body.finalDecision).toBe("partial_refund");
    expect(body.decisionSource).toBe("ai");
    expect(body.proposalId).toBe(repo.getCurrentProposal(id)?.id);
    expect(repo.getFinalDecision(id)?.decisionSource).toBe("ai");
  });

  it("override with a 9-char reason -> 400 VALIDATION with the Polish message, nothing stored", async () => {
    const id = makeCase();
    const res = await post(id, { action: "override", decision: "reject", reason: "123456789" });
    expect(res.status).toBe(400);
    const body = ApiErrorSchema.parse(await res.json());
    expect(body.error.code).toBe("VALIDATION");
    expect(body.error.fieldErrors?.reason).toBe("Powód musi mieć co najmniej 10 znaków");
    expect(repo.getFinalDecision(id)).toBeNull();
  });

  it("override with 15 chars -> 200, source human, trimmed reason stored", async () => {
    const id = makeCase();
    const res = await post(id, { action: "override", decision: "reject", reason: "  Klient nie dostarczył dowodu  " });
    expect(res.status).toBe(200);
    const body = FinalDecisionSchema.parse(await res.json());
    expect(body).toMatchObject({ finalDecision: "reject", decisionSource: "human", overrideReason: "Klient nie dostarczył dowodu" });
    expect(repo.getFinalDecision(id)?.overrideReason).toBe("Klient nie dostarczył dowodu");
  });

  it("override works without a proposal", async () => {
    const id = makeCase(false);
    const res = await post(id, { action: "override", decision: "accept", reason: "Decyzja ręczna bez propozycji" });
    expect(res.status).toBe(200);
    expect(FinalDecisionSchema.parse(await res.json()).proposalId).toBeNull();
  });

  it("second decision -> 409 CASE_LOCKED and the first stays", async () => {
    const id = makeCase();
    expect((await post(id, { action: "confirm" })).status).toBe(200);
    const res = await post(id, { action: "override", decision: "reject", reason: "Zmiana zdania po fakcie" });
    expect(res.status).toBe(409);
    const body = ApiErrorSchema.parse(await res.json());
    expect(body.error.code).toBe("CASE_LOCKED");
    expect(body.error.message).toBe("Sprawa jest zamknięta — decyzja końcowa została już zapisana.");
    expect(repo.getFinalDecision(id)?.decisionSource).toBe("ai");
  });

  it("confirm without a proposal -> 409 NO_PROPOSAL", async () => {
    const id = makeCase(false);
    const res = await post(id, { action: "confirm" });
    expect(res.status).toBe(409);
    expect(ApiErrorSchema.parse(await res.json()).error.code).toBe("NO_PROPOSAL");
    expect(repo.getFinalDecision(id)).toBeNull();
  });

  it("unknown case id -> 404 CASE_NOT_FOUND (also for a malformed id)", async () => {
    for (const id of [randomUUID(), "../x"]) {
      const res = await post(id, { action: "confirm" });
      expect(res.status).toBe(404);
      expect(ApiErrorSchema.parse(await res.json()).error.code).toBe("CASE_NOT_FOUND");
    }
  });

  it("malformed JSON and unknown action -> 400 VALIDATION", async () => {
    const id = makeCase();
    for (const body of ["{not json", { action: "nope" }, {}]) {
      const res = await post(id, body);
      expect(res.status).toBe(400);
      expect(ApiErrorSchema.parse(await res.json()).error.code).toBe("VALIDATION");
    }
  });
});
