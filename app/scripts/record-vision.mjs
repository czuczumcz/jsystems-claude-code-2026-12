// Vision recorder (T11, ADR-005 §4): one real image analysis per case type through the real step.
//
//   node --conditions=react-server scripts/record-vision.mjs [--dry]
//
// `--conditions=react-server` makes the `server-only` import a no-op outside Next.js. The resolve hook below
// maps `@/` and extensionless imports onto src/*.ts (same approach as record.mjs). The API key comes from the
// process environment or app/.env, is passed only to the provider and is never printed or stored.
// Makes exactly 2 real calls (one complaint, one return). Writes tests/fixtures/recordings/vision-*.json.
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
if (!apiKey && !process.argv.includes("--dry")) {
  console.error("OPENROUTER_API_KEY is missing (environment or app/.env)");
  process.exit(2);
}
const modelId = process.env.VISION_MODEL?.trim() || process.env.LLM_MODEL?.trim() || "openai/gpt-6-luna";

const load = (rel) => import(pathToFileURL(path.join(appDir, rel)).href);
const { createModelFactory } = await load("src/server/ai/models/factory.ts");
const { analyzeImage } = await load("src/server/ai/steps/analyze-image/index.ts");
const { recordExchange } = await load("src/server/testing/recorder/index.ts");
const { compressImage } = await load("src/server/images/index.ts");
const decision = JSON.parse(fs.readFileSync(path.join(appDir, "config/decision-config.json"), "utf8"));

const repoRoot = path.resolve(appDir, "..");
const outDir = path.join(appDir, "tests/fixtures/recordings");
const targets = [
  { name: "vision-complaint", caseType: "complaint", image: "assets/example-images/laptop-1.png" },
  { name: "vision-return", caseType: "return", image: "assets/example-images/phone-1.jpg" },
];

if (process.argv.includes("--dry")) {
  console.log(JSON.stringify({ modelId, targets, limits: decision.images, timeoutMs: decision.timeouts.imageMs }, null, 2));
  process.exit(0);
}

for (const t of targets) {
  const compressed = await compressImage(fs.readFileSync(path.join(repoRoot, t.image)), decision.images);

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
  let out;
  let failure;
  try {
  out = await analyzeImage({
    caseType: t.caseType,
    image: { bytes: compressed.buffer, mediaType: "image/jpeg" },
    deps: { model: getModel("vision").model, timeoutMs: decision.timeouts.imageMs, maxInvalidRetries: 0 },
  });
  } catch (e) { failure = e; }
  if (!captured) throw new Error("No HTTP exchange captured");

  // Build the sanitized recording from the captured exchange (recorder sanitizes request and response).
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
      `stepCostUsd=${out.costUsd} tokens=${JSON.stringify(out.usage)}`,
  );
  console.log(JSON.stringify(out.analysis, null, 2));
}
