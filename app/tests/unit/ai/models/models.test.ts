import { describe, expect, it, vi } from "vitest";
import { createModelFactory, type ModelConfig } from "@/server/ai/models/factory";

const config: ModelConfig = {
  models: { vision: "vendor/vision-a", agent: "vendor/agent-a", analytics: "vendor/analytics-a" },
  agentReasoningEffort: "medium",
};

function setup() {
  const chat = vi.fn((modelId: string, settings?: unknown) => ({ specificationVersion: "v4", provider: "fake", modelId, settings }));
  const factory = createModelFactory({ config, provider: { chat } as never });
  return { chat, getModel: factory.getModel };
}

describe("getModel (TAC-001-06)", () => {
  it("uses the per-step model ID from config", () => {
    const { getModel } = setup();
    expect(getModel("vision").modelId).toBe("vendor/vision-a");
    expect(getModel("agent").modelId).toBe("vendor/agent-a");
    expect(getModel("analytics").modelId).toBe("vendor/analytics-a");
  });

  it("lets a per-call override win without touching other steps", () => {
    const { getModel } = setup();
    expect(getModel("vision", { modelId: "vendor/other" }).modelId).toBe("vendor/other");
    expect(getModel("vision").modelId).toBe("vendor/vision-a");
  });

  it("includes usage and requires structured-output support for the vision step", () => {
    const { getModel, chat } = setup();
    getModel("vision");
    expect(chat).toHaveBeenCalledWith("vendor/vision-a", { usage: { include: true }, provider: { require_parameters: true } });
  });

  it("does not require parameters for analytics but still includes usage", () => {
    const { getModel, chat } = setup();
    getModel("analytics");
    expect(chat).toHaveBeenCalledWith("vendor/analytics-a", { usage: { include: true } });
  });

  it("exposes reasoning effort for the agent step only, overridable", () => {
    const { getModel } = setup();
    expect(getModel("agent").providerOptions).toEqual({ openrouter: { reasoning: { effort: "medium" } } });
    expect(getModel("agent", { reasoningEffort: "high" }).providerOptions).toEqual({ openrouter: { reasoning: { effort: "high" } } });
    expect(getModel("vision").providerOptions).toBeUndefined();
  });

  it("fails fast with a clear message when the API key is missing and no provider is injected", () => {
    const factory = createModelFactory({ config });
    expect(() => factory.getModel("vision")).toThrow(/OPENROUTER_API_KEY/);
  });
});
