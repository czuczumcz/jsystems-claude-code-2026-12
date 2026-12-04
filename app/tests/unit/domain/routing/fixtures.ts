import type { HardRuleHit, JevAnswers, Proposal, RuleResults, Thresholds } from "@/shared";

export const THRESHOLDS: Thresholds = {
  known_issue_match: { yesAt: 0.7, noAt: 0.3 },
  user_caused_damage: { yesAt: 0.7, noAt: 0.3 },
  recommended_decision: { minTop: 0.6 },
  next_step: { minTop: 0.6 },
};

export function rules(over: Partial<RuleResults> = {}): RuleResults {
  return {
    businessDate: "2026-07-01",
    caseType: "complaint",
    reasonCategory: "manufacturing defect",
    orderGiven: true,
    orderFound: "yes",
    orderStatus: "completed",
    productInOrder: "yes",
    effectivePurchaseDate: "2026-01-10",
    purchaseDateSource: "order",
    daysSincePurchase: 172,
    monthsSincePurchase: 5,
    returnWindow: "n_a",
    warranty: "active",
    warrantyEndDate: "2028-01-10",
    productId: 20,
    cardExists: false,
    knownIssueListed: false,
    knownIssueText: null,
    knownIssueVerdict: "none",
    purchaseInKnownIssueWindow: "not_applicable",
    mismatches: [],
    hardRules: [],
    customerHistory: { priorComplaints: 0, priorReturns: 0, reasonCategories: [] },
    ...over,
  };
}

export const HR: Record<string, HardRuleHit> = {
  window: { id: "HR_RETURN_WINDOW", policyIds: ["ZW-1", "ZW-5"], effect: "reject", forcesHuman: false, messagePl: "Termin zwrotu minął" },
  warranty: { id: "HR_WARRANTY", policyIds: ["RK-1"], effect: "reject", forcesHuman: false, messagePl: "Gwarancja wygasła" },
  status: { id: "HR_ORDER_STATUS", policyIds: ["OG-1"], effect: "reject", forcesHuman: true, messagePl: "Zamówienie anulowane" },
  noOrder: { id: "HR_NO_ORDER", policyIds: ["OG-1"], effect: "human", forcesHuman: true, messagePl: "Brak numeru zamówienia" },
  uncovered: { id: "HR_UNCOVERED_REASON", policyIds: ["RK-8"], effect: "human", forcesHuman: true, messagePl: "Uszkodzenie w transporcie" },
  notInOrder: { id: "HR_PRODUCT_NOT_IN_ORDER", policyIds: ["OG-2"], effect: "human", forcesHuman: true, messagePl: "Produktu nie ma w zamówieniu" },
};

type Dec = "reject" | "partial_refund" | "accept";
type Next = "send_to_human" | "ask_customer" | "decide_automatically";

export function jev(
  o: {
    kim?: number | "refusal";
    ucd?: number | "refusal";
    dec?: Dec;
    decP?: number;
    next?: Next;
    nextP?: number;
  } = {},
): JevAnswers {
  const dec = o.dec ?? "accept";
  const decP = o.decP ?? 0.9;
  const next = o.next ?? "decide_automatically";
  const nextP = o.nextP ?? 0.9;
  const spread = <T extends string>(opts: readonly T[], pick: T, p: number) =>
    Object.fromEntries(opts.map((x) => [x, x === pick ? p : (1 - p) / (opts.length - 1)])) as Record<T, number>;
  return {
    known_issue_match: o.kim === "refusal" ? { type: "refusal" } : { type: "noul", noul: o.kim ?? 0.1 },
    user_caused_damage: o.ucd === "refusal" ? { type: "refusal" } : { type: "noul", noul: o.ucd ?? 0.1 },
    recommended_decision: {
      choice: dec,
      probabilities: spread(["reject", "partial_refund", "accept"] as const, dec, decP),
      confidence: decP,
    },
    next_step: {
      choice: next,
      probabilities: spread(["send_to_human", "ask_customer", "decide_automatically"] as const, next, nextP),
      confidence: nextP,
    },
  };
}

export function proposal(over: Partial<Proposal> = {}): Proposal {
  return {
    decision: "accept",
    citedRuleIds: ["RK-3"],
    knownIssue: { cited: false, productName: null, text: null, cardVerdict: "not_applicable" },
    justificationPl: "Wada fabryczna w okresie gwarancji.",
    imageFindingsPl: "Brak uszkodzeń mechanicznych.",
    nextStepsAgent: ["Przyjmij sprzęt do serwisu"],
    nextStepsCustomer: ["Dostarcz urządzenie"],
    customerQuestions: [],
    conflictNotePl: null,
    injectionSuspected: false,
    ...over,
  };
}
