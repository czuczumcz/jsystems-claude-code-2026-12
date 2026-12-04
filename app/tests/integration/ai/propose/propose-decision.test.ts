import { readFileSync } from "node:fs";
import path from "node:path";
import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, it } from "vitest";
import { createModelFactory } from "@/server/ai/models/factory";
import { buildProposalSchema } from "@/server/ai/schemas/proposal";
import {
  proposeDecision,
  ProposalFailedError,
  UNTRUSTED_CLOSE,
  UNTRUSTED_OPEN,
  type ProposeDecisionInput,
} from "@/server/ai/steps/propose-decision";
import { loadPolicies } from "@/server/policies";
import type { CaseForm, ImageAnalysis, InterpretedJev, ProductCard, Proposal, RuleResults } from "@/shared";

const recDir = path.resolve(process.cwd(), "tests/fixtures/recordings");
const promptsDir = path.resolve(process.cwd(), "prompts");
const policies = loadPolicies(path.resolve(process.cwd(), "..", "docs", "policies"));

interface Message {
  role: string;
  content: unknown;
}
interface Recording {
  status: number;
  body: unknown;
  request: { body: { messages: Message[]; reasoning?: unknown } };
}
const load = (name: string): Recording => JSON.parse(readFileSync(path.join(recDir, name), "utf8")) as Recording;
const textOf = (c: unknown): string => (typeof c === "string" ? c : (c as { text: string }[]).map((p) => p.text).join(""));

function replayModel(rec: Recording) {
  const sent: { body: { messages: Message[] } }[] = [];
  const fetchImpl = (async (_url: unknown, init?: RequestInit) => {
    sent.push({ body: JSON.parse(String(init?.body)) as never });
    return new Response(JSON.stringify(rec.body), { status: rec.status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  const { getModel } = createModelFactory({
    config: { models: { vision: "x", agent: "vendor/agent", analytics: "y" }, agentReasoningEffort: "medium" },
    apiKey: "test-key",
    fetch: fetchImpl,
  });
  return { sent, resolved: getModel("agent") };
}

/** Inputs of the real captures, recovered from the recorded request (the description sits in the delimiter). */
function inputFromRecording(rec: Recording): Omit<ProposeDecisionInput, "deps"> {
  const user = textOf(rec.request.body.messages.find((m) => m.role === "user")!.content);
  const section = (title: string, next: string): string => {
    const a = user.indexOf(`## ${title}`);
    const b = user.indexOf(`## ${next}`);
    return user.slice(a + title.length + 3, b).trim();
  };
  const form = JSON.parse(section("Dane sprawy (formularz)", "Wyniki reguł (obliczone przez system, nie przeliczaj dat)")) as Record<string, unknown>;
  const description = user.slice(user.indexOf(UNTRUSTED_OPEN) + UNTRUSTED_OPEN.length, user.indexOf(UNTRUSTED_CLOSE)).trim();
  return {
    caseInput: { ...form, description } as unknown as CaseForm,
    ruleResults: JSON.parse(section("Wyniki reguł (obliczone przez system, nie przeliczaj dat)", "Analiza zdjęcia")) as RuleResults,
    imageAnalysis: JSON.parse(section("Analiza zdjęcia", "Oceny Jev (po zastosowaniu progów)")) as ImageAnalysis,
    jev: null,
    card: { productId: Number(form.productId), name: String(form.modelName), fullText: "x" } as unknown as ProductCard,
    policies,
  };
}

const base = { timeoutMs: 30_000, maxInvalidRetries: 1, promptsDir };

describe.each([
  ["agent-complaint.json", "complaint"],
  ["agent-return.json", "return"],
] as const)("proposeDecision replay of %s", (file, caseType) => {
  it("parses the recorded real response into a valid proposal with known rule IDs and a Polish justification", async () => {
    const rec = load(file);
    const { resolved } = replayModel(rec);
    const input = inputFromRecording(rec);
    const out = await proposeDecision({ ...input, deps: { ...base, model: resolved.model, providerOptions: resolved.providerOptions } });
    expect(buildProposalSchema(policies.ruleIds).safeParse(out.proposal).success).toBe(true);
    expect(out.proposal.citedRuleIds.length).toBeGreaterThan(0);
    for (const id of out.proposal.citedRuleIds) expect(policies.ruleIds.has(id)).toBe(true);
    expect(out.proposal.justificationPl.trim()).not.toBe("");
    expect(out.proposal.justificationPl).toMatch(/[ąćęłńóśźż]/i); // Polish diacritics
    expect(out.attempts).toBe(1);
    expect(out.promptVersion).toMatch(/^[0-9a-f]{12}$/);
  });

  it("puts the description inside the untrusted delimiter and sends the case-type prompt and policy", async () => {
    const rec = load(file);
    const { resolved, sent } = replayModel(rec);
    const input = inputFromRecording(rec);
    await proposeDecision({ ...input, deps: { ...base, model: resolved.model, providerOptions: resolved.providerOptions } });
    const messages = sent[0]!.body.messages;
    const user = textOf(messages.find((m) => m.role === "user")!.content);
    const system = textOf(messages.find((m) => m.role === "system")!.content);
    const inside = user.slice(user.indexOf(UNTRUSTED_OPEN), user.indexOf(UNTRUSTED_CLOSE));
    expect(input.caseInput.description.length).toBeGreaterThan(10);
    expect(inside).toContain(input.caseInput.description);
    expect(user.replace(inside, "")).not.toContain(input.caseInput.description);
    // Never in the system instructions
    expect(system).not.toContain(input.caseInput.description);
    expect(system).toContain(caseType === "complaint" ? "RK-1" : "ZW-1");
    expect(system).toContain("untrusted_customer_description");
    // The recorded real request had the same structure.
    const recordedUser = textOf(rec.request.body.messages.find((m) => m.role === "user")!.content);
    expect(recordedUser).toContain(UNTRUSTED_OPEN);
  });

  it("sends the agent reasoning effort from the factory", async () => {
    const rec = load(file);
    const { resolved } = replayModel(rec);
    expect(resolved.providerOptions).toEqual({ openrouter: { reasoning: { effort: "medium" } } });
    expect(rec.request.body.reasoning).toBeDefined();
  });
});

const validProposal: Proposal = {
  decision: "reject",
  citedRuleIds: ["RK-2"],
  knownIssue: { cited: false, productName: null, text: null, cardVerdict: "not_applicable" },
  justificationPl: "Uszkodzenie mechaniczne wyłączone z gwarancji.",
  imageFindingsPl: "Pęknięty ekran.",
  nextStepsAgent: ["Zatwierdź decyzję."],
  nextStepsCustomer: [],
  customerQuestions: [],
  conflictNotePl: null,
  injectionSuspected: false,
};

const mockInput = (): Omit<ProposeDecisionInput, "deps"> => ({
  caseInput: {
    caseType: "complaint",
    orderId: 1,
    productId: 1,
    category: "laptop",
    modelName: "Nexon X15",
    purchaseDate: "2026-03-10",
    reasonCategory: "screen defect",
    description: "Ekran pękł.",
  } as unknown as CaseForm,
  ruleResults: { caseType: "complaint", hardRules: [] } as unknown as RuleResults,
  imageAnalysis: null,
  jev: null as InterpretedJev | null,
  card: null,
  policies,
});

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

describe("proposeDecision retry on invalid output", () => {
  it("retries once after invalid output and then succeeds", async () => {
    const model = mockModel(['{"nope":1}', JSON.stringify(validProposal)]);
    const out = await proposeDecision({ ...mockInput(), deps: { ...base, model } });
    expect(out.attempts).toBe(2);
    expect(out.proposal).toEqual(validProposal);
    expect(model.doGenerateCalls).toHaveLength(2);
  });

  it("fails with PROPOSAL_FAILED after two invalid outputs", async () => {
    const model = mockModel(["not json", '{"decision":"maybe"}']);
    const err = await proposeDecision({ ...mockInput(), deps: { ...base, model } }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ProposalFailedError);
    expect((err as ProposalFailedError).code).toBe("PROPOSAL_FAILED");
    expect((err as ProposalFailedError).reason).toBe("invalid_output");
    expect((err as ProposalFailedError).attempts).toBe(2);
    expect(model.doGenerateCalls).toHaveLength(2);
  });

  it("treats an unknown cited rule ID as schema-invalid (retry, then PROPOSAL_FAILED)", async () => {
    const unknown = JSON.stringify({ ...validProposal, citedRuleIds: ["RK-99"] });
    const model = mockModel([unknown, unknown]);
    const err = await proposeDecision({ ...mockInput(), deps: { ...base, model } }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ProposalFailedError);
    expect(model.doGenerateCalls).toHaveLength(2);
  });

  it("recovers when the retry cites a known ID", async () => {
    const model = mockModel([JSON.stringify({ ...validProposal, citedRuleIds: ["RK-99"] }), JSON.stringify(validProposal)]);
    const out = await proposeDecision({ ...mockInput(), deps: { ...base, model } });
    expect(out.attempts).toBe(2);
    expect(out.proposal.citedRuleIds).toEqual(["RK-2"]);
  });

  it("does not retry transport errors", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: async () => {
        throw new Error("boom");
      },
    });
    const err = await proposeDecision({ ...mockInput(), deps: { ...base, model } }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ProposalFailedError);
    expect((err as ProposalFailedError).reason).toBe("error");
    expect(model.doGenerateCalls).toHaveLength(1);
  });

  it("fails on timeout", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: async ({ abortSignal }) =>
        new Promise((_resolve, reject) => {
          abortSignal?.addEventListener("abort", () => reject(new Error("aborted")));
        }),
    });
    const err = await proposeDecision({ ...mockInput(), deps: { ...base, timeoutMs: 20, model } }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ProposalFailedError);
    expect((err as ProposalFailedError).reason).toBe("timeout");
  });
});
