// Recorder CLI (T09, ADR-005 §4): `npm run record -- <fixture-name>`.
//
// Currently supported fixture: `jev-complaint` -> writes jev-complaint-ok.json (and, if the API
// rejects the unmodified request with a 400, jev-complaint-400-options.json first).
//
// TS reuse: Node strips TS types natively, but cannot resolve the `@/` alias or extensionless imports
// used by src/. A tiny resolve hook (registered below) maps both onto src/*.ts so the real
// `buildJevRequest` is imported unchanged instead of being reimplemented here.
//
// The API key is read from app/.env by Node itself and is only passed to fetch(); it is never printed.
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

const fixture = process.argv[2];
if (fixture !== "jev-complaint") {
  console.error("Usage: npm run record -- jev-complaint");
  process.exit(2);
}

const apiKey = process.env.OPENROUTER_API_KEY;
if (!apiKey || apiKey.trim() === "") {
  console.error("OPENROUTER_API_KEY is empty or missing in app/.env");
  process.exit(2);
}
const target = process.env.JEV_DECISIONS_URL?.trim() || "https://openrouter.ai/api/alpha/decisions";
const model = process.env.JEV_MODEL?.trim() || "typesafe/jev-1.13";

const { buildJevRequest } = await import(pathToFileURL(path.join(appDir, "src/server/jev/request.ts")).href);
const { recordExchange } = await import(pathToFileURL(path.join(appDir, "src/server/testing/recorder/index.ts")).href);

// Synthetic complaint: Nexon X15 battery, within warranty, no known issue documented. Dates are not sent (AC-25).
const ruleResults = {
  businessDate: "2026-07-01",
  caseType: "complaint",
  reasonCategory: "battery issue",
  orderGiven: true,
  orderFound: "yes",
  orderStatus: "completed",
  productInOrder: "yes",
  effectivePurchaseDate: "2026-03-10",
  purchaseDateSource: "order",
  daysSincePurchase: 113,
  monthsSincePurchase: 3,
  returnWindow: "n_a",
  warranty: "active",
  warrantyEndDate: "2028-03-10",
  productId: 1,
  cardExists: true,
  knownIssueListed: false,
  knownIssueText: null,
  knownIssueVerdict: "none",
  purchaseInKnownIssueWindow: "not_applicable",
  mismatches: [],
  hardRules: [],
  customerHistory: { priorComplaints: 0, priorReturns: 0, reasonCategories: [] },
};
const imageAnalysis = {
  damageVisible: "no",
  damageType: null,
  damageLocation: null,
  likelyCause: "manufacturing_or_wear",
  signsOfUse: "uncertain",
  appearsComplete: "yes",
  originalPackagingVisible: "cannot_judge",
  resellableAsNew: "uncertain",
  visibleText: "",
  uncertaintyNote: "Zdjęcie przedstawia obudowę laptopa, bez widocznych uszkodzeń.",
  summaryPl: "Obudowa laptopa bez widocznych uszkodzeń mechanicznych.",
};
const request = buildJevRequest({
  ruleResults,
  imageAnalysis,
  caseInput: {
    caseType: "complaint",
    reasonCategory: "battery issue",
    description: "Bateria w laptopie rozładowuje się w około godzinę, mimo pełnego naładowania. Problem pojawił się po kilku tygodniach użytkowania.",
    productName: "Nexon X15",
    category: "laptop",
  },
  model,
});

// `--dry` prints the built request (no key involved) and exits without any network call.
if (process.argv.includes("--dry")) {
  console.log(JSON.stringify(request, null, 2));
  process.exit(0);
}

const outDir = path.join(appDir, "tests/fixtures/recordings");
fs.mkdirSync(outDir, { recursive: true });
const headers = { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" };
const service = "OpenRouter Decisions API alpha";

async function send(body, name) {
  const rec = await recordExchange({ target, service, headers, body });
  const json = JSON.stringify(rec, null, 2) + "\n";
  if (/sk-or-/.test(json)) throw new Error("Recording still contains a key; refusing to write");
  fs.writeFileSync(path.join(outDir, `${name}.json`), json);
  console.log(`${name}: status=${rec.status} model=${rec.model} latencyMs=${rec.latencyMs} costUsd=${rec.costUsd}`);
  return rec;
}

const first = await send(request, "jev-complaint-ok");
if (first.status === 400) {
  // Keep the rejected exchange under its own name, then retry without the extra `options` arrays.
  fs.renameSync(path.join(outDir, "jev-complaint-ok.json"), path.join(outDir, "jev-complaint-400-options.json"));
  const stripped = structuredClone(request);
  for (const q of Object.values(stripped.questions)) delete q.options;
  await send(stripped, "jev-complaint-ok");
}
