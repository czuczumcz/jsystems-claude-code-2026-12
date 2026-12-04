import { getConfig } from "@/server/config";
import { createModelFactory, type ModelOverrides, type ModelStep, type ResolvedModel } from "./factory";

export { createModelFactory } from "./factory";
export type { ModelConfig, ModelFactoryDeps, ModelOverrides, ModelStep, ReasoningEffort, ResolvedModel } from "./factory";

/** Model for a pipeline step from the process-wide config; `overrides` apply to this call only. */
export function getModel(step: ModelStep, overrides?: ModelOverrides): ResolvedModel {
  const c = getConfig();
  return createModelFactory({
    config: { models: c.models, agentReasoningEffort: c.decision.agent.reasoningEffort, openRouterApiKey: c.openRouterApiKey },
  }).getModel(step, overrides);
}
