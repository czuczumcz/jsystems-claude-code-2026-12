import { describe, expect, it } from "vitest";
import { loadConfig, parseDecisionConfig, parseKbMetadata, assertPinnedJevModel } from "@/server/config";
import decisionJson from "../../../config/decision-config.json";
import kbJson from "../../../config/kb-metadata.json";

describe("Jev model pin (TAC-002-03)", () => {
  it.each(["~typesafe/jev-latest", "typesafe/jev", "typesafe/jev-latest", "jev-1.13", ""])("rejects %s", (m) => {
    expect(() => assertPinnedJevModel(m)).toThrow(/JEV_MODEL/);
  });
  it.each(["typesafe/jev-1.13", "typesafe/jev-1.14"])("accepts %s", (m) => {
    expect(assertPinnedJevModel(m)).toBe(m);
  });
});

describe("decision-config.json", () => {
  it("parses the committed file with the ADR-002 §4.4 initial values", () => {
    const c = parseDecisionConfig(decisionJson);
    expect(c.jev.model).toBe("typesafe/jev-1.13");
    expect(c.thresholds.known_issue_match).toEqual({ yesAt: 0.7, noAt: 0.3 });
    expect(c.thresholds.recommended_decision.minTop).toBe(0.6);
    expect(c.timeouts).toMatchObject({ imageMs: 20000, jevMs: 10000, agentMs: 30000 });
    expect(c.images).toMatchObject({ maxUploadBytes: 10 * 1024 * 1024, maxSidePx: 1568, maxModelBytes: 1024 * 1024 });
  });
  it("rejects noAt greater than yesAt", () => {
    expect(() =>
      parseDecisionConfig({
        ...decisionJson,
        thresholds: { ...decisionJson.thresholds, known_issue_match: { yesAt: 0.3, noAt: 0.7 } },
      }),
    ).toThrow();
  });
  it("rejects an unpinned jev.model", () => {
    expect(() => parseDecisionConfig({ ...decisionJson, jev: { model: "typesafe/jev" } })).toThrow(/JEV_MODEL/);
  });
});

describe("kb-metadata.json (ADR-002 §3.6)", () => {
  it("has verdicts for the six listed issues and batch windows for X15 and ANC 700", () => {
    const m = parseKbMetadata(kbJson);
    expect(m["1"]).toEqual({ verdict: "qualifies", affectedPurchaseFrom: "2025-10-01" });
    expect(m["9"]).toEqual({ verdict: "qualifies", affectedPurchaseTo: "2024-10-31" });
    for (const id of ["3", "5", "8", "10"]) expect(m[id]?.verdict).toBe("excludes");
  });
});

describe("loadConfig", () => {
  const env = { OPENROUTER_API_KEY: "test-key", LLM_MODEL: "openai/gpt-6-luna" };
  it("applies defaults", () => {
    const c = loadConfig(env);
    expect(c.businessDate).toBe("2026-07-01");
    expect(c.models).toEqual({ vision: "openai/gpt-6-luna", agent: "openai/gpt-6-luna", analytics: "openai/gpt-6-luna" });
    expect(c.jevModel).toBe("typesafe/jev-1.13");
    expect(c.jevDecisionsUrl).toBe("https://openrouter.ai/api/alpha/decisions");
    expect(c.enableAnalytics).toBe(false);
    expect(c.dataDir).toMatch(/data$/);
    expect(c.kbDir).toMatch(/kb$/);
    expect(c.policiesDir).toMatch(/policies$/);
  });
  it("per-step overrides change only that step; empty strings count as unset (TAC-001-06)", () => {
    const c = loadConfig({ ...env, VISION_MODEL: "x/vision", AGENT_MODEL: "" });
    expect(c.models).toEqual({ vision: "x/vision", agent: "openai/gpt-6-luna", analytics: "openai/gpt-6-luna" });
  });
  it("rejects an unpinned JEV_MODEL and a bad BUSINESS_DATE", () => {
    expect(() => loadConfig({ ...env, JEV_MODEL: "~typesafe/jev-latest" })).toThrow(/JEV_MODEL/);
    expect(() => loadConfig({ ...env, BUSINESS_DATE: "2026-13-01" })).toThrow(/BUSINESS_DATE/);
  });
  it("ENABLE_ANALYTICS=true turns the flag on", () => {
    expect(loadConfig({ ...env, ENABLE_ANALYTICS: "true" }).enableAnalytics).toBe(true);
  });
  it("does not require the API key (checked at startup by the instrumentation hook)", () => {
    expect(loadConfig({}).openRouterApiKey).toBeUndefined();
  });
});
