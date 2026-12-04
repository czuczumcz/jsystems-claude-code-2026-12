import "server-only";
import { getModel } from "@/server/ai/models";
import { getConfig } from "@/server/config";
import { readCaseImage } from "@/server/images";
import { jevClientConfigFromApp } from "@/server/jev";
import { getKnowledgeBase } from "@/server/kb";
import { getPolicies } from "@/server/policies";
import { getCaseServiceDeps, type CaseServiceDeps } from "../case-service";
import type { PipelineDeps } from "./pipeline";

/** Process-wide pipeline dependencies from `getConfig()`; the case-service deps provide the repositories. */
export function getPipelineDeps(base: Pick<CaseServiceDeps, "cases" | "orders"> = getCaseServiceDeps()): PipelineDeps {
  const c = getConfig();
  return {
    cases: base.cases,
    orders: base.orders,
    kb: getKnowledgeBase(),
    policies: getPolicies(),
    kbMetadata: c.kbMetadata,
    thresholds: c.decision.thresholds,
    jevModel: c.jevModel,
    jev: { config: jevClientConfigFromApp() },
    timeouts: { imageMs: c.decision.timeouts.imageMs, agentMs: c.decision.timeouts.agentMs },
    retries: { imageInvalid: c.decision.retries.imageInvalid, agentInvalid: c.decision.retries.agentInvalid },
    models: { vision: () => getModel("vision"), agent: () => getModel("agent") },
    readImage: (caseId) => readCaseImage(c.dataDir, `uploads/${caseId}.jpg`),
  };
}
