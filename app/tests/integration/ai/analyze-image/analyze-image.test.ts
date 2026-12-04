import { readFileSync } from "node:fs";
import path from "node:path";
import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, it } from "vitest";
import { createModelFactory } from "@/server/ai/models/factory";
import { analyzeImage, ImageAnalysisFailedError } from "@/server/ai/steps/analyze-image";
import { ImageAnalysisSchema, type ImageAnalysis } from "@/shared";

const recDir = path.resolve(process.cwd(), "tests/fixtures/recordings");
const promptsDir = path.resolve(process.cwd(), "prompts");
const image = { bytes: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]), mediaType: "image/jpeg" as const };

interface Recording {
  status: number;
  body: unknown;
  request: { body: { messages: { role: string; content: unknown }[] } };
}
const load = (name: string): Recording => JSON.parse(readFileSync(path.join(recDir, name), "utf8")) as Recording;

function replayDeps(rec: Recording) {
  const sent: { body: { messages: { role: string; content: unknown }[] } }[] = [];
  const fetchImpl = (async (_url: unknown, init?: RequestInit) => {
    sent.push({ body: JSON.parse(String(init?.body)) as never });
    return new Response(JSON.stringify(rec.body), { status: rec.status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  const { getModel } = createModelFactory({
    config: { models: { vision: "vendor/vision", agent: "x", analytics: "y" }, agentReasoningEffort: "medium" },
    apiKey: "test-key",
    fetch: fetchImpl,
  });
  return { sent, model: getModel("vision").model };
}

const base = { timeoutMs: 20_000, maxInvalidRetries: 1, promptsDir };

function required(a: ImageAnalysis, caseType: "complaint" | "return") {
  expect(a.summaryPl.trim()).not.toBe("");
  expect(a.uncertaintyNote.trim()).not.toBe("");
  if (caseType === "complaint") {
    // AC-14: damage visible, type and location, likely cause, uncertainty
    expect(["yes", "no", "uncertain"]).toContain(a.damageVisible);
    if (a.damageVisible === "yes") {
      expect(a.damageType?.trim()).toBeTruthy();
      expect(a.damageLocation?.trim()).toBeTruthy();
    }
    expect(a.likelyCause).toBeTruthy();
  } else {
    // AC-15: signs of use/damage, complete, original packaging, resellable as new
    expect(a.signsOfUse).toBeTruthy();
    expect(a.appearsComplete).toBeTruthy();
    expect(a.originalPackagingVisible).toBeTruthy();
    expect(a.resellableAsNew).toBeTruthy();
  }
}

describe.each([
  ["vision-complaint.json", "complaint"],
  ["vision-return.json", "return"],
] as const)("analyzeImage replay of %s", (file, caseType) => {
  it("parses the recorded real response into ImageAnalysis with the AC-14/AC-15 elements", async () => {
    const rec = load(file);
    const { model, sent } = replayDeps(rec);
    const out = await analyzeImage({ caseType, image, deps: { ...base, model } });
    expect(ImageAnalysisSchema.safeParse(out.analysis).success).toBe(true);
    required(out.analysis, caseType);
    expect(out.attempts).toBe(1);
    expect(sent).toHaveLength(1);
  });

  it("sends only the fixed prompt and the image (AC-16, TAC-001-02)", async () => {
    const rec = load(file);
    const { model, sent } = replayDeps(rec);
    await analyzeImage({ caseType, image, deps: { ...base, model } });
    const messages = sent[0]!.body.messages;
    expect(messages).toHaveLength(2);
    const user = messages.filter((m) => m.role === "user");
    expect(user).toHaveLength(1);
    expect((user[0]!.content as { type: string }[]).map((p) => p.type)).toEqual(["image_url"]);
    const system = messages.filter((m) => m.role === "system");
    expect(system).toHaveLength(1);
    const sc = system[0]!.content;
    const systemText = typeof sc === "string" ? sc : (sc as { type: string; text: string }[]).map((p) => p.text).join("");
    expect(systemText).toBe(
      readFileSync(path.join(promptsDir, caseType === "complaint" ? "image-complaint.md" : "image-return.md"), "utf8"),
    );
    // The recorded real request had the same shape.
    const recorded = rec.request.body.messages.filter((m) => m.role === "user");
    expect((recorded[0]!.content as { type: string }[]).map((p) => p.type)).toEqual(["image_url"]);
  });
});

const valid: ImageAnalysis = {
  damageVisible: "no",
  damageType: null,
  damageLocation: null,
  likelyCause: "unknown",
  signsOfUse: "no",
  appearsComplete: "yes",
  originalPackagingVisible: "cannot_judge",
  resellableAsNew: "yes",
  visibleText: "",
  uncertaintyNote: "Brak.",
  summaryPl: "Bez uszkodzen.",
};

function mockModel(texts: string[]) {
  let i = 0;
  return new MockLanguageModelV4({
    doGenerate: async () => ({
      content: [{ type: "text" as const, text: texts[Math.min(i++, texts.length - 1)]! }],
      finishReason: { unified: "stop" as const, raw: undefined },
      usage: {
        inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined },
        outputTokens: { total: 20, text: 20, reasoning: undefined },
      },
      warnings: [],
    }),
  });
}

describe("analyzeImage retry on invalid output", () => {
  it("retries once after invalid output and then succeeds", async () => {
    const model = mockModel(['{"nope":1}', JSON.stringify(valid)]);
    const out = await analyzeImage({ caseType: "complaint", image, deps: { ...base, model } });
    expect(out.attempts).toBe(2);
    expect(out.analysis).toEqual(valid);
    expect(model.doGenerateCalls).toHaveLength(2);
  });

  it("fails with IMAGE_ANALYSIS_FAILED after two invalid outputs", async () => {
    const model = mockModel(["not json", '{"damageVisible":"maybe"}']);
    const err = await analyzeImage({ caseType: "return", image, deps: { ...base, model } }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ImageAnalysisFailedError);
    expect((err as ImageAnalysisFailedError).code).toBe("IMAGE_ANALYSIS_FAILED");
    expect(model.doGenerateCalls).toHaveLength(2);
  });

  it("does not retry transport errors", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: async () => {
        throw new Error("boom");
      },
    });
    const err = await analyzeImage({ caseType: "return", image, deps: { ...base, model } }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ImageAnalysisFailedError);
    expect(model.doGenerateCalls).toHaveLength(1);
  });

  it("fails on timeout", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: async (opts) => {
        await new Promise((_, reject) => opts.abortSignal?.addEventListener("abort", () => reject(new Error("aborted"))));
        throw new Error("unreachable");
      },
    });
    const err = await analyzeImage({ caseType: "return", image, deps: { ...base, model, timeoutMs: 30 } }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ImageAnalysisFailedError);
  });
});
