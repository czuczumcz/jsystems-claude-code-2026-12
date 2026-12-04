// T15 integration: POST /api/cases/{id}/chat over a temp DATA_DIR. No OPENROUTER_API_KEY is set, so every external
// step fails locally without a network call: the route must still stream a complete, degraded analysis.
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

const call = (id: string, body: unknown, raw = false) =>
  POST(new Request(`http://localhost/api/cases/${id}/chat`, { method: "POST", body: raw ? (body as string) : JSON.stringify(body) }), {
    params: Promise.resolve({ id }),
  });

/** Parses an SSE body into its JSON events (the trailing [DONE] is dropped). */
async function events(res: Response): Promise<Array<{ type: string; [k: string]: unknown }>> {
  const text = await res.text();
  return text
    .split("\n\n")
    .map((b) => b.replace(/^data: /, "").trim())
    .filter((b) => b !== "" && b !== "[DONE]")
    .map((b) => JSON.parse(b));
}

describe("POST /api/cases/{id}/chat analyze", () => {
  it("streams a degraded analysis as UI message events and stores it (no key: every external step unavailable)", async () => {
    const id = makeCase();
    const res = await call(id, { trigger: "analyze" });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const evs = await events(res);
    const types = evs.map((e) => e.type);
    expect(types[0]).toBe("start");
    expect(types).toContain("data-progress");
    expect(types).toContain("data-panel");
    expect(types).toContain("data-error");
    expect(types.at(-1)).toBe("finish");
    expect(evs[0]).toMatchObject({ messageId: `analysis-${id}` });

    const view = repo.getCaseView(id)!;
    expect(view.analysisStatus).toBe("failed");
    expect(view.steps.map((s) => [s.step, s.status])).toEqual([
      ["image", "failed"],
      ["rules", "ok"],
      ["jev", "failed"],
      ["agent", "failed"],
    ]);
    expect(view.proposalCount).toBe(0);
    expect(view.messages).toHaveLength(1);
  });

  it("a second analyze on the same case is 409 with the shared error body", async () => {
    const id = makeCase();
    await (await call(id, { trigger: "analyze" })).text();
    const res = await call(id, { trigger: "analyze" });
    expect(res.status).toBe(409);
    expect(ApiErrorSchema.parse(await res.json()).error.code).toBe("ANALYSIS_STATE");
  });

  it("analyze while the analysis is running is 409 ANALYSIS_IN_PROGRESS", async () => {
    const id = makeCase();
    expect(repo.claimAnalysis(id, ["pending"])).toBe(true);
    const res = await call(id, { trigger: "analyze" });
    expect(res.status).toBe(409);
    expect(ApiErrorSchema.parse(await res.json()).error.code).toBe("ANALYSIS_IN_PROGRESS");
  });

  it("retry reruns the failed steps (rules reused) and streams again; retry on a pending case is 409", async () => {
    const id = makeCase();
    expect((await call(id, { trigger: "retry" })).status).toBe(409);
    await (await call(id, { trigger: "analyze" })).text();
    const res = await call(id, { trigger: "retry" });
    expect(res.status).toBe(200);
    await res.text();
    const steps = repo.getLatestSteps(id);
    expect(steps.find((s) => s.step === "rules")?.attempt).toBe(1);
    expect(steps.find((s) => s.step === "jev")?.attempt).toBe(2);
    expect(steps.find((s) => s.step === "agent")?.attempt).toBe(2);
    expect(repo.getCaseView(id)!.messages).toHaveLength(1);
  });
});

describe("POST /api/cases/{id}/chat validation", () => {
  it("unknown case is 404", async () => {
    const res = await call("does-not-exist", { trigger: "analyze" });
    expect(res.status).toBe(404);
  });

  it("malformed JSON, missing or unknown trigger are 400", async () => {
    const id = makeCase();
    expect((await call(id, "{nope", true)).status).toBe(400);
    expect((await call(id, {})).status).toBe(400);
    expect((await call(id, { trigger: "submit-message" })).status).toBe(400);
    expect(repo.getCaseView(id)!.analysisStatus).toBe("pending");
  });

  it("malformed messages next to the analysis trigger are 400 and do not claim the case", async () => {
    const id = makeCase();
    const res = await call(id, { trigger: "analyze", messages: [{ role: "assistant", parts: [{ type: "data-panel", data: { nope: 1 } }] }] });
    expect(res.status).toBe(400);
    expect(repo.getCaseView(id)!.analysisStatus).toBe("pending");
  });

  it("the message trigger on a case that was never analysed → 409 ANALYSIS_NOT_FINISHED (T16)", async () => {
    const id = makeCase();
    const res = await call(id, { trigger: "message", messages: [] });
    expect(res.status).toBe(409);
    expect(ApiErrorSchema.parse(await res.json()).error.code).toBe("ANALYSIS_NOT_FINISHED");
  });
});
