// Enum values are stored in English (ADR-000 §5) and mapped to Polish only in ./labels.
// Reason and category strings match the sample data (course-materials/exercise-data).

export const CASE_TYPES = ["complaint", "return"] as const;
export type CaseType = (typeof CASE_TYPES)[number];

export const CATEGORIES = ["laptop", "monitor", "router", "smartphone", "headphones", "smartwatch", "tablet"] as const;
export type Category = (typeof CATEGORIES)[number];

export const COMPLAINT_REASONS = [
  "battery issue",
  "connectivity issues",
  "damaged in transport",
  "manufacturing defect",
  "performance issues",
  "screen defect",
] as const;
export const RETURN_REASONS = ["changed mind", "does not meet expectations", "wrong item delivered"] as const;
export const REASON_CATEGORIES = [...COMPLAINT_REASONS, ...RETURN_REASONS] as const;
export type ReasonCategory = (typeof REASON_CATEGORIES)[number];

export const REASONS_BY_TYPE: Record<CaseType, readonly ReasonCategory[]> = {
  complaint: COMPLAINT_REASONS,
  return: RETURN_REASONS,
};

export function isReasonAllowed(caseType: CaseType, reason: string): reason is ReasonCategory {
  return (REASONS_BY_TYPE[caseType] as readonly string[]).includes(reason);
}

export const DECISIONS = ["accept", "reject", "partial_refund"] as const;
export type Decision = (typeof DECISIONS)[number];

export const ROUTINGS = ["auto", "human", "ask_info"] as const;
export type Routing = (typeof ROUTINGS)[number];

export const DECISION_SOURCES = ["ai", "human"] as const;
export type DecisionSource = (typeof DECISION_SOURCES)[number];

export const ORDER_STATUSES = ["completed", "cancelled", "pending"] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const PIPELINE_STEPS = ["image", "rules", "jev", "agent"] as const;
export type PipelineStep = (typeof PIPELINE_STEPS)[number];

export const PROGRESS_STATES = ["waiting", "running", "done", "unavailable"] as const;
export type ProgressState = (typeof PROGRESS_STATES)[number];

export const STEP_STATUSES = ["ok", "failed", "skipped"] as const;
export type StepStatus = (typeof STEP_STATUSES)[number];

export const ANALYSIS_STATUSES = ["pending", "running", "done", "done_with_failures", "failed"] as const;
export type AnalysisStatus = (typeof ANALYSIS_STATUSES)[number];

export const CARD_VERDICTS = ["qualifies", "excludes", "not_applicable"] as const;
export type CardVerdict = (typeof CARD_VERDICTS)[number];

export const KB_VERDICTS = ["qualifies", "excludes"] as const;
export type KbVerdict = (typeof KB_VERDICTS)[number];

export const HARD_RULE_IDS = [
  "HR_RETURN_WINDOW",
  "HR_WARRANTY",
  "HR_ORDER_STATUS",
  "HR_NO_ORDER",
  "HR_UNCOVERED_REASON",
  "HR_PRODUCT_NOT_IN_ORDER",
] as const;
export type HardRuleId = (typeof HARD_RULE_IDS)[number];

/** Routing reason codes (ADR-002 §3.3–3.4). `LOW_CONFIDENCE:<question>` is built from JEV_QUESTIONS. */
export const ROUTING_REASON_CODES = [
  ...HARD_RULE_IDS,
  "MISMATCH",
  "INJECTION",
  "PARTIAL_REFUND",
  "BATCH_UNVERIFIED",
  "CONFLICT",
  "IMAGE_UNAVAILABLE",
  "JEV_UNAVAILABLE",
  "LOW_CONFIDENCE",
  "NOT_AUTO",
] as const;
export type RoutingReasonCode = (typeof ROUTING_REASON_CODES)[number];

export const JEV_QUESTIONS = ["known_issue_match", "user_caused_damage", "recommended_decision", "next_step"] as const;
export type JevQuestion = (typeof JEV_QUESTIONS)[number];

/** Safest option first (D-002-3). */
export const JEV_DECISION_OPTIONS = ["reject", "partial_refund", "accept"] as const;
export const JEV_NEXT_STEP_OPTIONS = ["send_to_human", "ask_customer", "decide_automatically"] as const;
export type JevNextStep = (typeof JEV_NEXT_STEP_OPTIONS)[number];

export const IMAGE_FORMATS = ["jpeg", "png", "webp"] as const;
export type ImageFormat = (typeof IMAGE_FORMATS)[number];
