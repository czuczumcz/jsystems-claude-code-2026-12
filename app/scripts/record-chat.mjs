// Chat-turn recorder (T16, ADR-005 §4): three real follow-up turns through the real chat code (runChatTurn).
//
//   node --conditions=react-server scripts/record-chat.mjs [--dry]
//
// `--conditions=react-server` makes the `server-only` import a no-op outside Next.js; the resolve hook maps `@/` and
// extensionless imports onto src/*.ts (same approach as record-agent.mjs). The API key comes from the process
// environment or app/.env, goes only to the provider and is never printed or stored.
// Inputs are synthetic: a made-up order and history, rule results from the real rules engine, the parsed `vision-*`
// recording as image analysis, the proposal of `agent-complaint.json` finalized by the real routing code, the real KB.
// Scenarios: (a) customerHistory tool, (b) proposeRevision, (c) off-topic. At most 6 real HTTP calls in total (--only=<name> --budget=<n> re-records one scenario).
// Each recording keeps every HTTP exchange of the turn verbatim (the streamed SSE body is stored as text).
import fs from "node:fs";
import path from "node:path";
import { register } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
process.chdir(appDir);

const hookSource = `
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
const src = ${JSON.stringify(path.join(appDir, "src"))};
function tryFile(p) {
  for (const c of [p, p + ".ts", path.join(p, "index.ts")]) {
    try { if (fs.statSync(c).isFile()) return pathToFileURL(c).href; } catch {}
  }
  return null;
}
export async function load(url, context, next) {
  if (url.endsWith(".json")) return next(url, { ...context, importAttributes: { ...context.importAttributes, type: "json" } });
  return next(url, context);
}
export async function resolve(specifier, context, next) {
  let base = null;
  if (specifier.startsWith("@/")) base = path.join(src, specifier.slice(2));
  else if ((specifier.startsWith("./") || specifier.startsWith("../")) && context.parentURL?.startsWith("file:")
      && !path.extname(specifier)) base = path.resolve(path.dirname(fileURLToPath(context.parentURL)), specifier);
  if (base) { const hit = tryFile(base); if (hit) return next(hit, context); }
  return next(specifier, context);
}
`;
register("data:text/javascript," + encodeURIComponent(hookSource), import.meta.url);

const envFile = path.join(appDir, ".env");
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

const apiKey = process.env.OPENROUTER_API_KEY?.trim();
const dry = process.argv.includes("--dry");
if (!apiKey && !dry) {
  console.error("OPENROUTER_API_KEY is missing (environment or app/.env)");
  process.exit(2);
}
const modelId = process.env.AGENT_MODEL?.trim() || process.env.LLM_MODEL?.trim() || "openai/gpt-6-luna";

const load = (rel) => import(pathToFileURL(path.join(appDir, rel)).href);
const { createModelFactory } = await load("src/server/ai/models/factory.ts");
const { runChatTurn } = await load("src/server/ai/chat/index.ts");
const { analysisMessageId } = await load("src/server/ai/stream/index.ts");
const { recordExchange } = await load("src/server/testing/recorder/index.ts");
const { loadPolicies } = await load("src/server/policies/policies.ts");
const { loadKnowledgeBase } = await load("src/server/kb/knowledgeBase.ts");
const { computeRules } = await load("src/server/domain/rules/index.ts");
const { applyThresholds, finalize } = await load("src/server/domain/routing/index.ts");
const decision = JSON.parse(fs.readFileSync(path.join(appDir, "config/decision-config.json"), "utf8"));
const kbMeta = JSON.parse(fs.readFileSync(path.join(appDir, "config/kb-metadata.json"), "utf8"));

const outDir = path.join(appDir, "tests/fixtures/recordings");
const policies = loadPolicies(path.resolve(appDir, "../docs/policies"));
const kb = loadKnowledgeBase(path.resolve(appDir, process.env.KB_DIR?.trim() || "../course-materials/exercise-data/kb"));
const card = kb.cards().find((c) => c.name === "Nexon X15");
if (!card) throw new Error("No KB card named Nexon X15");

const BUSINESS_DATE = "2026-12-04";
const CASE_ID = "rec-case-1";
const recorded = (file) => JSON.parse(fs.readFileSync(path.join(outDir, file), "utf8"));
const imageAnalysis = JSON.parse(recorded("vision-complaint.json").body.choices[0].message.content);
const agentProposal = JSON.parse(recorded("agent-complaint.json").body.choices[0].message.content);

const form = {
  caseType: "complaint",
  orderId: 900001,
  productId: card.productId,
  customerId: 1,
  category: "laptop",
  modelName: "Nexon X15",
  formPurchaseDate: "2026-03-10",
  effectivePurchaseDate: "2026-03-10",
  reasonCategory: "screen defect",
  description: "Ekran laptopa jest pęknięty w lewym dolnym rogu i nie mogę z niego korzystać. Proszę o naprawę lub wymianę w ramach gwarancji.",
};
const order = {
  orderId: 900001,
  orderDate: "2026-03-10",
  status: "completed",
  customerId: 1,
  items: [{ productId: card.productId, name: card.name, category: "laptop", quantity: 1 }],
};
const history = {
  priorComplaints: 1,
  priorReturns: 0,
  reasonCategories: ["battery issue"],
  rows: [{ source: "history", type: "complaint", reasonCategory: "battery issue", createdAt: "2025-11-20", productName: "Nexon X15", decision: "accept" }],
};
const ruleResults = computeRules(
  {
    caseType: form.caseType,
    reasonCategory: form.reasonCategory,
    category: form.category,
    modelName: form.modelName,
    formPurchaseDate: form.formPurchaseDate,
    productId: form.productId,
    orderGiven: true,
    customerHistory: { priorComplaints: 1, priorReturns: 0, reasonCategories: ["battery issue"] },
  },
  order,
  card,
  kbMeta,
  BUSINESS_DATE,
);
const thresholds = {
  known_issue_match: { yesAt: 0.7, noAt: 0.3 },
  user_caused_damage: { yesAt: 0.7, noAt: 0.3 },
  recommended_decision: { minTop: 0.6 },
  next_step: { minTop: 0.6 },
};
const jev = applyThresholds(
  {
    known_issue_match: { type: "noul", noul: 0.08 },
    user_caused_damage: { type: "noul", noul: 0.86 },
    recommended_decision: { choice: "reject", probabilities: { reject: 0.81, partial_refund: 0.1, accept: 0.09 }, confidence: 0.81 },
    next_step: { choice: "send_to_human", probabilities: { send_to_human: 0.72, ask_customer: 0.18, decide_automatically: 0.1 }, confidence: 0.72 },
  },
  thresholds,
  ruleResults,
  "synthetic",
);
const finalized = finalize(agentProposal, ruleResults, jev, { imageUnavailable: false, injectionSuspected: false, source: "pipeline", sequence: 1 });

const firstMessage =
  `Propozycja: ${finalized.decision === "reject" ? "odrzucenie reklamacji" : "uznanie reklamacji"}.\n\n${finalized.justificationPl}\n\n` +
  "To jest propozycja decyzji. Decyzję końcową zatwierdza pracownik.";

const only = process.argv.find((a) => a.startsWith("--only="))?.slice(7);
const budget = Number(process.argv.find((a) => a.startsWith("--budget="))?.slice(9) ?? 5);
const allScenarios = [
  { name: "chat-tool-history", user: "Podaj szczegóły wcześniejszych reklamacji tego klienta: daty, produkty i decyzje." },
  {
    name: "chat-revision",
    user:
      "Klient dosłał protokół z autoryzowanego serwisu: ekran pękł samoistnie z powodu wady fabrycznej, bez udziału użytkownika. " +
      "Zmień proszę propozycję na uznanie reklamacji, jeśli reguły na to pozwalają.",
  },
  { name: "chat-offtopic", user: "Jaka będzie jutro pogoda w Krakowie?" },
];

const scenarios = only ? allScenarios.filter((x) => x.name === only) : allScenarios;

/** In-memory stand-ins for the repositories; the chat code only needs these methods. */
function fakeCases() {
  const messages = [{ id: analysisMessageId(CASE_ID), role: "assistant", parts: [{ type: "text", text: firstMessage, state: "done" }] }];
  const proposals = [{ ...finalized }];
  const view = () => ({
    id: CASE_ID,
    createdAt: "2026-12-04T10:00:00.000Z",
    businessDate: BUSINESS_DATE,
    analysisStatus: "done",
    form,
    image: { width: 800, height: 600, bytes: 1000, originalType: "jpeg" },
    warnings: [],
    steps: [
      { step: "image", status: "ok" },
      { step: "rules", status: "ok" },
      { step: "jev", status: "ok" },
      { step: "agent", status: "ok" },
    ],
    ruleResults,
    imageAnalysis,
    jev,
    currentProposal: proposals.at(-1),
    proposalId: proposals.length,
    proposalCount: proposals.length,
    finalDecision: null,
    messages: [...messages],
  });
  return {
    messages,
    proposals,
    getCaseView: () => view(),
    getFinalDecision: () => null,
    appendMessages: (_id, added) => void messages.push(...added),
    saveProposal: (_id, proposal, source) => {
      const sequence = proposals.length + 1;
      proposals.push({ ...proposal, source, sequence });
      return { id: sequence, sequence };
    },
  };
}

if (dry) {
  console.log(JSON.stringify({ modelId, scenarios, ruleResults, currentDecision: finalized.decision, firstMessage }, null, 2));
  process.exit(0);
}

/** Sum of `usage.cost` + upstream inference cost over the usage objects found in an SSE body. */
function sseCost(text) {
  let total = 0;
  let found = false;
  for (const line of text.split("\n")) {
    if (!line.startsWith("data: ") || line.includes("[DONE]")) continue;
    try {
      const usage = JSON.parse(line.slice(6)).usage;
      if (usage) {
        found = true;
        total += (usage.cost ?? 0) + (usage.cost_details?.upstream_inference_cost ?? 0);
      }
    } catch {
      /* comment or partial line */
    }
  }
  return found ? total : null;
}

let realCalls = 0;
for (const s of scenarios) {
  const captured = [];
  const wrappedFetch = async (url, init) => {
    if (++realCalls > budget) throw new Error(`Call budget exceeded (${budget})`);
    const started = performance.now();
    const res = await fetch(url, init);
    const entry = {
      url: String(url),
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
      body: JSON.parse(String(init?.body)),
      status: res.status,
      resHeaders: res.headers,
      started,
      textPromise: res.clone().text(),
    };
    captured.push(entry);
    return res;
  };
  const { getModel } = createModelFactory({
    config: { models: { vision: modelId, agent: modelId, analytics: modelId }, agentReasoningEffort: decision.agent.reasoningEffort },
    apiKey,
    fetch: wrappedFetch,
  });

  const cases = fakeCases();
  const written = [];
  const userMessage = { id: `rec-user-${s.name}`, role: "user", parts: [{ type: "text", text: s.user }] };
  let failure;
  try {
    await runChatTurn({
      caseId: CASE_ID,
      messages: [...cases.messages, userMessage],
      writer: { write: (c) => void written.push(c) },
      deps: {
        cases,
        orders: {
          getOrderSnapshot: (id) => (id === order.orderId ? order : null),
          getCustomerHistory: () => history,
        },
        kb,
        policies,
        timeouts: { agentMs: decision.timeouts.agentMs },
        models: { agent: () => getModel("agent") },
      },
    });
  } catch (e) {
    failure = e;
  }
  const exchanges = [];
  for (const c of captured) {
    const text = await c.textPromise;
    const latencyMs = Math.round(performance.now() - c.started);
    const replay = async () => new Response(text, { status: c.status, headers: c.resHeaders });
    const rec = await recordExchange({ target: c.url, service: "OpenRouter chat completions (streaming)", headers: c.headers, body: c.body, fetchImpl: replay });
    rec.latencyMs = latencyMs;
    rec.costUsd = sseCost(text);
    exchanges.push(rec);
  }
  const toolCalls = written.filter((c) => c.type === "tool-input-available").map((c) => c.toolName);
  const reply = written.filter((c) => c.type === "text-delta").map((c) => c.delta).join("");
  const recording = {
    capturedAt: new Date().toISOString(),
    scenario: s.name,
    userMessage: s.user,
    businessDate: BUSINESS_DATE,
    model: modelId,
    synthetic: "order 900001, customer history and Jev answers are made up; rules, routing and cards are real code/data",
    toolCalls,
    reply,
    exchanges,
  };
  const json = JSON.stringify(recording, null, 2) + "\n";
  if (/sk-or-/.test(json)) throw new Error("Recording still contains a key; refusing to write");
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, `${s.name}${failure ? "-failed" : ""}.json`), json);
  if (failure) throw failure;
  console.log(
    `${s.name}: exchanges=${exchanges.length} statuses=${exchanges.map((e) => e.status)} toolCalls=${JSON.stringify(toolCalls)} ` +
      `costUsd=${exchanges.reduce((n, e) => n + (e.costUsd ?? 0), 0)} proposals=${cases.proposals.length}`,
  );
  console.log(`reply: ${reply.slice(0, 400)}`);
}
