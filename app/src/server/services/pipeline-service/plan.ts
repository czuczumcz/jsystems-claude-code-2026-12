import { PIPELINE_STEPS, type PipelineStep, type StepStatus } from "@/shared";

/** Which steps a run executes (ADR-002 §3.1 retry table, PRD AC-46). */
export type RunTrigger = "analyze" | "retry";

/**
 * `analyze` runs everything. `retry` reruns the steps whose latest attempt is not usable (failed or missing) and
 * the steps that depend on them: image -> jev -> agent, rules -> jev -> agent, jev -> agent. The agent always runs on
 * a retry (a retry exists because something failed, and a proposal must reflect the newest inputs). A `skipped`
 * image (injected analysis) counts as usable.
 */
export function planRerun(trigger: RunTrigger, latest: ReadonlyArray<{ step: PipelineStep; status: StepStatus }>): PipelineStep[] {
  if (trigger === "analyze") return [...PIPELINE_STEPS];
  const unusable = (step: PipelineStep): boolean => {
    const status = latest.find((s) => s.step === step)?.status;
    return status !== "ok" && status !== "skipped";
  };
  const run = new Set<PipelineStep>(["agent"]);
  if (unusable("image")) {
    run.add("image");
    run.add("jev");
  }
  if (unusable("rules")) {
    run.add("rules");
    run.add("jev");
  }
  if (unusable("jev")) run.add("jev");
  return PIPELINE_STEPS.filter((s) => run.has(s));
}
