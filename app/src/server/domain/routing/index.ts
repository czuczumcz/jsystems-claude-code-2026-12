import {
  INJECTION_NOTE,
  decisionLabel,
  JEV_QUESTIONS,
  type Decision,
  type FinalizedProposal,
  type HardRuleHit,
  type HardRuleId,
  type InterpretedJev,
  type InterpretedJudgment,
  type JevAnswers,
  type JevQuestion,
  type Proposal,
  type Routing,
  type RoutingReason,
  type RuleResults,
  type Thresholds,
} from "@/shared";

// Threshold application and final-proposal enforcement (ADR-002 §3.4, PRD AC-23, AC-27..30, AC-33, AC-34, AC-37).
// Pure: no I/O, no clock. Hard rules always win; any doubt routes to a human.

const QUESTION_LABELS: Record<JevQuestion, string> = {
  known_issue_match: "zgodność ze znanym problemem",
  user_caused_damage: "uszkodzenie z winy użytkownika",
  recommended_decision: "rekomendowana decyzja",
  next_step: "następny krok",
};

function interpretNoul(
  question: "known_issue_match" | "user_caused_damage",
  answer: JevAnswers["known_issue_match"],
  t: Thresholds["known_issue_match"],
  usedForRouting: boolean,
): InterpretedJudgment {
  if (answer.type === "refusal") {
    return { question, value: "refusal", probability: null, threshold: t.yesAt, meetsThreshold: false, usedForRouting };
  }
  const p = answer.noul;
  if (p >= t.yesAt) return { question, value: "yes", probability: p, threshold: t.yesAt, meetsThreshold: true, usedForRouting };
  if (p <= t.noAt) return { question, value: "no", probability: p, threshold: t.noAt, meetsThreshold: true, usedForRouting };
  return { question, value: "uncertain", probability: p, threshold: t.yesAt, meetsThreshold: false, usedForRouting };
}

function interpretChoice(
  question: "recommended_decision" | "next_step",
  answer: JevAnswers["recommended_decision"] | JevAnswers["next_step"],
  minTop: number,
): InterpretedJudgment {
  if (answer.type === "refusal") {
    return { question, value: "refusal", probability: null, threshold: minTop, meetsThreshold: false, usedForRouting: true };
  }
  const probs = answer.probabilities as Record<string, number>;
  const p = probs[answer.choice] as number;
  return { question, value: answer.choice, probability: p, threshold: minTop, meetsThreshold: p >= minTop, usedForRouting: true };
}

/** Interprets Jev answers against the thresholds. A value exactly at a threshold counts as met. */
export function applyThresholds(
  answers: JevAnswers,
  thresholds: Thresholds,
  ruleResults: RuleResults,
  modelSnapshot: string | null = null,
): InterpretedJev {
  const judgments: InterpretedJudgment[] = [
    interpretNoul("known_issue_match", answers.known_issue_match, thresholds.known_issue_match, ruleResults.knownIssueListed),
    interpretNoul("user_caused_damage", answers.user_caused_damage, thresholds.user_caused_damage, true),
    interpretChoice("recommended_decision", answers.recommended_decision, thresholds.recommended_decision.minTop),
    interpretChoice("next_step", answers.next_step, thresholds.next_step.minTop),
  ];
  const lowConfidenceReasons: RoutingReason[] = judgments
    .filter((j) => j.usedForRouting && !j.meetsThreshold)
    .map((j) => ({
      code: `LOW_CONFIDENCE:${j.question}`,
      messagePl: `Niska pewność modelu Jev: ${QUESTION_LABELS[j.question]}`,
      policyId: null,
    }));
  return { judgments, lowConfidenceReasons, thresholds, modelSnapshot };
}

export interface FinalizeFlags {
  /** The image step failed (AC-45). */
  imageUnavailable: boolean;
  /** Code heuristic (domain/injection) on the description or visible image text. */
  injectionSuspected: boolean;
  source: "pipeline" | "chat";
  sequence: number;
}

/** A judgment that is confident (meets its threshold), or undefined. */
function confident(jev: InterpretedJev | null, q: JevQuestion): InterpretedJudgment | undefined {
  const j = jev?.judgments.find((x) => x.question === q);
  return j && j.meetsThreshold && j.usedForRouting ? j : undefined;
}

function hardRuleReason(hit: HardRuleHit): RoutingReason {
  return { code: hit.id, messagePl: hit.messagePl, policyId: hit.policyIds[0] as string };
}

function firstRejectingRule(r: RuleResults): HardRuleHit | undefined {
  return r.hardRules.find((h) => h.effect === "reject");
}

interface Conflict {
  code: string;
  messagePl: string;
}

function findConflicts(
  agentDecision: Decision,
  finalDecision: Decision,
  p: Proposal,
  r: RuleResults,
  jev: InterpretedJev | null,
  hardRuleDecided: boolean,
): Conflict[] {
  const conflicts: Conflict[] = [];
  const jevDecision = confident(jev, "recommended_decision");
  if (!hardRuleDecided && jevDecision && jevDecision.value !== agentDecision) {
    conflicts.push({
      code: "CONFLICT_JEV_DECISION",
      messagePl: `Agent proponuje „${decisionLabel(agentDecision)}”, a model Jev rekomenduje „${decisionLabel(jevDecision.value)}”.`,
    });
  }
  const ucd = confident(jev, "user_caused_damage");
  if (finalDecision === "accept" && r.caseType === "complaint" && ucd?.value === "yes") {
    conflicts.push({
      code: "CONFLICT_USER_DAMAGE",
      messagePl: "Agent proponuje uznanie, a model Jev ocenia uszkodzenie jako spowodowane przez użytkownika.",
    });
  }
  const kim = confident(jev, "known_issue_match");
  if (p.knownIssue.cardVerdict === "qualifies" && kim?.value === "no") {
    conflicts.push({
      code: "CONFLICT_KNOWN_ISSUE",
      messagePl: "Agent powołuje się na znany problem z karty, a model Jev ocenia, że objawy do niego nie pasują.",
    });
  }
  const issueMatched = p.knownIssue.cited || kim?.value === "yes";
  if (finalDecision === "accept" && r.knownIssueVerdict === "excludes" && issueMatched) {
    conflicts.push({
      code: "CONFLICT_CARD_EXCLUDES",
      messagePl: "Agent proponuje uznanie, a karta produktu wyłącza ten problem z gwarancji.",
    });
  }
  return conflicts;
}

/**
 * Enforces hard rules, collects human-routing reasons and conflicts, and sets the routing (ADR-002 §3.4 steps 1–3).
 * `jev` is null when the Jev step is unavailable.
 */
export function finalize(
  proposal: Proposal,
  ruleResults: RuleResults,
  jev: InterpretedJev | null,
  flags: FinalizeFlags,
): FinalizedProposal {
  // 1. Hard-rule decision.
  const rejecting = firstRejectingRule(ruleResults);
  const agentDecision = proposal.decision;
  const decision: Decision = rejecting ? "reject" : agentDecision;
  const hardRuleOverride: HardRuleId | null = rejecting && agentDecision !== "reject" ? rejecting.id : null;

  // 2. Human reasons.
  const reasons: RoutingReason[] = [];
  for (const hit of ruleResults.hardRules) if (hit.effect === "human" || hit.forcesHuman) reasons.push(hardRuleReason(hit));
  if (flags.imageUnavailable) {
    reasons.push({ code: "IMAGE_UNAVAILABLE", messagePl: "Analiza zdjęcia niedostępna", policyId: null });
  }
  if (jev === null) {
    reasons.push({ code: "JEV_UNAVAILABLE", messagePl: "Model Jev niedostępny", policyId: null });
  } else {
    reasons.push(...jev.lowConfidenceReasons);
  }
  if (ruleResults.mismatches.length > 0) {
    reasons.push({ code: "MISMATCH", messagePl: "Dane formularza różnią się od danych zamówienia", policyId: "OG-2" });
  }
  if (flags.injectionSuspected || proposal.injectionSuspected) {
    reasons.push({ code: "INJECTION", messagePl: INJECTION_NOTE, policyId: "OG-3" });
  }
  const jevDecision = confident(jev, "recommended_decision");
  if (decision === "partial_refund" || jevDecision?.value === "partial_refund") {
    reasons.push({ code: "PARTIAL_REFUND", messagePl: "Częściowy zwrot zawsze wymaga oceny pracownika", policyId: "ZW-6" });
  }
  const kim = confident(jev, "known_issue_match");
  if (kim?.value === "yes" && ruleResults.purchaseInKnownIssueWindow !== "not_applicable") {
    reasons.push({
      code: "BATCH_UNVERIFIED",
      messagePl: "Znany problem dotyczy określonych partii; partii nie da się potwierdzić z danych",
      policyId: "RK-6",
    });
  }
  const conflicts = findConflicts(agentDecision, decision, proposal, ruleResults, jev, rejecting !== undefined);
  if (conflicts.length > 0) {
    reasons.push({ code: "CONFLICT", messagePl: "Konflikt ocen między agentem, modelem Jev lub kartą produktu", policyId: null });
  }

  // 3. Routing.
  let routing: Routing;
  const next = confident(jev, "next_step");
  if (reasons.length > 0) {
    routing = "human";
  } else if (!rejecting && next?.value === "ask_customer") {
    routing = "ask_info";
  } else if (
    next?.value === "decide_automatically" &&
    jevDecision !== undefined &&
    agentDecision === jevDecision.value &&
    decision === jevDecision.value
  ) {
    routing = "auto";
  } else {
    routing = "human";
    reasons.push({
      code: "NOT_AUTO",
      messagePl: "Nie spełniono warunków automatycznej decyzji (zgodność agenta i modelu Jev)",
      policyId: null,
    });
  }

  return {
    ...proposal,
    decision,
    agentDecision,
    routing,
    routingReasons: reasons,
    hardRuleOverride,
    conflict: conflicts.length > 0,
    conflicts,
    source: flags.source,
    sequence: flags.sequence,
  };
}

export type RevisionResult =
  | { accepted: true; finalized: FinalizedProposal }
  | { accepted: false; hardRuleId: HardRuleId; policyIds: string[]; reasonPl: string };

/** Validates a chat revision: one that a hard rule would override is rejected, not overridden (ADR-002 §3.4, AC-42). */
export function validateRevision(
  proposal: Proposal,
  ruleResults: RuleResults,
  jev: InterpretedJev | null,
  flags: FinalizeFlags,
): RevisionResult {
  const rejecting = firstRejectingRule(ruleResults);
  if (rejecting && proposal.decision !== "reject") {
    return {
      accepted: false,
      hardRuleId: rejecting.id,
      policyIds: [...rejecting.policyIds],
      reasonPl: `Zmiana sprzeczna z regułą twardą ${rejecting.policyIds.join(", ")}: ${rejecting.messagePl}`,
    };
  }
  return { accepted: true, finalized: finalize(proposal, ruleResults, jev, flags) };
}

export { JEV_QUESTIONS };
