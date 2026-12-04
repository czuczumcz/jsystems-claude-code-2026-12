import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { CaseType, Category, ImageAnalysis, ReasonCategory, RuleResults } from "@/shared";
import { JEV_DECISION_OPTIONS, JEV_NEXT_STEP_OPTIONS } from "@/shared";

/**
 * Jev request builder (ADR-002 §3.8, §4.2–4.3).
 *
 * PROVISIONAL: the exact question field names (`type`, `instructions`, `criteria`, `options`) follow
 * ADR-002 §2 as documented; they are confirmed or amended by the first real capture in T09 (gate G1).
 *
 * The state carries facts only: no dates, no day/month counts, no prices, no customer names or IDs (AC-25).
 * Only `customer_report_untrusted` may carry customer text.
 */

const QuestionFileSchema = z.object({
  version: z.string().min(1),
  questions: z.object({
    known_issue_match: z.object({ type: z.literal("noul"), instructions: z.string(), criteria: z.record(z.string(), z.string()) }),
    user_caused_damage: z.object({ type: z.literal("noul"), instructions: z.string(), criteria: z.record(z.string(), z.string()) }),
    recommended_decision: z.object({ type: z.literal("choice"), instructions: z.string(), criteria: z.record(z.string(), z.string()) }),
    next_step: z.object({ type: z.literal("choice"), instructions: z.string(), criteria: z.record(z.string(), z.string()) }),
  }),
});
export type JevQuestionsFile = z.infer<typeof QuestionFileSchema>;

export type JevQuestionDef =
  | { type: "noul"; instructions: string; criteria: Record<string, string> }
  | { type: "choice"; instructions: string; options: string[]; criteria: Record<string, string> };

export interface JevRequest {
  model: string;
  state: {
    case_type: CaseType;
    reason_category: ReasonCategory;
    product: { name: string; category: Category };
    customer_report_untrusted: string;
    image_description:
      | "unavailable"
      | {
          summary: string;
          damage_visible: ImageAnalysis["damageVisible"];
          likely_cause: ImageAnalysis["likelyCause"];
          signs_of_use: ImageAnalysis["signsOfUse"];
          appears_complete: ImageAnalysis["appearsComplete"];
        };
    product_known_issue: string;
    facts: {
      order_verified: boolean;
      order_status_ok: boolean;
      within_return_window: boolean | null;
      within_warranty: boolean;
      purchase_in_known_issue_batch_window: boolean | null;
      form_matches_order: boolean;
    };
    customer_history: { prior_complaints: number; prior_returns: number; prior_reason_categories: string[] };
    policy_summary: string;
  };
  questions: {
    known_issue_match: Extract<JevQuestionDef, { type: "noul" }>;
    user_caused_damage: Extract<JevQuestionDef, { type: "noul" }>;
    recommended_decision: Extract<JevQuestionDef, { type: "choice" }>;
    next_step: Extract<JevQuestionDef, { type: "choice" }>;
  };
}

export interface BuildJevRequestInput {
  ruleResults: RuleResults;
  imageAnalysis: ImageAnalysis | null;
  caseInput: { caseType: CaseType; reasonCategory: ReasonCategory; description: string; productName: string; category: Category };
  model: string;
  /** Path to the versioned questions file; default `<cwd>/prompts/jev-questions.json`. */
  questionsFile?: string;
}

const DEFAULT_QUESTIONS_FILE = () => path.join(process.cwd(), "prompts", "jev-questions.json");
const cache = new Map<string, JevQuestionsFile>();

/** Loads and validates the questions file; `version` is stored with the jev step. */
export function loadJevQuestions(file: string = DEFAULT_QUESTIONS_FILE()): JevQuestionsFile {
  let parsed = cache.get(file);
  if (!parsed) {
    parsed = QuestionFileSchema.parse(JSON.parse(fs.readFileSync(file, "utf8")));
    cache.set(file, parsed);
  }
  return parsed;
}

/** Short, number-free sentences: Jev reasons over the boolean facts and never recomputes periods. */
const POLICY_SUMMARY = [
  "Return rule: a return is accepted only when the order is verified and completed and the purchase is within the return window.",
  "Warranty rule: a complaint is covered only when the purchase is within the warranty period and the damage is not caused by the user.",
  "Known-issue rule: a documented known issue supports a complaint only when the reported symptom matches it and the purchase falls in the affected batch window when one applies.",
  "Mismatches between the form and the order, or missing facts, call for human review.",
].join(" ");

/** Options in safest-first order; Jev leans toward the first option (D-002-3). */
function choiceDef(
  raw: { instructions: string; criteria: Record<string, string> },
  options: readonly string[],
): Extract<JevQuestionDef, { type: "choice" }> {
  const criteria: Record<string, string> = {};
  for (const o of options) {
    const c = raw.criteria[o];
    if (c === undefined) throw new Error(`Missing criterion for option ${o}`);
    criteria[o] = c;
  }
  return { type: "choice", instructions: raw.instructions, options: [...options], criteria };
}

function noulDef(raw: { instructions: string; criteria: Record<string, string> }): Extract<JevQuestionDef, { type: "noul" }> {
  const t = raw.criteria.true;
  const f = raw.criteria.false;
  if (t === undefined || f === undefined) throw new Error("noul question needs true and false criteria");
  return { type: "noul", instructions: raw.instructions, criteria: { true: t, false: f } };
}

export function buildJevRequest(input: BuildJevRequestInput): JevRequest {
  const { ruleResults: r, imageAnalysis: img, caseInput } = input;
  const file = loadJevQuestions(input.questionsFile);
  const q = file.questions;

  return {
    model: input.model,
    state: {
      case_type: caseInput.caseType,
      reason_category: caseInput.reasonCategory,
      product: { name: caseInput.productName, category: caseInput.category },
      customer_report_untrusted: caseInput.description,
      image_description: img
        ? {
            summary: img.summaryPl,
            damage_visible: img.damageVisible,
            likely_cause: img.likelyCause,
            signs_of_use: img.signsOfUse,
            appears_complete: img.appearsComplete,
          }
        : "unavailable",
      product_known_issue: r.knownIssueText && r.knownIssueText.trim() !== "" ? r.knownIssueText : "none documented",
      facts: {
        order_verified: r.orderFound === "yes" && r.productInOrder === "yes",
        order_status_ok: r.orderStatus === "completed",
        within_return_window: r.caseType === "complaint" || r.returnWindow === "n_a" ? null : r.returnWindow === "open",
        within_warranty: r.warranty === "active",
        purchase_in_known_issue_batch_window: r.purchaseInKnownIssueWindow === "not_applicable" ? null : r.purchaseInKnownIssueWindow === "inside",
        form_matches_order: r.mismatches.length === 0,
      },
      customer_history: {
        prior_complaints: r.customerHistory.priorComplaints,
        prior_returns: r.customerHistory.priorReturns,
        prior_reason_categories: [...r.customerHistory.reasonCategories],
      },
      policy_summary: POLICY_SUMMARY,
    },
    questions: {
      known_issue_match: noulDef(q.known_issue_match),
      user_caused_damage: noulDef(q.user_caused_damage),
      recommended_decision: choiceDef(q.recommended_decision, JEV_DECISION_OPTIONS),
      next_step: choiceDef(q.next_step, JEV_NEXT_STEP_OPTIONS),
    },
  };
}
