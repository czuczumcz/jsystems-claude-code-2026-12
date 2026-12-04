// Recorder for one real Jev 400 exchange (T10, ADR-005 §4): `node scripts/record-jev-400.mjs [--dry]`.
// Sends a deliberately invalid request (empty `questions` map) and stores it as jev-400-invalid.json.
// The key comes from OPENROUTER_API_KEY (process env or app/.env); it is only passed to fetch(), never printed.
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
function tryFile(p) {
  for (const c of [p, p + ".ts", path.join(p, "index.ts")]) {
    try { if (fs.statSync(c).isFile()) return pathToFileURL(c).href; } catch {}
  }
  return null;
}
export async function resolve(specifier, context, next) {
  if ((specifier.startsWith("./") || specifier.startsWith("../")) && context.parentURL?.startsWith("file:") && !path.extname(specifier)) {
    const hit = tryFile(path.resolve(path.dirname(fileURLToPath(context.parentURL)), specifier));
    if (hit) return next(hit, context);
  }
  return next(specifier, context);
}
`;
register("data:text/javascript," + encodeURIComponent(hookSource), import.meta.url);

const envFile = path.join(appDir, ".env");
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

const body = {
  model: process.env.JEV_MODEL?.trim() || "typesafe/jev-1.13",
  state: { case_type: "complaint", note: "synthetic invalid request for a 400 capture" },
  questions: {},
};
if (process.argv.includes("--dry")) {
  console.log(JSON.stringify(body, null, 2));
  process.exit(0);
}

const apiKey = process.env.OPENROUTER_API_KEY;
if (!apiKey || apiKey.trim() === "") {
  console.error("OPENROUTER_API_KEY is empty or missing");
  process.exit(2);
}
const target = process.env.JEV_DECISIONS_URL?.trim() || "https://openrouter.ai/api/alpha/decisions";
const { recordExchange } = await import(pathToFileURL(path.join(appDir, "src/server/testing/recorder/index.ts")).href);

const rec = await recordExchange({
  target,
  service: "OpenRouter Decisions API alpha",
  headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
  body,
});
// The error body carries the account's user_id: redact it before writing.
const json = JSON.stringify(rec, null, 2).replace(/"user_id": "user_[A-Za-z0-9]+"/g, '"user_id": "user_REDACTED"') + "\n";
if (/sk-or-/.test(json)) throw new Error("Recording still contains a key; refusing to write");
const out = path.join(appDir, "tests/fixtures/recordings/jev-400-invalid.json");
fs.writeFileSync(out, json);
console.log(`jev-400-invalid: status=${rec.status} latencyMs=${rec.latencyMs} costUsd=${rec.costUsd}`);
