// Shared setup for the T16 chat integration tests: an analysed case seeded through the real repositories, a scripted
// streaming model (MockLanguageModelV4.doStream) and a few helpers. No network access.
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { MockLanguageModelV4 } from "ai/test";
import { analysisMessageId, type CaseUIMessage } from "@/server/ai/stream";
import type { ChatDeps } from "@/server/ai/chat";
import { loadKnowledgeBase } from "@/server/kb";
import { applyThresholds } from "@/server/domain/routing";
import type { StoredMessage } from "@/shared";
import { createHarness, readChunks, type Chunk } from "../pipeline/harness";
import { HR, jev as jevAnswers, proposal, rules, THRESHOLDS } from "../../unit/domain/routing/fixtures";

export { readChunks };
export type { Chunk };
export type Harness = ReturnType<typeof createHarness>;

export const FIRST_MESSAGE = "Analiza: propozycja odrzucenia (syntetyczna pierwsza wiadomość).";

export interface Seed {
  /** `window`: a return after the deadline (rejecting hard rule); `open`: no hard rule. */
  hardRule?: "window" | "none";
  decision?: "accept" | "reject";
}

/** A case whose analysis is done: rules + proposal #1 (source pipeline) + the stored first message. */
export function seedAnalysedCase(h: Harness, seed: Seed = {}): string {
  const caseId = h.createCase();
  const hard = seed.hardRule === "window";
  const ruleResults = rules({
    caseType: hard ? "return" : "complaint",
    returnWindow: hard ? "closed" : "n_a",
    hardRules: hard ? [HR.window!] : [],
    daysSincePurchase: hard ? 20 : 262,
  });
  h.cases.saveStep({ caseId, step: "rules", status: "ok", startedAt: new Date().toISOString(), finishedAt: new Date().toISOString(), output: ruleResults });
  const interpreted = applyThresholds(jevAnswers({ dec: "reject", ucd: 0.9, kim: 0.05, decP: 0.8, next: "send_to_human", nextP: 0.8 }), THRESHOLDS, ruleResults);
  h.cases.saveStep({ caseId, step: "jev", status: "ok", startedAt: new Date().toISOString(), finishedAt: new Date().toISOString(), output: { interpreted } });
  h.cases.saveProposal(
    caseId,
    {
      ...proposal({ decision: seed.decision ?? "reject", citedRuleIds: [hard ? "ZW-1" : "RK-1"] }),
      agentDecision: seed.decision ?? "reject",
      routing: "human",
      routingReasons: [],
      hardRuleOverride: null,
      conflict: false,
      conflicts: [],
    },
    "pipeline",
  );
  h.cases.setAnalysisStatus(caseId, "done");
  h.cases.appendMessages(caseId, [
    { id: analysisMessageId(caseId), role: "assistant", parts: [{ type: "text", text: FIRST_MESSAGE, state: "done" }] },
  ]);
  return caseId;
}

export const userMessage = (text: string, id = `u-${Math.random().toString(36).slice(2, 8)}`): CaseUIMessage => ({
  id,
  role: "user",
  parts: [{ type: "text", text }],
});

type Part = Record<string, unknown>;
const usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 5, text: 5, reasoning: undefined },
};

/** One scripted model step: optional text and tool calls. */
export interface ScriptedStep {
  text?: string;
  toolCalls?: Array<{ name: string; input: unknown }>;
}

/** A streaming mock: step n of the script answers call n. */
export function scriptedModel(steps: ScriptedStep[]) {
  let n = 0;
  const results = steps.map((s) => {
    const parts: Part[] = [{ type: "stream-start", warnings: [] }];
    if (s.text !== undefined) {
      parts.push({ type: "text-start", id: `t${n}` }, { type: "text-delta", id: `t${n}`, delta: s.text }, { type: "text-end", id: `t${n}` });
    }
    for (const c of s.toolCalls ?? []) {
      parts.push({ type: "tool-call", toolCallId: `call-${n++}`, toolName: c.name, input: JSON.stringify(c.input) });
    }
    parts.push({ type: "finish", finishReason: { unified: s.toolCalls?.length ? "tool-calls" : "stop", raw: undefined }, usage });
    return {
      stream: new ReadableStream({
        start(controller) {
          for (const p of parts) controller.enqueue(p);
          controller.close();
        },
      }),
    };
  });
  return new MockLanguageModelV4({ doStream: results as never });
}

const APP_TABLES = ["cases", "case_steps", "case_proposals", "case_decisions", "chat_messages"] as const;
const LAB_TABLES = ["orders", "order_items", "products", "complaints"] as const;

/** Row counts of the tables the chat could touch (app.db and lab.db). */
export function rowCounts(h: Harness): Record<string, number> {
  const out: Record<string, number> = {};
  const count = (path: string, tables: readonly string[]) => {
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      for (const t of tables) out[t] = (db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n;
    } finally {
      db.close();
    }
  };
  count(h.env.appDbPath, APP_TABLES);
  count(h.env.labDbPath, LAB_TABLES);
  return out;
}

export const textOf = (m: StoredMessage): string =>
  m.parts
    .filter((p) => p.type === "text")
    .map((p) => String(p.text))
    .join("");

export const chunkTypes = (chunks: Chunk[]) => chunks.map((c) => c.type);

const kb = loadKnowledgeBase(path.resolve(process.cwd(), "../course-materials/exercise-data/kb"));

/** Harness deps (pipeline shape) as chat deps: the real KB search is added, `models.agent` is replaced. */
export function chatDeps(h: Harness, agent: () => ReturnType<ChatDeps["models"]["agent"]>): ChatDeps {
  const { deps } = h.deps({}, { models: { vision: agent, agent } });
  return { ...deps, kb };
}

/** Stored history plus a new user message, as the route hands it to the chat turn. */
export function messagesFor(h: Harness, caseId: string, text: string): CaseUIMessage[] {
  return [...(h.cases.getMessages(caseId) as unknown as CaseUIMessage[]), userMessage(text)];
}
