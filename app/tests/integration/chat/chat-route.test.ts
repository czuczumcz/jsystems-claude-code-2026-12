// T16 integration: POST /api/cases/{id}/chat with trigger "message" over a temp DATA_DIR. No key is set, so only the
// guard paths (validation, lock, analysis state) are exercised here; streaming is covered in chat-turn/replay tests.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDataDir } from "../../support/db";

const env = createTestDataDir();
process.env.DATA_DIR = env.dataDir;
process.env.BUSINESS_DATE = "2026-07-01";
delete process.env.OPENROUTER_API_KEY;

import { resetConfigCache } from "@/server/config";
import { closeConnections } from "@/server/db/connections";
import { getCaseRepository, type CaseRepository } from "@/server/db/repositories/case-repository";
import { ApiErrorSchema } from "@/shared";

type Handler = (req: Request, ctx: { params: Promise<{ id: string }> }) => Promise<Response>;
let POST: Handler;
let repo: CaseRepository;

beforeAll(async () => {
  resetConfigCache();
  POST = (await import("@/app/api/cases/[id]/chat/route")).POST as Handler;
  repo = getCaseRepository();
});
afterAll(() => {
  closeConnections();
  resetConfigCache();
  env.cleanup();
});

function makeCase(): string {
  const id = randomUUID();
  repo.createCase({
    id,
    submissionId: randomUUID(),
    businessDate: "2026-07-01",
    form: {
      caseType: "complaint",
      orderId: 3164,
      productId: 1,
      customerId: 277,
      category: "laptop",
      modelName: "Nexon X15",
      formPurchaseDate: "2025-10-11",
      effectivePurchaseDate: "2025-10-11",
      reasonCategory: "battery issue",
      description: "Bateria rozładowuje się po około 2 godzinach pracy.",
    },
    image: { path: `uploads/${id}.jpg`, sha256: "abc", originalType: "jpeg", originalBytes: 2000, width: 800, height: 600, bytes: 1000 },
    warnings: [],
  });
  return id;
}

const call = (id: string, body: unknown) =>
  POST(new Request(`http://localhost/api/cases/${id}/chat`, { method: "POST", body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });

const userMsg = (text = "Pytanie") => ({ id: randomUUID(), role: "user", parts: [{ type: "text", text }] });
const codeOf = async (res: Response) => ApiErrorSchema.parse(await res.json()).error.code;

describe("POST /api/cases/{id}/chat message guards", () => {
  it("unknown case is 404", async () => {
    const res = await call("no-such-case", { trigger: "message", messages: [userMsg()] });
    expect(res.status).toBe(404);
  });

  it("a case with a final decision is 409 CASE_LOCKED (AC-48)", async () => {
    const id = makeCase();
    repo.setAnalysisStatus(id, "done");
    repo.saveFinalDecision(id, { finalDecision: "reject", decisionSource: "ai" });
    const res = await call(id, { trigger: "message", messages: [userMsg()] });
    expect(res.status).toBe(409);
    expect(await codeOf(res)).toBe("CASE_LOCKED");
  });

  it("a case whose analysis has not finished is 409", async () => {
    const id = makeCase();
    const res = await call(id, { trigger: "message", messages: [userMsg()] });
    expect(res.status).toBe(409);
    expect(await codeOf(res)).toBe("ANALYSIS_NOT_FINISHED");
    repo.claimAnalysis(id, ["pending"]);
    expect(await codeOf(await call(id, { trigger: "message", messages: [userMsg()] }))).toBe("ANALYSIS_NOT_FINISHED");
  });

  it("missing, malformed or non-user messages are 400 VALIDATION and nothing is stored", async () => {
    const id = makeCase();
    repo.setAnalysisStatus(id, "done");
    for (const messages of [undefined, [], [{ nope: true }], [{ id: "a", role: "assistant", parts: [{ type: "text", text: "x" }] }]]) {
      const res = await call(id, { trigger: "message", messages });
      expect(res.status).toBe(400);
      expect(await codeOf(res)).toBe("VALIDATION");
    }
    expect(repo.getMessages(id)).toHaveLength(0);
  });

  it("a user message id that is already stored is 400", async () => {
    const id = makeCase();
    repo.setAnalysisStatus(id, "done");
    const m = userMsg();
    repo.appendMessages(id, [m as never]);
    expect((await call(id, { trigger: "message", messages: [m] })).status).toBe(400);
  });

  it("a user message longer than the limit is 400", async () => {
    const id = makeCase();
    repo.setAnalysisStatus(id, "done");
    expect((await call(id, { trigger: "message", messages: [userMsg("x".repeat(4001))] })).status).toBe(400);
  });
});
