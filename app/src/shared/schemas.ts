import { z } from "zod";
import { isIsoDate } from "./dates";
import {
  ANALYSIS_STATUSES,
  CARD_VERDICTS,
  CASE_TYPES,
  CATEGORIES,
  DECISIONS,
  DECISION_SOURCES,
  HARD_RULE_IDS,
  JEV_DECISION_OPTIONS,
  JEV_NEXT_STEP_OPTIONS,
  KB_VERDICTS,
  ORDER_STATUSES,
  PIPELINE_STEPS,
  PROGRESS_STATES,
  REASON_CATEGORIES,
  ROUTINGS,
  isReasonAllowed,
} from "./enums";

// ---------------------------------------------------------------------------
// Primitives
// ---------------------------------------------------------------------------

export const IsoDateSchema = z.string().refine(isIsoDate, { message: "Nieprawidłowa data (RRRR-MM-DD)" });
export const CaseTypeSchema = z.enum(CASE_TYPES);
export const CategorySchema = z.enum(CATEGORIES);
export const ReasonCategorySchema = z.enum(REASON_CATEGORIES);
export const DecisionSchema = z.enum(DECISIONS);
export const RoutingSchema = z.enum(ROUTINGS);
export const DecisionSourceSchema = z.enum(DECISION_SOURCES);
export const OrderStatusSchema = z.enum(ORDER_STATUSES);
export const HardRuleIdSchema = z.enum(HARD_RULE_IDS);
export const PipelineStepSchema = z.enum(PIPELINE_STEPS);
export const ProgressStateSchema = z.enum(PROGRESS_STATES);
export const AnalysisStatusSchema = z.enum(ANALYSIS_STATUSES);
export const PolicyRuleIdSchema = z.string().regex(/^(ZW|RK|OG)-\d+$/, "Nieznany identyfikator reguły");

const probability = z.number().min(0).max(1);
const yesNoUncertain = z.enum(["yes", "no", "uncertain"]);
const yesNoCannotJudge = z.enum(["yes", "no", "cannot_judge"]);

// ---------------------------------------------------------------------------
// Case form (AC-01..04). The image is validated separately (server/images, AC-10).
// ---------------------------------------------------------------------------

export const FORM_MESSAGES = {
  descriptionRequired: "Opis jest wymagany dla reklamacji",
  futureDate: (businessDate: string) => `Data zakupu nie może być późniejsza niż ${businessDate}`,
  required: "Pole jest wymagane",
  reasonForType: "Wybierz przyczynę odpowiednią dla typu sprawy",
  orderNotFound: (orderId: number | string) => `Nie znaleziono zamówienia o numerze ${orderId}`,
  imageFormat: "Dozwolone formaty: JPEG, PNG, WebP",
  imageTooLarge: "Plik przekracza limit 10 MB",
  imageRequired: "Dodaj jedno zdjęcie",
} as const;

const optionalPositiveInt = z
  .union([z.number(), z.string()])
  .optional()
  .transform((v, ctx) => {
    if (v === undefined || v === "") return undefined;
    const n = typeof v === "number" ? v : Number(v);
    if (!Number.isInteger(n) || n <= 0) {
      ctx.addIssue({ code: "custom", message: "Podaj dodatnią liczbę całkowitą" });
      return z.NEVER;
    }
    return n;
  });

/** Builds the shared form schema; the business date is a parameter (D-000-3). */
export function buildCaseFormSchema(businessDate: string) {
  return z
    .object({
      caseType: CaseTypeSchema,
      orderId: optionalPositiveInt,
      productId: optionalPositiveInt,
      category: CategorySchema,
      modelName: z.string().trim().min(1, FORM_MESSAGES.required).max(200),
      purchaseDate: IsoDateSchema,
      reasonCategory: ReasonCategorySchema,
      description: z.string().max(4000).default(""),
    })
    .superRefine((v, ctx) => {
      if (v.caseType === "complaint" && v.description.trim() === "") {
        ctx.addIssue({ code: "custom", path: ["description"], message: FORM_MESSAGES.descriptionRequired });
      }
      if (v.purchaseDate > businessDate) {
        ctx.addIssue({ code: "custom", path: ["purchaseDate"], message: FORM_MESSAGES.futureDate(businessDate) });
      }
      if (!isReasonAllowed(v.caseType, v.reasonCategory)) {
        ctx.addIssue({ code: "custom", path: ["reasonCategory"], message: FORM_MESSAGES.reasonForType });
      }
    });
}
export type CaseFormInput = z.input<ReturnType<typeof buildCaseFormSchema>>;
export type CaseForm = z.output<ReturnType<typeof buildCaseFormSchema>>;

// ---------------------------------------------------------------------------
// Orders and customer history (ADR-000 §6, ADR-003 §5)
// ---------------------------------------------------------------------------

export const OrderItemSchema = z.object({
  productId: z.number().int(),
  name: z.string(),
  category: CategorySchema,
  quantity: z.number().int(),
});
export type OrderItem = z.infer<typeof OrderItemSchema>;

export const OrderSnapshotSchema = z.object({
  orderId: z.number().int(),
  orderDate: IsoDateSchema,
  status: OrderStatusSchema,
  customerId: z.number().int(),
  items: z.array(OrderItemSchema),
});
export type OrderSnapshot = z.infer<typeof OrderSnapshotSchema>;

export const CustomerHistoryRowSchema = z.object({
  source: z.enum(["history", "app"]),
  type: CaseTypeSchema,
  reasonCategory: z.string(),
  createdAt: z.string(),
  productName: z.string().nullable(),
  decision: z.string().nullable(),
});
export const CustomerHistorySchema = z.object({
  priorComplaints: z.number().int().nonnegative(),
  priorReturns: z.number().int().nonnegative(),
  reasonCategories: z.array(z.string()),
  rows: z.array(CustomerHistoryRowSchema).max(50).default([]),
});
export type CustomerHistory = z.infer<typeof CustomerHistorySchema>;
export type CustomerHistoryRow = z.infer<typeof CustomerHistoryRowSchema>;

/** GET /api/orders/{id} response. */
export const OrderResponseSchema = z.object({
  order: OrderSnapshotSchema,
  customerHistory: CustomerHistorySchema,
});
export type OrderResponse = z.infer<typeof OrderResponseSchema>;

// ---------------------------------------------------------------------------
// Knowledge base (ADR-002 §3.5–3.6)
// ---------------------------------------------------------------------------

export const ProductCardSchema = z.object({
  productId: z.number().int(),
  name: z.string(),
  category: z.string(),
  fileName: z.string(),
  specText: z.string(),
  warrantyText: z.string(),
  knownIssuesText: z.string().nullable(),
  knownIssueListed: z.boolean(),
  fullText: z.string(),
});
export type ProductCard = z.infer<typeof ProductCardSchema>;

export const KbMetadataEntrySchema = z
  .object({
    verdict: z.enum(KB_VERDICTS),
    affectedPurchaseFrom: IsoDateSchema.optional(),
    affectedPurchaseTo: IsoDateSchema.optional(),
  })
  .strict();
export const KbMetadataSchema = z.record(z.string().regex(/^\d+$/), KbMetadataEntrySchema);
export type KbMetadataEntry = z.infer<typeof KbMetadataEntrySchema>;
export type KbMetadata = z.infer<typeof KbMetadataSchema>;

// ---------------------------------------------------------------------------
// Rules (ADR-002 §4.1)
// ---------------------------------------------------------------------------

export const MismatchSchema = z.object({
  field: z.enum(["category", "modelName", "purchaseDate"]),
  formValue: z.string(),
  orderValue: z.string(),
});
export type Mismatch = z.infer<typeof MismatchSchema>;

export const HardRuleHitSchema = z.object({
  id: HardRuleIdSchema,
  policyIds: z.array(PolicyRuleIdSchema).min(1),
  effect: z.enum(["reject", "human"]),
  /** reject-effect rules that also force human (HR_ORDER_STATUS) list both. */
  forcesHuman: z.boolean(),
  messagePl: z.string(),
});
export type HardRuleHit = z.infer<typeof HardRuleHitSchema>;

export const RuleResultsSchema = z.object({
  businessDate: IsoDateSchema,
  caseType: CaseTypeSchema,
  reasonCategory: ReasonCategorySchema,
  orderGiven: z.boolean(),
  orderFound: z.enum(["yes", "no", "not_given"]),
  orderStatus: z.enum(["completed", "cancelled", "pending", "n_a"]),
  productInOrder: z.enum(["yes", "no", "n_a"]),
  effectivePurchaseDate: IsoDateSchema,
  purchaseDateSource: z.enum(["order", "form"]),
  daysSincePurchase: z.number().int(),
  monthsSincePurchase: z.number().int(),
  returnWindow: z.enum(["open", "closed", "n_a"]),
  warranty: z.enum(["active", "expired"]),
  warrantyEndDate: IsoDateSchema,
  productId: z.number().int().nullable(),
  cardExists: z.boolean(),
  knownIssueListed: z.boolean(),
  knownIssueText: z.string().nullable(),
  knownIssueVerdict: z.enum(["qualifies", "excludes", "none"]),
  purchaseInKnownIssueWindow: z.enum(["inside", "outside", "not_applicable"]),
  mismatches: z.array(MismatchSchema),
  hardRules: z.array(HardRuleHitSchema),
  customerHistory: z.object({
    priorComplaints: z.number().int().nonnegative(),
    priorReturns: z.number().int().nonnegative(),
    reasonCategories: z.array(z.string()),
  }),
});
export type RuleResults = z.infer<typeof RuleResultsSchema>;

// ---------------------------------------------------------------------------
// Image analysis (ADR-001 §4)
// ---------------------------------------------------------------------------

export const ImageAnalysisSchema = z.object({
  damageVisible: yesNoUncertain,
  damageType: z.string().nullable(),
  damageLocation: z.string().nullable(),
  likelyCause: z.enum(["manufacturing_or_wear", "external_force", "liquid", "user_handling", "unknown"]),
  signsOfUse: yesNoUncertain,
  appearsComplete: yesNoCannotJudge,
  originalPackagingVisible: yesNoCannotJudge,
  resellableAsNew: yesNoUncertain,
  visibleText: z.string(),
  uncertaintyNote: z.string(),
  summaryPl: z.string().min(1),
});
export type ImageAnalysis = z.infer<typeof ImageAnalysisSchema>;

// ---------------------------------------------------------------------------
// Jev (ADR-002 §2, §4.3–4.4)
// ---------------------------------------------------------------------------

// Answer shapes confirmed by the first real capture (T09, gate G1): every answer carries `type`;
// a refusal is `{ type: "refusal" }` with no value. `type` stays optional on noul/choice for tolerance.
const refusal = z.object({ type: z.literal("refusal") }).passthrough();
const noul = z.object({ type: z.literal("noul").optional(), noul: probability, confidence: probability.optional() }).passthrough();

function choiceAnswer<const T extends readonly [string, ...string[]]>(options: T) {
  const probs = z.object(Object.fromEntries(options.map((o) => [o, probability])) as Record<T[number], typeof probability>);
  return z
    .object({ type: z.literal("choice").optional(), choice: z.enum(options), probabilities: probs, confidence: probability.optional() })
    .passthrough();
}

export const NoulAnswerSchema = z.union([noul, refusal]);
export const DecisionChoiceAnswerSchema = z.union([choiceAnswer(JEV_DECISION_OPTIONS), refusal]);
export const NextStepChoiceAnswerSchema = z.union([choiceAnswer(JEV_NEXT_STEP_OPTIONS), refusal]);

export const JevAnswersSchema = z.object({
  known_issue_match: NoulAnswerSchema,
  user_caused_damage: NoulAnswerSchema,
  recommended_decision: DecisionChoiceAnswerSchema,
  next_step: NextStepChoiceAnswerSchema,
});
export type JevAnswers = z.infer<typeof JevAnswersSchema>;

export const NoulThresholdSchema = z
  .object({ yesAt: probability, noAt: probability })
  .refine((t) => t.noAt <= t.yesAt, { message: "noAt must be <= yesAt" });
export const ChoiceThresholdSchema = z.object({ minTop: probability });
export const ThresholdsSchema = z.object({
  known_issue_match: NoulThresholdSchema,
  user_caused_damage: NoulThresholdSchema,
  recommended_decision: ChoiceThresholdSchema,
  next_step: ChoiceThresholdSchema,
});
export type Thresholds = z.infer<typeof ThresholdsSchema>;

/** One judgment after thresholds (ADR-002 §3.4); shown in the panel (AC-38). */
export const InterpretedJudgmentSchema = z.object({
  question: z.enum(["known_issue_match", "user_caused_damage", "recommended_decision", "next_step"]),
  /** "yes"/"no"/"uncertain" for noul; the chosen option for choice; "refusal" for refusals. */
  value: z.string(),
  probability: probability.nullable(),
  threshold: probability,
  meetsThreshold: z.boolean(),
  /** false when the routing ignores the judgment (known_issue_match without a listed issue). */
  usedForRouting: z.boolean(),
});
export type InterpretedJudgment = z.infer<typeof InterpretedJudgmentSchema>;

export const RoutingReasonSchema = z.object({ code: z.string(), messagePl: z.string(), policyId: PolicyRuleIdSchema.nullable() });
export type RoutingReason = z.infer<typeof RoutingReasonSchema>;

export const InterpretedJevSchema = z.object({
  judgments: z.array(InterpretedJudgmentSchema).length(4),
  lowConfidenceReasons: z.array(RoutingReasonSchema),
  thresholds: ThresholdsSchema,
  modelSnapshot: z.string().nullable(),
});
export type InterpretedJev = z.infer<typeof InterpretedJevSchema>;

// ---------------------------------------------------------------------------
// Agent proposal (ADR-001 §4). Cited IDs are checked against the parsed policy in server/ai.
// ---------------------------------------------------------------------------

export const KnownIssueCitationSchema = z.object({
  cited: z.boolean(),
  productName: z.string().nullable(),
  text: z.string().nullable(),
  cardVerdict: z.enum(CARD_VERDICTS),
});
export type KnownIssueCitation = z.infer<typeof KnownIssueCitationSchema>;

export const ProposalSchema = z.object({
  decision: DecisionSchema,
  citedRuleIds: z.array(PolicyRuleIdSchema).min(1),
  knownIssue: KnownIssueCitationSchema,
  justificationPl: z.string().min(1).max(1500),
  imageFindingsPl: z.string(),
  nextStepsAgent: z.array(z.string()),
  nextStepsCustomer: z.array(z.string()),
  customerQuestions: z.array(z.string()),
  conflictNotePl: z.string().nullable(),
  injectionSuspected: z.boolean(),
});
export type Proposal = z.infer<typeof ProposalSchema>;

export const FinalizedProposalSchema = ProposalSchema.extend({
  /** The agent's own decision before hard-rule enforcement. */
  agentDecision: DecisionSchema,
  routing: RoutingSchema,
  routingReasons: z.array(RoutingReasonSchema),
  hardRuleOverride: HardRuleIdSchema.nullable(),
  conflict: z.boolean(),
  conflicts: z.array(z.object({ code: z.string(), messagePl: z.string() })),
  source: z.enum(["pipeline", "chat"]),
  sequence: z.number().int().positive(),
});
export type FinalizedProposal = z.infer<typeof FinalizedProposalSchema>;

// ---------------------------------------------------------------------------
// UI data parts (ADR-001 §4)
// ---------------------------------------------------------------------------

export const ProgressDataSchema = z.object({
  steps: z.object({
    image: ProgressStateSchema,
    rules: ProgressStateSchema,
    jev: ProgressStateSchema,
    agent: ProgressStateSchema,
  }),
});
export type ProgressData = z.infer<typeof ProgressDataSchema>;

export const WarningSchema = z.object({ code: z.string(), messagePl: z.string() });
export type Warning = z.infer<typeof WarningSchema>;

export const StepAvailabilitySchema = z.object({
  image: z.enum(["ok", "unavailable", "skipped", "pending"]),
  jev: z.enum(["ok", "unavailable", "skipped", "pending"]),
  agent: z.enum(["ok", "unavailable", "skipped", "pending"]),
});

export const PanelDataSchema = z.object({
  ruleResults: RuleResultsSchema.nullable(),
  jev: InterpretedJevSchema.nullable(),
  imageAnalysis: ImageAnalysisSchema.nullable(),
  steps: StepAvailabilitySchema,
  routing: RoutingSchema.nullable(),
  routingReasons: z.array(RoutingReasonSchema),
  proposal: FinalizedProposalSchema.nullable(),
  warnings: z.array(WarningSchema),
});
export type PanelData = z.infer<typeof PanelDataSchema>;

export const ErrorDataSchema = z.object({ code: z.string(), messagePl: z.string() });
export type ErrorData = z.infer<typeof ErrorDataSchema>;

/** Schemas for `validateUIMessages({ dataSchemas })` and the client's typed parts. */
export const dataPartSchemas = {
  progress: ProgressDataSchema,
  panel: PanelDataSchema,
  error: ErrorDataSchema,
} as const;

export type CaseUIDataTypes = {
  progress: ProgressData;
  panel: PanelData;
  error: ErrorData;
};

// ---------------------------------------------------------------------------
// API DTOs (ADR-000 §6)
// ---------------------------------------------------------------------------

export const ApiErrorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    fieldErrors: z.record(z.string(), z.string()).optional(),
  }),
});
export type ApiError = z.infer<typeof ApiErrorSchema>;

export const CreateCaseResponseSchema = z.object({ caseId: z.string().uuid() });

export const DecisionRequestSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("confirm") }),
  z.object({
    action: z.literal("override"),
    decision: DecisionSchema,
    reason: z.string().refine((r) => r.trim().length >= 10, { message: "Powód musi mieć co najmniej 10 znaków" }),
  }),
]);
export type DecisionRequest = z.infer<typeof DecisionRequestSchema>;

export const FinalDecisionSchema = z.object({
  finalDecision: DecisionSchema,
  decisionSource: DecisionSourceSchema,
  overrideReason: z.string().nullable(),
  proposalId: z.number().int().nullable(),
  decidedAt: z.string(),
});
export type FinalDecision = z.infer<typeof FinalDecisionSchema>;

export const CaseFormDataSchema = z.object({
  caseType: CaseTypeSchema,
  orderId: z.number().int().nullable(),
  productId: z.number().int().nullable(),
  customerId: z.number().int().nullable(),
  category: CategorySchema,
  modelName: z.string(),
  formPurchaseDate: IsoDateSchema,
  effectivePurchaseDate: IsoDateSchema,
  reasonCategory: ReasonCategorySchema,
  description: z.string(),
});
export type CaseFormData = z.infer<typeof CaseFormDataSchema>;

export const StepRecordSchema = z.object({
  step: PipelineStepSchema,
  attempt: z.number().int().positive(),
  status: z.enum(["ok", "failed", "skipped"]),
  errorCode: z.string().nullable(),
  errorMessage: z.string().nullable(),
  modelId: z.string().nullable(),
  modelSnapshot: z.string().nullable(),
  promptVersion: z.string().nullable(),
  output: z.unknown().nullable(),
  startedAt: z.string(),
  finishedAt: z.string().nullable(),
});
export type StepRecord = z.infer<typeof StepRecordSchema>;

/** Stored chat message (AI SDK UIMessage shape kept loose here; validated with validateUIMessages on the server). */
export const StoredMessageSchema = z.object({
  id: z.string(),
  role: z.enum(["user", "assistant", "system"]),
  parts: z.array(z.record(z.string(), z.unknown())),
  metadata: z.unknown().optional(),
});
export type StoredMessage = z.infer<typeof StoredMessageSchema>;

/** GET /api/cases/{id} */
export const CaseViewSchema = z.object({
  id: z.string(),
  createdAt: z.string(),
  businessDate: IsoDateSchema,
  analysisStatus: AnalysisStatusSchema,
  form: CaseFormDataSchema,
  image: z.object({ width: z.number().int(), height: z.number().int(), bytes: z.number().int(), originalType: z.string() }),
  warnings: z.array(WarningSchema),
  steps: z.array(StepRecordSchema),
  ruleResults: RuleResultsSchema.nullable(),
  imageAnalysis: ImageAnalysisSchema.nullable(),
  jev: InterpretedJevSchema.nullable(),
  currentProposal: FinalizedProposalSchema.nullable(),
  proposalId: z.number().int().nullable(),
  proposalCount: z.number().int().nonnegative(),
  finalDecision: FinalDecisionSchema.nullable(),
  messages: z.array(StoredMessageSchema),
});
export type CaseView = z.infer<typeof CaseViewSchema>;

/** GET /api/cases row (AC-50). */
export const CaseListRowSchema = z.object({
  id: z.string(),
  createdAt: z.string(),
  caseType: CaseTypeSchema,
  productName: z.string(),
  reasonCategory: ReasonCategorySchema,
  proposalDecision: DecisionSchema.nullable(),
  routing: RoutingSchema.nullable(),
  finalDecision: DecisionSchema.nullable(),
  decisionSource: DecisionSourceSchema.nullable(),
  analysisStatus: AnalysisStatusSchema,
});
export type CaseListRow = z.infer<typeof CaseListRowSchema>;

export const CaseListResponseSchema = z.object({ rows: z.array(CaseListRowSchema), nextCursor: z.string().nullable() });
export type CaseListResponse = z.infer<typeof CaseListResponseSchema>;

/** GET /api/meta */
export const MetaResponseSchema = z.object({
  businessDate: IsoDateSchema,
  caseTypes: z.array(z.object({ value: CaseTypeSchema, label: z.string() })),
  categories: z.array(z.object({ value: CategorySchema, label: z.string() })),
  reasonsByType: z.record(CaseTypeSchema, z.array(z.object({ value: ReasonCategorySchema, label: z.string() }))),
  enableAnalytics: z.boolean(),
});
export type MetaResponse = z.infer<typeof MetaResponseSchema>;
