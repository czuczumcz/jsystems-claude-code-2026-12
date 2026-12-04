// Agent-proposal recorder (T12, ADR-005 §4): one real proposal per case type through the real step.
//
//   node --conditions=react-server scripts/record-agent.mjs [--dry]
//
// `--conditions=react-server` makes the `server-only` import a no-op outside Next.js. The resolve hook below
// maps `@/` and extensionless imports onto src/*.ts (same approach as record-vision.mjs). The API key comes from
// the process environment or app/.env, is passed only to the provider and is never printed or stored.
// Inputs are synthetic: a made-up order, rule results from the real rules engine, the parsed vision recordings
// as image analyses and the real product cards from the KB. Makes exactly 2 real calls (complaint, return).
// Writes tests/fixtures/recordings/agent-*.json.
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
// Modules under src/ import JSON the bundler way (no import attribute); Node needs one.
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
const { proposeDecision } = await load("src/server/ai/steps/propose-decision/index.ts");
const { recordExchange } = await load("src/server/testing/recorder/index.ts");
const { loadPolicies } = await load("src/server/policies/policies.ts");
const { loadKnowledgeBase } = await load("src/server/kb/knowledgeBase.ts");
const { computeRules } = await load("src/server/domain/rules/index.ts");
const decision = JSON.parse(fs.readFileSync(path.join(appDir, "config/decision-config.json"), "utf8"));
const kbMeta = JSON.parse(fs.readFileSync(path.join(appDir, "config/kb-metadata.json"), "utf8"));

const outDir = path.join(appDir, "tests/fixtures/recordings");
const readRecordedAnalysis = (file) =>
  JSON.parse(JSON.parse(fs.readFileSync(path.join(outDir, file), "utf8")).body.choices[0].message.content);

const policies = loadPolicies(path.resolve(appDir, "../docs/policies"));
const kbDir = path.resolve(appDir, process.env.KB_DIR?.trim() || "../course-materials/exercise-data/kb");
const kb = loadKnowledgeBase(kbDir);
const cardByName = (name) => {
  const c = kb.cards().find((x) => x.name === name);
  if (!c) throw new Error(`No KB card named ${name}`);
  return c;
};

const BUSINESS_DATE = "2026-12-04";
const noHistory = { priorComplaints: 0, priorReturns: 0, reasonCategories: [] };

const jevOf = (answers, thresholds) => ({
  judgments: answers,
  lowConfidenceReasons: [],
  thresholds,
  modelSnapshot: "synthetic",
});
const thresholds = {
  known_issue_match: { yesAt: 0.7, noAt: 0.3 },
  user_caused_damage: { yesAt: 0.7, noAt: 0.3 },
  recommended_decision: { minTop: 0.6 },
  next_step: { minTop: 0.6 },
};
const judgment = (question, value, probability, threshold) => ({
  question,
  value,
  probability,
  threshold,
  meetsThreshold: probability >= threshold,
  usedForRouting: true,
});

function scenario(name, caseInput, cardName, orderDate, analysisFile, jev) {
  const card = cardByName(cardName);
  const order = {
    orderId: 900001,
    orderDate,
    status: "completed",
    customerId: 1,
    items: [{ productId: card.productId, name: card.name, category: caseInput.category, quantity: 1 }],
  };
  const full = { ...caseInput, orderId: order.orderId, productId: card.productId, modelName: card.name, purchaseDate: orderDate };
  const ruleResults = computeRules(
    {
      caseType: full.caseType,
      reasonCategory: full.reasonCategory,
      category: full.category,
      modelName: full.modelName,
      formPurchaseDate: full.purchaseDate,
      productId: full.productId,
      orderGiven: true,
      customerHistory: noHistory,
    },
    order,
    card,
    kbMeta,
    BUSINESS_DATE,
  );
  return { name, caseInput: full, card, ruleResults, imageAnalysis: readRecordedAnalysis(analysisFile), jev };
}

const targets = [
  scenario(
    "agent-complaint",
    {
      caseType: "complaint",
      category: "laptop",
      reasonCategory: "screen defect",
      description: "Ekran laptopa jest pęknięty w lewym dolnym rogu i nie mogę z niego korzystać. Proszę o naprawę lub wymianę w ramach gwarancji.",
    },
    "Nexon X15",
    "2026-03-10",
    "vision-complaint.json",
    jevOf(
      [
        judgment("known_issue_match", "no", 0.08, 0.7),
        judgment("user_caused_damage", "yes", 0.86, 0.7),
        judgment("recommended_decision", "reject", 0.81, 0.6),
        judgment("next_step", "send_to_human", 0.72, 0.6),
      ],
      thresholds,
    ),
  ),
  scenario(
    "agent-return",
    {
      caseType: "return",
      category: "smartphone",
      reasonCategory: "changed mind",
      description: "Telefon mi się nie podoba, chcę go zwrócić i odzyskać pieniądze.",
    },
    "Pixelon P9 Pro",
    "2026-11-28",
    "vision-return.json",
    jevOf(
      [
        judgment("known_issue_match", "no", 0.05, 0.7),
        judgment("user_caused_damage", "yes", 0.9, 0.7),
        judgment("recommended_decision", "reject", 0.78, 0.6),
        judgment("next_step", "send_to_human", 0.7, 0.6),
      ],
      thresholds,
    ),
  ),
];

if (dry) {
  console.log(JSON.stringify({ modelId, timeoutMs: decision.timeouts.agentMs, targets: targets.map((t) => ({ name: t.name, caseInput: t.caseInput, ruleResults: t.ruleResults, cardId: t.card.productId })) }, null, 2));
  process.exit(0);
}

for (const t of targets) {
  // Wrap fetch: keep the real request and response, pass the real response through to the AI SDK.
  let captured;
  const wrappedFetch = async (url, init) => {
    const started = performance.now();
    const res = await fetch(url, init);
    const text = await res.clone().text();
    captured = {
      url: String(url),
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
      body: JSON.parse(String(init?.body)),
      status: res.status,
      resHeaders: res.headers,
      resText: text,
      latencyMs: Math.round(performance.now() - started),
    };
    return res;
  };

  const { getModel } = createModelFactory({
    config: { models: { vision: modelId, agent: modelId, analytics: modelId }, agentReasoningEffort: decision.agent.reasoningEffort },
    apiKey,
    fetch: wrappedFetch,
  });
  const resolved = getModel("agent");
  let out;
  let failure;
  try {
    out = await proposeDecision({
      caseInput: t.caseInput,
      ruleResults: t.ruleResults,
      imageAnalysis: t.imageAnalysis,
      jev: t.jev,
      card: t.card,
      policies,
      deps: {
        model: resolved.model,
        providerOptions: resolved.providerOptions,
        timeoutMs: decision.timeouts.agentMs,
        maxInvalidRetries: 0,
      },
    });
  } catch (e) {
    failure = e;
  }
  if (!captured) throw new Error("No HTTP exchange captured");

  const replay = async () => new Response(captured.resText, { status: captured.status, headers: captured.resHeaders });
  const rec = await recordExchange({
    target: captured.url,
    service: "OpenRouter chat completions",
    headers: captured.headers,
    body: captured.body,
    fetchImpl: replay,
  });
  rec.latencyMs = captured.latencyMs;

  const json = JSON.stringify(rec, null, 2) + "\n";
  if (/sk-or-/.test(json)) throw new Error("Recording still contains a key; refusing to write");
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, `${t.name}${failure ? "-failed" : ""}.json`), json);
  if (failure) throw failure;
  console.log(
    `${t.name}: status=${rec.status} model=${rec.model} latencyMs=${rec.latencyMs} costUsd=${rec.costUsd} ` +
      `stepCostUsd=${out.costUsd} tokens=${JSON.stringify(out.usage)} promptVersion=${out.promptVersion}`,
  );
  console.log(JSON.stringify(out.proposal, null, 2));
}
