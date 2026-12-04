// Shared setup for the pipeline integration tests: a temp DATA_DIR with the seeded lab.db, the real repositories,
// and models/fetch that replay the real recordings (tests/fixtures/recordings). Nothing here touches the network.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { MockLanguageModelV4 } from "ai/test";
import { createModelFactory } from "@/server/ai/models/factory";
import { loadConfig } from "@/server/config";
import { createCaseRepository } from "@/server/db/repositories/case-repository";
import { createOrderReadRepository } from "@/server/db/repositories/order-read-repository";
import type { JevClientConfig } from "@/server/jev";
import { loadKnowledgeBase } from "@/server/kb";
import { loadPolicies } from "@/server/policies";
import type { PipelineDeps } from "@/server/services/pipeline-service";
import type { ImageAnalysis } from "@/shared";
import { createTestDataDir } from "../../support/db";

const cwd = process.cwd();
const recDir = path.resolve(cwd, "tests/fixtures/recordings");

export interface Recording {
  status: number;
  body: unknown;
  request: { body: unknown };
}
export const loadRecording = (name: string): Recording => JSON.parse(readFileSync(path.join(recDir, name), "utf8")) as Recording;

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

export interface ScriptStep {
  status: number;
  body: unknown;
}

/** A fetch that answers from a script (the last entry repeats) and records every request body. */
export function scriptedFetch(script: ScriptStep[]) {
  const requests: unknown[] = [];
  let i = 0;
  const fn = (async (_url: unknown, init?: RequestInit) => {
    requests.push(JSON.parse(String(init?.body)));
    const step = script[Math.min(i++, script.length - 1)]!;
    return jsonResponse(step.status, step.body);
  }) as typeof fetch;
  return { fetch: fn, requests };
}

/** Derived (not captured): a 529 in the error-body shape of the real 400 recording. See recordings/README.md. */
export const jev529 = (): ScriptStep => ({ status: 529, body: { error: { message: "Overloaded", code: 529 } } });

export function invalidAgentModel() {
  return new MockLanguageModelV4({
    doGenerate: async () => ({
      content: [{ type: "text" as const, text: '{"decision":"maybe"}' }],
      finishReason: { unified: "stop" as const, raw: undefined },
      usage: {
        inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
        outputTokens: { total: 1, text: 1, reasoning: undefined },
      },
      warnings: [],
    }),
  });
}

export interface Script {
  vision?: ScriptStep[];
  jev?: ScriptStep[];
  agent?: ScriptStep[];
  /** Replaces the agent model entirely (e.g. a mock that always returns invalid output). */
  agentModel?: ReturnType<typeof invalidAgentModel>;
}

const okOf = (name: string): ScriptStep[] => [{ status: 200, body: loadRecording(name).body }];

export function createHarness() {
  const env = createTestDataDir();
  const cases = createCaseRepository(env.dataDir);
  const orders = createOrderReadRepository(env.dataDir);
  const config = loadConfig({}, cwd);
  const kb = loadKnowledgeBase(path.resolve(cwd, "../course-materials/exercise-data/kb"));
  const policies = loadPolicies(path.resolve(cwd, "..", "docs", "policies"));
  const jevConfig: JevClientConfig = { url: "https://example.test/decisions", apiKey: "test-key", timeoutMs: 10_000, rateLimitRetries: 2, backoffMs: [1, 2] };

  /** Fresh deps; `script` decides what the three external services answer. Fetch call logs are returned too. */
  function deps(script: Script = {}, overrides: Partial<PipelineDeps> = {}) {
    const vision = scriptedFetch(script.vision ?? okOf("vision-complaint.json"));
    const jev = scriptedFetch(script.jev ?? okOf("jev-complaint-ok.json"));
    const agent = scriptedFetch(script.agent ?? okOf("agent-complaint.json"));
    const visionFactory = createModelFactory({
      config: { models: { vision: "vendor/vision", agent: "x", analytics: "y" }, agentReasoningEffort: "medium" },
      apiKey: "test-key",
      fetch: vision.fetch,
    });
    const agentFactory = createModelFactory({
      config: { models: { vision: "x", agent: "vendor/agent", analytics: "y" }, agentReasoningEffort: "medium" },
      apiKey: "test-key",
      fetch: agent.fetch,
    });
    const value: PipelineDeps = {
      cases,
      orders,
      kb,
      policies,
      kbMetadata: config.kbMetadata,
      thresholds: config.decision.thresholds,
      jevModel: config.jevModel,
      jev: { fetch: jev.fetch, sleep: async () => {}, config: jevConfig },
      timeouts: { imageMs: 20_000, agentMs: 30_000 },
      retries: { imageInvalid: 1, agentInvalid: 1 },
      models: {
        vision: () => visionFactory.getModel("vision"),
        agent: () => (script.agentModel ? { model: script.agentModel, modelId: "mock/agent" } : agentFactory.getModel("agent")),
      },
      readImage: async () => Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]),
      promptsDir: path.resolve(cwd, "prompts"),
      ...overrides,
    };
    return { deps: value, vision, jev, agent };
  }

  /** A complaint over real order 3164 (Nexon X15, bought 2025-10-11, customer 277). */
  function createCase(patch: { businessDate?: string; description?: string } = {}): string {
    const id = randomUUID();
    cases.createCase({
      id,
      submissionId: randomUUID(),
      businessDate: patch.businessDate ?? "2026-07-01",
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
        description: patch.description ?? "Bateria rozładowuje się po około 2 godzinach pracy.",
      },
      image: { path: `uploads/${id}.jpg`, sha256: "abc", originalType: "jpeg", originalBytes: 2000, width: 800, height: 600, bytes: 1000 },
      warnings: [],
    });
    return id;
  }

  /** Raw `case_steps` rows (the repository's StepRecord omits usage and request). */
  function stepRows(caseId: string) {
    const db = new DatabaseSync(env.appDbPath, { readOnly: true });
    try {
      const rows = db
        .prepare(
          "SELECT step, attempt, status, model_id, model_snapshot, prompt_version, request_json, output_json, usage_json, error_code FROM case_steps WHERE case_id = ? ORDER BY step, attempt",
        )
        .all(caseId) as Array<Record<string, string | number | null>>;
      return rows.map((r) => ({
        step: r.step as string,
        attempt: r.attempt as number,
        status: r.status as string,
        modelId: r.model_id as string | null,
        modelSnapshot: r.model_snapshot as string | null,
        promptVersion: r.prompt_version as string | null,
        request: r.request_json ? (JSON.parse(r.request_json as string) as unknown) : null,
        output: r.output_json ? (JSON.parse(r.output_json as string) as unknown) : null,
        usage: r.usage_json ? (JSON.parse(r.usage_json as string) as Record<string, unknown>) : null,
        errorCode: r.error_code as string | null,
      }));
    } finally {
      db.close();
    }
  }

  return { env, cases, config, deps, createCase, stepRows };
}

export type Chunk = Record<string, unknown> & { type: string };

export async function readChunks(stream: ReadableStream<unknown>): Promise<Chunk[]> {
  const out: Chunk[] = [];
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    out.push(value as Chunk);
  }
  return out;
}

export const syntheticImageAnalysis: ImageAnalysis = {
  damageVisible: "yes",
  damageType: "pęknięty ekran",
  damageLocation: "środek matrycy",
  likelyCause: "external_force",
  signsOfUse: "yes",
  appearsComplete: "yes",
  originalPackagingVisible: "cannot_judge",
  resellableAsNew: "no",
  visibleText: "",
  uncertaintyNote: "Syntetyczny opis na potrzeby testu.",
  summaryPl: "Syntetyczny opis: pęknięty ekran laptopa.",
};
