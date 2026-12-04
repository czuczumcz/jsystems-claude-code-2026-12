import { createOpenRouter, type OpenRouterProvider } from "@openrouter/ai-sdk-provider";
import type { LanguageModel } from "ai";

// OpenRouter model factory (ADR-001 §3.2, TAC-001-06). Pure: config, provider and fetch are injected, so
// tests and the recorder need neither globals nor `server-only`. `./index.ts` binds it to `getConfig()`.

export type ModelStep = "vision" | "agent" | "analytics";
export type ReasoningEffort = "low" | "medium" | "high";

export interface ModelConfig {
  models: Record<ModelStep, string>;
  agentReasoningEffort: ReasoningEffort;
  openRouterApiKey?: string | undefined;
}

export interface ModelOverrides {
  /** Per-call model ID; wins over the per-step ID from config. */
  modelId?: string;
  /** Agent step only. */
  reasoningEffort?: ReasoningEffort;
}

export interface ResolvedModel {
  model: LanguageModel;
  modelId: string;
  /** Spread into `generateText`/`streamText` as `providerOptions`. */
  providerOptions?: { openrouter: { reasoning: { effort: ReasoningEffort } } };
}

export interface ModelFactoryDeps {
  config: ModelConfig;
  /** Injected provider (tests). */
  provider?: Pick<OpenRouterProvider, "chat">;
  apiKey?: string;
  /** Wraps every HTTP call (the recorder). */
  fetch?: typeof fetch;
}

export function createModelFactory(deps: ModelFactoryDeps) {
  let provider = deps.provider;

  function getProvider(): Pick<OpenRouterProvider, "chat"> {
    if (provider) return provider;
    const apiKey = deps.apiKey ?? deps.config.openRouterApiKey;
    if (!apiKey) throw new Error("OPENROUTER_API_KEY is missing: set it in the server environment (app/.env).");
    provider = createOpenRouter({ apiKey, ...(deps.fetch ? { fetch: deps.fetch } : {}) });
    return provider;
  }

  function getModel(step: ModelStep, overrides: ModelOverrides = {}): ResolvedModel {
    const modelId = overrides.modelId ?? deps.config.models[step];
    // Structured-output steps must only route to endpoints that support the response format.
    const settings = {
      usage: { include: true },
      ...(step === "vision" || step === "agent" ? { provider: { require_parameters: true } } : {}),
    };
    const model = getProvider().chat(modelId, settings) as unknown as LanguageModel;
    const effort = overrides.reasoningEffort ?? deps.config.agentReasoningEffort;
    return {
      model,
      modelId,
      ...(step === "agent" ? { providerOptions: { openrouter: { reasoning: { effort } } } } : {}),
    };
  }

  return { getModel };
}
