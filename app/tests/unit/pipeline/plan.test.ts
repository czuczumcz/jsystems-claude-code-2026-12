import { describe, expect, it } from "vitest";
import { planRerun } from "@/server/services/pipeline-service/plan";
import type { PipelineStep, StepStatus } from "@/shared";

const rows = (s: Partial<Record<PipelineStep, StepStatus>>) =>
  (Object.entries(s) as Array<[PipelineStep, StepStatus]>).map(([step, status]) => ({ step, status }));
const ok = { image: "ok", rules: "ok", jev: "ok", agent: "ok" } as const;

describe("planRerun (ADR-002 §3.1 retry table, AC-46)", () => {
  it("analyze always runs the four steps in order", () => {
    expect(planRerun("analyze", [])).toEqual(["image", "rules", "jev", "agent"]);
  });

  it.each([
    ["agent failed", { ...ok, agent: "failed" }, ["agent"]],
    ["jev failed", { ...ok, jev: "failed" }, ["jev", "agent"]],
    ["image failed (rules reused)", { ...ok, image: "failed" }, ["image", "jev", "agent"]],
    ["image and jev failed", { ...ok, image: "failed", jev: "failed" }, ["image", "jev", "agent"]],
    ["rules failed", { ...ok, rules: "failed" }, ["rules", "jev", "agent"]],
    ["image skipped (injected) counts as usable", { ...ok, image: "skipped", agent: "failed" }, ["agent"]],
    ["steps that never ran are rerun", { image: "ok", rules: "ok" }, ["jev", "agent"]],
    ["nothing recorded", {}, ["image", "rules", "jev", "agent"]],
    ["everything ok still reruns the agent", ok, ["agent"]],
  ] as const)("retry: %s", (_name, latest, expected) => {
    expect(planRerun("retry", rows(latest))).toEqual(expected);
  });
});
