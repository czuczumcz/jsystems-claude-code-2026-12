// T15 integration: the pipeline service and its UI stream over real recordings (no network, temp DATA_DIR).
import { afterAll, describe, expect, it } from "vitest";
import { createAnalysisStream, analysisMessageId } from "@/server/ai/stream";
import { ApiException } from "@/server/services/case-service/http";
import { runPipeline, type PipelineDeps, type PipelineOverrides } from "@/server/services/pipeline-service";
import { MANDATORY_DISCLAIMER, PanelDataSchema, ProgressDataSchema, type ProgressData } from "@/shared";
import { closeConnections } from "@/server/db/connections";
import {
  createHarness,
  invalidAgentModel,
  jev529,
  loadRecording,
  readChunks,
  syntheticImageAnalysis,
  type Chunk,
  type Script,
} from "./harness";

const h = createHarness();
afterAll(() => {
  closeConnections();
  h.env.cleanup();
});

/** Runs a trigger through the same stream the route builds and returns the emitted chunks. */
async function streamRun(caseId: string, deps: PipelineDeps, trigger: "analyze" | "retry" = "analyze", overrides?: PipelineOverrides) {
  const stream = createAnalysisStream(caseId, (events) => runPipeline(caseId, { trigger, writer: events, deps, overrides }));
  return readChunks(stream);
}

const ofType = (chunks: Chunk[], type: string) => chunks.filter((c) => c.type === type);
const progressOf = (chunks: Chunk[]): ProgressData[] => ofType(chunks, "data-progress").map((c) => ProgressDataSchema.parse(c.data));
const textOf = (chunks: Chunk[]) => ofType(chunks, "text-delta").map((c) => c.delta as string).join("");

describe("happy path (real recordings)", () => {
  const caseId = h.createCase();
  const run = h.deps();
  let chunks: Chunk[];

  it("streams start, 4 progress steps to done, a panel, the message text and finish", async () => {
    chunks = await streamRun(caseId, run.deps);
    const types = chunks.map((c) => c.type);
    expect(types[0]).toBe("start");
    expect(chunks[0]!.messageId).toBe(analysisMessageId(caseId));
    expect(types.at(-1)).toBe("finish");

    const progress = progressOf(chunks);
    // initial all-waiting, then running -> done for each of the four steps (rules is synchronous but still reported)
    expect(progress[0]!.steps).toEqual({ image: "waiting", rules: "waiting", jev: "waiting", agent: "waiting" });
    expect(progress.at(-1)!.steps).toEqual({ image: "done", rules: "done", jev: "done", agent: "done" });
    for (const step of ["image", "rules", "jev", "agent"] as const) {
      const seen = progress.map((p) => p.steps[step]);
      expect(seen).toContain("running");
      expect(seen.lastIndexOf("running")).toBeLessThan(seen.indexOf("done"));
    }

    // progress parts all reuse one id so the client updates a single block; the panel comes after the last progress
    expect(new Set(ofType(chunks, "data-progress").map((c) => c.id)).size).toBe(1);
    const panelIndex = types.indexOf("data-panel");
    expect(panelIndex).toBeGreaterThan(types.lastIndexOf("data-progress"));
    expect(types.indexOf("text-start")).toBeGreaterThan(panelIndex);
    expect(types.filter((t) => t === "text-delta").length).toBeGreaterThan(5);
    expect(types).not.toContain("data-error");

    const panel = PanelDataSchema.parse(ofType(chunks, "data-panel")[0]!.data);
    expect(panel.proposal?.sequence).toBe(1);
    expect(panel.ruleResults?.warranty).toBe("active");
    expect(panel.jev?.judgments).toHaveLength(4);
    expect(panel.steps).toEqual({ image: "ok", jev: "ok", agent: "ok" });
    expect(textOf(chunks).trimEnd().endsWith(MANDATORY_DISCLAIMER)).toBe(true);
  });

  it("stores the case: steps, proposal 1 (pipeline), status done and the first assistant message", () => {
    const view = h.cases.getCaseView(caseId)!;
    expect(view.analysisStatus).toBe("done");
    expect(view.steps.map((s) => [s.step, s.status, s.attempt])).toEqual([
      ["image", "ok", 1],
      ["rules", "ok", 1],
      ["jev", "ok", 1],
      ["agent", "ok", 1],
    ]);
    expect(view.ruleResults).not.toBeNull();
    expect(view.imageAnalysis).not.toBeNull();
    expect(view.jev).not.toBeNull();
    expect(view.proposalCount).toBe(1);
    expect(view.currentProposal).toMatchObject({ sequence: 1, source: "pipeline" });

    expect(view.messages).toHaveLength(1);
    const message = view.messages[0]!;
    expect(message.id).toBe(analysisMessageId(caseId));
    expect(message.role).toBe("assistant");
    expect(message.parts.map((p) => p.type)).toEqual(["data-progress", "data-panel", "text"]);
    // what was streamed is what a reload shows
    expect((message.parts[2] as { text: string }).text).toBe(textOf(chunks));
    expect(message.parts[1]!.data).toEqual(ofType(chunks, "data-panel")[0]!.data);
  });

  it("stores model, prompt version, usage, cost and latency on every external step (TAC-001/002)", () => {
    const rows = h.stepRows(caseId);
    const by = (step: string) => rows.find((r) => r.step === step)!;
    for (const step of ["image", "jev", "agent"]) {
      const r = by(step);
      expect(r.modelId, step).toBeTruthy();
      expect(r.promptVersion, step).toBeTruthy();
      expect(r.usage, step).not.toBeNull();
      expect(r.usage, step).toHaveProperty("costUsd");
      expect(typeof r.usage!.latencyMs, step).toBe("number");
    }
    expect(by("image").usage!.inputTokens).toBeGreaterThan(0);
    expect(by("agent").usage!.outputTokens).toBeGreaterThan(0);
    expect(by("rules").modelId).toBeNull();

    const jev = by("jev");
    expect(jev.modelSnapshot).toBe("typesafe/jev-1.13-20260917");
    expect(typeof jev.usage!.costUsd).toBe("number");
    // TAC-002-05: the thresholds applied are stored with the jev step
    const output = jev.output as { thresholds: unknown; interpreted: { thresholds: unknown }; answers: unknown };
    expect(output.thresholds).toEqual(h.config.decision.thresholds);
    expect(output.interpreted.thresholds).toEqual(h.config.decision.thresholds);
    expect(output.answers).toBeTruthy();
    // the Jev request body (with the description) is stored, the image bytes are not stored anywhere
    expect(JSON.stringify(jev.request)).toContain("customer_report_untrusted");
    expect(JSON.stringify(by("image").request)).not.toContain("ffd8ff");
  });

  it("made exactly one call to each external service", () => {
    expect(run.vision.requests).toHaveLength(1);
    expect(run.jev.requests).toHaveLength(1);
    expect(run.agent.requests).toHaveLength(1);
  });
});

describe("claim (no double runs)", () => {
  it("a second analyze on an analysed case is 409", async () => {
    const caseId = h.createCase();
    const { deps } = h.deps();
    await runPipeline(caseId, { trigger: "analyze", deps });
    const err = await runPipeline(caseId, { trigger: "analyze", deps }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiException);
    expect((err as ApiException).status).toBe(409);
    expect((err as ApiException).code).toBe("ANALYSIS_STATE");
  });

  it("two concurrent analyze calls: exactly one runs, the other gets 409 ANALYSIS_IN_PROGRESS", async () => {
    const caseId = h.createCase();
    const run = h.deps();
    const results = await Promise.allSettled([
      runPipeline(caseId, { trigger: "analyze", deps: run.deps }),
      runPipeline(caseId, { trigger: "analyze", deps: run.deps }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(rejected.reason).toMatchObject({ status: 409, code: "ANALYSIS_IN_PROGRESS" });
    expect(run.agent.requests).toHaveLength(1);
    expect(h.cases.getLatestSteps(caseId)).toHaveLength(4);
  });

  it("retry on a case that was never analysed or is done is 409; unknown case is 404; a locked case is 409", async () => {
    const pending = h.createCase();
    const { deps } = h.deps();
    await expect(runPipeline(pending, { trigger: "retry", deps })).rejects.toMatchObject({ status: 409, code: "ANALYSIS_NOT_STARTED" });
    await runPipeline(pending, { trigger: "analyze", deps });
    await expect(runPipeline(pending, { trigger: "retry", deps })).rejects.toMatchObject({ status: 409, code: "ANALYSIS_STATE" });
    await expect(runPipeline("does-not-exist", { trigger: "analyze", deps })).rejects.toMatchObject({ status: 404 });

    h.cases.saveFinalDecision(pending, { finalDecision: "accept", decisionSource: "ai", proposalId: h.cases.getCurrentProposal(pending)!.id });
    await expect(runPipeline(pending, { trigger: "retry", deps })).rejects.toMatchObject({ status: 409, code: "CASE_LOCKED" });
  });
});

describe("Jev unavailable (529 x 3), then retry", () => {
  const caseId = h.createCase();
  const script: Script = { jev: [jev529(), jev529(), jev529(), { status: 200, body: loadRecording("jev-complaint-ok.json").body }] };
  const run = h.deps(script);

  it("marks jev failed, still runs the agent, routes human and says so in the message", async () => {
    const chunks = await streamRun(caseId, run.deps);
    expect(run.jev.requests).toHaveLength(3); // first call + 2 rate-limit retries
    expect(run.agent.requests).toHaveLength(1);
    const view = h.cases.getCaseView(caseId)!;
    expect(view.analysisStatus).toBe("done_with_failures");
    expect(view.steps.find((s) => s.step === "jev")).toMatchObject({ status: "failed", errorCode: "JEV_HTTP_ERROR" });
    expect(view.jev).toBeNull();
    expect(view.currentProposal?.routing).toBe("human");
    expect(view.currentProposal?.routingReasons.map((r) => r.code)).toContain("JEV_UNAVAILABLE");

    const panel = PanelDataSchema.parse(ofType(chunks, "data-panel")[0]!.data);
    expect(panel.steps.jev).toBe("unavailable");
    expect(progressOf(chunks).at(-1)!.steps).toEqual({ image: "done", rules: "done", jev: "unavailable", agent: "done" });
    expect(textOf(chunks)).toContain("Model Jev niedostępny");
  });

  it("stores the failed jev call with its request, error code and the thresholds in play", () => {
    const failed = h.stepRows(caseId).find((r) => r.step === "jev")!;
    expect(failed.status).toBe("failed");
    expect(failed.modelId).toBeTruthy();
    expect(failed.request).toBeTruthy();
    expect(failed.usage!.thresholds).toEqual(h.config.decision.thresholds);
  });

  it("retry reruns jev + agent only, reusing the stored image and rules outputs", async () => {
    const chunks = await streamRun(caseId, run.deps, "retry");
    // image (1 call) and rules were not rerun; jev ran once more, the agent a second time
    expect(run.vision.requests).toHaveLength(1);
    expect(run.jev.requests).toHaveLength(4);
    expect(run.agent.requests).toHaveLength(2);

    // the retry stream starts with the reused steps already done
    expect(progressOf(chunks)[0]!.steps).toEqual({ image: "done", rules: "done", jev: "waiting", agent: "waiting" });
    expect(progressOf(chunks).at(-1)!.steps).toEqual({ image: "done", rules: "done", jev: "done", agent: "done" });

    const rows = h.stepRows(caseId).map((r) => `${r.step}#${r.attempt}:${r.status}`);
    expect(rows).toEqual(["agent#1:ok", "agent#2:ok", "image#1:ok", "jev#1:failed", "jev#2:ok", "rules#1:ok"]);

    const view = h.cases.getCaseView(caseId)!;
    expect(view.analysisStatus).toBe("done");
    expect(view.jev).not.toBeNull();
    expect(view.proposalCount).toBe(2);
    expect(view.currentProposal).toMatchObject({ sequence: 2, source: "pipeline" });
    // the first assistant message is updated in place, not duplicated
    expect(view.messages).toHaveLength(1);
    expect(view.messages[0]!.id).toBe(analysisMessageId(caseId));
    expect((view.messages[0]!.parts[1]!.data as { jev: unknown }).jev).not.toBeNull();
  });
});

describe("agent invalid twice (TAC-05, AC-45)", () => {
  const caseId = h.createCase();
  const agentModel = invalidAgentModel();
  const run = h.deps({ agentModel });

  it("emits data-error, saves no proposal and no text, status failed, routing human in the panel", async () => {
    const chunks = await streamRun(caseId, run.deps);
    expect(agentModel.doGenerateCalls).toHaveLength(2); // 1 try + 1 retry on invalid output
    const types = chunks.map((c) => c.type);
    expect(types).toContain("data-error");
    expect(types).not.toContain("text-start");
    expect(types.at(-1)).toBe("finish");
    expect(ofType(chunks, "data-error")[0]!.data).toEqual({
      code: "PROPOSAL_FAILED",
      messagePl: "Nie udało się przygotować propozycji decyzji. Spróbuj ponownie lub zdecyduj ręcznie.",
    });
    expect(progressOf(chunks).at(-1)!.steps.agent).toBe("unavailable");

    const view = h.cases.getCaseView(caseId)!;
    expect(view.proposalCount).toBe(0);
    expect(view.currentProposal).toBeNull();
    expect(view.analysisStatus).toBe("failed");
    expect(view.steps.find((s) => s.step === "agent")).toMatchObject({ status: "failed", errorCode: "PROPOSAL_FAILED" });
    // rules, image and jev outputs are kept (PRD 4.8)
    expect(view.ruleResults).not.toBeNull();
    expect(view.jev).not.toBeNull();

    const panel = PanelDataSchema.parse(ofType(chunks, "data-panel")[0]!.data);
    expect(panel.proposal).toBeNull();
    expect(panel.routing).toBe("human");
    expect(panel.steps.agent).toBe("unavailable");
    expect(view.messages[0]!.parts.map((p) => p.type)).toEqual(["data-progress", "data-panel", "data-error"]);
  });

  it("the failed agent attempt is stored with its model and error", () => {
    const agent = h.stepRows(caseId).find((r) => r.step === "agent")!;
    expect(agent).toMatchObject({ status: "failed", modelId: "mock/agent", errorCode: "PROPOSAL_FAILED" });
  });

  it("retry reruns only the agent (jev and image are not called again) and then saves the proposal", async () => {
    const good = h.deps(); // a working agent; image and jev must not be called again, so only its agent log matters
    const before = { vision: run.vision.requests.length, jev: run.jev.requests.length };
    const result = await runPipeline(caseId, { trigger: "retry", deps: good.deps });
    expect(good.agent.requests).toHaveLength(1);
    expect(good.vision.requests).toHaveLength(0);
    expect(good.jev.requests).toHaveLength(0);
    expect(result.rerun).toEqual(["agent"]);
    expect(result.status).toBe("done");
    expect(run.vision.requests).toHaveLength(before.vision);
    expect(run.jev.requests).toHaveLength(before.jev);
    expect(h.cases.getCaseView(caseId)!.proposalCount).toBe(1);
    expect(h.stepRows(caseId).filter((r) => r.step === "agent").map((r) => r.status)).toEqual(["failed", "ok"]);
  });
});

describe("image analysis unavailable", () => {
  it("degrades to a human-routed case with the image marked unavailable; retry reruns image, jev and agent", async () => {
    const caseId = h.createCase();
    const run = h.deps({ vision: [{ status: 500, body: { error: { message: "boom", code: 500 } } }] });
    const chunks = await streamRun(caseId, run.deps);

    const view = h.cases.getCaseView(caseId)!;
    expect(view.analysisStatus).toBe("done_with_failures");
    expect(view.steps.find((s) => s.step === "image")?.status).toBe("failed");
    expect(view.imageAnalysis).toBeNull();
    expect(view.currentProposal?.routing).toBe("human");
    expect(view.currentProposal?.routingReasons.map((r) => r.code)).toContain("IMAGE_UNAVAILABLE");
    expect(PanelDataSchema.parse(ofType(chunks, "data-panel")[0]!.data).steps.image).toBe("unavailable");
    expect(textOf(chunks)).toContain("Analiza zdjęcia była niedostępna");
    // Jev still ran and was told the image is unavailable
    const jevRequest = run.jev.requests[0] as { state: { image_description: unknown } };
    expect(jevRequest.state.image_description).toBe("unavailable");

    const retry = await runPipeline(caseId, { trigger: "retry", deps: h.deps({}).deps });
    expect(retry.rerun).toEqual(["image", "jev", "agent"]);
    expect(retry.status).toBe("done");
    expect(h.stepRows(caseId).find((r) => r.step === "rules" && r.attempt === 2)).toBeUndefined();
  });

  it("an unreadable stored image is the same degradation", async () => {
    const caseId = h.createCase();
    const run = h.deps({}, {
      readImage: async () => {
        throw new Error("ENOENT");
      },
    });
    const result = await runPipeline(caseId, { trigger: "analyze", deps: run.deps });
    expect(result.status).toBe("done_with_failures");
    expect(run.vision.requests).toHaveLength(0);
  });
});

describe("rules step failure is a bug: the run fails", () => {
  it("stores the failed rules step, emits data-error, does not call Jev or the agent, and can be retried", async () => {
    const caseId = h.createCase();
    const run = h.deps({}, {
      orders: {
        getOrderSnapshot: () => {
          throw new Error("order store exploded");
        },
        getCustomerHistory: h.deps().deps.orders.getCustomerHistory,
      },
    });
    const chunks = await streamRun(caseId, run.deps);
    const error = ofType(chunks, "data-error")[0]!.data as { code: string };
    expect(error.code).toBe("RULES_FAILED");
    expect(run.jev.requests).toHaveLength(0);
    expect(run.agent.requests).toHaveLength(0);
    const view = h.cases.getCaseView(caseId)!;
    expect(view.analysisStatus).toBe("failed");
    expect(view.steps.map((s) => [s.step, s.status])).toEqual([
      ["image", "ok"],
      ["rules", "failed"],
    ]);

    const retry = await runPipeline(caseId, { trigger: "retry", deps: h.deps().deps });
    expect(retry.rerun).toEqual(["rules", "jev", "agent"]);
    expect(retry.status).toBe("done");
  });
});

describe("headless eval injection (ADR-005 §5.3)", () => {
  it("an injected imageAnalysis skips the image model call and feeds Jev and the agent", async () => {
    const caseId = h.createCase();
    const run = h.deps();
    const result = await runPipeline(caseId, { trigger: "analyze", deps: run.deps, overrides: { imageAnalysis: syntheticImageAnalysis } });
    expect(result.status).toBe("done");
    expect(run.vision.requests).toHaveLength(0);
    const image = h.stepRows(caseId).find((r) => r.step === "image")!;
    expect(image).toMatchObject({ status: "skipped", modelId: null });
    expect(image.output).toEqual(syntheticImageAnalysis);
    const jevState = (run.jev.requests[0] as { state: { image_description: { summary: string } } }).state;
    expect(jevState.image_description.summary).toBe(syntheticImageAnalysis.summaryPl);
    expect(JSON.stringify(run.agent.requests[0])).toContain(syntheticImageAnalysis.summaryPl);
  });

  it("an injected businessDate changes the rule dates and can trigger a hard rule", async () => {
    const own = h.createCase({ businessDate: "2026-07-01" });
    const shifted = h.createCase({ businessDate: "2026-07-01" });
    const run = h.deps();
    await runPipeline(own, { trigger: "analyze", deps: run.deps });
    const result = await runPipeline(shifted, { trigger: "analyze", deps: run.deps, overrides: { businessDate: "2027-12-01" } });

    const a = h.cases.getCaseView(own)!.ruleResults!;
    const b = h.cases.getCaseView(shifted)!.ruleResults!;
    expect(a.businessDate).toBe("2026-07-01");
    expect(b.businessDate).toBe("2027-12-01");
    expect(b.daysSincePurchase).toBeGreaterThan(a.daysSincePurchase);
    expect(a.warranty).toBe("active");
    expect(b.warranty).toBe("expired");
    expect(b.hardRules.map((r) => r.id)).toContain("HR_WARRANTY");
    expect(result.proposal?.decision).toBe("reject"); // the hard rule wins whatever the agent said
  });
});
