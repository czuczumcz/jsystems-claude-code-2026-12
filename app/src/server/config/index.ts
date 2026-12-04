// Reads OPENROUTER_API_KEY, so it is server-only (AC-59, TAC-03). Node scripts run with `--conditions=react-server`.
import "server-only";
import path from "node:path";
import { z } from "zod";
import { isIsoDate, KbMetadataSchema, ThresholdsSchema, type KbMetadata, type Thresholds } from "@/shared";
import decisionConfigJson from "../../../config/decision-config.json";
import kbMetadataJson from "../../../config/kb-metadata.json";

// Typed server configuration (ADR-000 §4, §7; D-000-3). Pure functions take `env`, so tests need no globals.

/** A Jev model ID must carry an explicit version (TAC-002-03): `typesafe/jev-1.13`, never `~typesafe/jev-latest`. */
export function assertPinnedJevModel(model: string): string {
  if (!/^typesafe\/jev-\d+\.\d+$/.test(model)) {
    throw new Error(`JEV_MODEL must be a pinned version such as typesafe/jev-1.13 (got "${model}")`);
  }
  return model;
}

const DecisionConfigSchema = z.object({
  jev: z.object({ model: z.string().transform((m) => assertPinnedJevModel(m)) }),
  thresholds: ThresholdsSchema,
  thresholdsTunedOn: z.object({ reportId: z.string(), date: z.string() }).nullable(),
  timeouts: z.object({
    imageMs: z.number().int().positive(),
    jevMs: z.number().int().positive(),
    agentMs: z.number().int().positive(),
    chatMs: z.number().int().positive(),
  }),
  retries: z.object({
    imageInvalid: z.number().int().nonnegative(),
    agentInvalid: z.number().int().nonnegative(),
    jevRateLimited: z.number().int().nonnegative(),
    jevBackoffMs: z.array(z.number().int().nonnegative()),
  }),
  images: z.object({
    maxUploadBytes: z.number().int().positive(),
    maxSidePx: z.number().int().positive(),
    maxModelBytes: z.number().int().positive(),
  }),
  agent: z.object({ reasoningEffort: z.enum(["low", "medium", "high"]) }),
  analytics: z.object({
    maxRows: z.number().int().positive(),
    timeoutMs: z.number().int().positive(),
    maxAttempts: z.number().int().positive(),
  }),
});
export type DecisionConfig = z.infer<typeof DecisionConfigSchema>;
export type { Thresholds, KbMetadata };

export function parseDecisionConfig(raw: unknown): DecisionConfig {
  return DecisionConfigSchema.parse(raw);
}

export function parseKbMetadata(raw: unknown): KbMetadata {
  return KbMetadataSchema.parse(raw);
}

export interface AppConfig {
  openRouterApiKey: string | undefined;
  models: { vision: string; agent: string; analytics: string };
  jevModel: string;
  jevDecisionsUrl: string;
  businessDate: string;
  /** Absolute paths. */
  dataDir: string;
  kbDir: string;
  policiesDir: string;
  enableAnalytics: boolean;
  decision: DecisionConfig;
  kbMetadata: KbMetadata;
}

type Env = Record<string, string | undefined>;

const DEFAULT_LLM_MODEL = "openai/gpt-6-luna";

function nonEmpty(v: string | undefined): string | undefined {
  return v !== undefined && v.trim() !== "" ? v.trim() : undefined;
}

/**
 * Builds the configuration from `env`. Relative paths resolve against `baseDir` (the Next.js project root `app/`).
 * The API key is optional here; `src/instrumentation.ts` fails fast at server start when it is missing.
 */
export function loadConfig(env: Env, baseDir: string = process.cwd()): AppConfig {
  const decision = parseDecisionConfig(decisionConfigJson);
  const llm = nonEmpty(env.LLM_MODEL) ?? DEFAULT_LLM_MODEL;

  const businessDate = nonEmpty(env.BUSINESS_DATE) ?? "2026-07-01";
  if (!isIsoDate(businessDate)) throw new Error(`BUSINESS_DATE must be YYYY-MM-DD (got "${businessDate}")`);

  const jevModel = assertPinnedJevModel(nonEmpty(env.JEV_MODEL) ?? decision.jev.model);

  return {
    openRouterApiKey: nonEmpty(env.OPENROUTER_API_KEY),
    models: {
      vision: nonEmpty(env.VISION_MODEL) ?? llm,
      agent: nonEmpty(env.AGENT_MODEL) ?? llm,
      analytics: nonEmpty(env.ANALYTICS_MODEL) ?? llm,
    },
    jevModel,
    jevDecisionsUrl: nonEmpty(env.JEV_DECISIONS_URL) ?? "https://openrouter.ai/api/alpha/decisions",
    businessDate,
    dataDir: path.resolve(baseDir, nonEmpty(env.DATA_DIR) ?? "./data"),
    kbDir: path.resolve(baseDir, nonEmpty(env.KB_DIR) ?? "../course-materials/exercise-data/kb"),
    policiesDir: path.resolve(baseDir, nonEmpty(env.POLICIES_DIR) ?? "../docs/policies"),
    enableAnalytics: nonEmpty(env.ENABLE_ANALYTICS) === "true",
    decision,
    kbMetadata: parseKbMetadata(kbMetadataJson),
  };
}

let cached: AppConfig | undefined;

/** Process-wide configuration read once from `process.env`. */
export function getConfig(): AppConfig {
  cached ??= loadConfig(process.env);
  return cached;
}

/** Test hook. */
export function resetConfigCache(): void {
  cached = undefined;
}
