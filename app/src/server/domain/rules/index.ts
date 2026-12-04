// Deterministic rules engine (ADR-002 §3.3, §4.1). Pure: no I/O, no clock; the business date is a parameter.
import type {
  CaseType,
  Category,
  HardRuleHit,
  HardRuleId,
  KbMetadata,
  OrderSnapshot,
  ProductCard,
  ReasonCategory,
  RuleResults,
} from "@/shared";
import { addCalendarMonths, daysBetween, fullMonthsBetween } from "../dates";

export const RETURN_WINDOW_DAYS = 14;
export const WARRANTY_MONTHS = 24;

export interface RulesInput {
  caseType: CaseType;
  reasonCategory: ReasonCategory;
  category: Category;
  modelName: string;
  formPurchaseDate: string;
  productId: number | null;
  orderGiven: boolean;
  customerHistory: { priorComplaints: number; priorReturns: number; reasonCategories: string[] };
}

/** Policy IDs per hard rule (ADR-002 §3.3). HR_UNCOVERED_REASON is ZW-7 for returns, RK-8 for complaints. */
export const HARD_RULE_POLICY: Record<HardRuleId, readonly string[]> = {
  HR_RETURN_WINDOW: ["ZW-1", "ZW-5"],
  HR_WARRANTY: ["RK-1"],
  HR_ORDER_STATUS: ["OG-1"],
  HR_NO_ORDER: ["OG-1"],
  HR_UNCOVERED_REASON: ["ZW-7", "RK-8"],
  HR_PRODUCT_NOT_IN_ORDER: ["OG-2"],
};

const normalizeName = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

function windowState(date: string, from?: string, to?: string): RuleResults["purchaseInKnownIssueWindow"] {
  if (from === undefined && to === undefined) return "not_applicable";
  const afterStart = from === undefined || date >= from;
  const beforeEnd = to === undefined || date <= to;
  return afterStart && beforeEnd ? "inside" : "outside";
}

export function computeRules(
  input: RulesInput,
  order: OrderSnapshot | null,
  card: ProductCard | null,
  kbMeta: KbMetadata,
  businessDate: string,
): RuleResults {
  const orderFound = !input.orderGiven ? "not_given" : order === null ? "no" : "yes";
  const effectivePurchaseDate = order ? order.orderDate : input.formPurchaseDate;
  const daysSincePurchase = daysBetween(effectivePurchaseDate, businessDate);
  const monthsSincePurchase = fullMonthsBetween(effectivePurchaseDate, businessDate);
  const warrantyEndDate = addCalendarMonths(effectivePurchaseDate, WARRANTY_MONTHS);
  const isReturn = input.caseType === "return";

  const returnWindow = isReturn ? (daysSincePurchase <= RETURN_WINDOW_DAYS ? "open" : "closed") : "n_a";
  const warranty = businessDate <= warrantyEndDate ? "active" : "expired";

  const item = order && input.productId !== null ? order.items.find((i) => i.productId === input.productId) : undefined;
  const productInOrder = order ? (item ? "yes" : "no") : "n_a";

  const mismatches: RuleResults["mismatches"] = [];
  if (order && item) {
    if (item.category !== input.category) {
      mismatches.push({ field: "category", formValue: input.category, orderValue: item.category });
    }
    if (normalizeName(item.name) !== normalizeName(input.modelName)) {
      mismatches.push({ field: "modelName", formValue: input.modelName, orderValue: item.name });
    }
    if (order.orderDate !== input.formPurchaseDate) {
      mismatches.push({ field: "purchaseDate", formValue: input.formPurchaseDate, orderValue: order.orderDate });
    }
  }

  const knownIssueListed = card?.knownIssueListed ?? false;
  const metaEntry = card && knownIssueListed ? kbMeta[String(card.productId)] : undefined;
  const knownIssueVerdict = metaEntry?.verdict ?? "none";
  const purchaseInKnownIssueWindow = metaEntry
    ? windowState(effectivePurchaseDate, metaEntry.affectedPurchaseFrom, metaEntry.affectedPurchaseTo)
    : "not_applicable";

  const hardRules: HardRuleHit[] = [];
  const hit = (id: HardRuleId, effect: "reject" | "human", forcesHuman: boolean, messagePl: string, policyIds?: string[]) =>
    hardRules.push({ id, policyIds: policyIds ?? [...HARD_RULE_POLICY[id]], effect, forcesHuman, messagePl });

  if (isReturn && returnWindow === "closed") {
    hit(
      "HR_RETURN_WINDOW",
      "reject",
      false,
      `Termin zwrotu (14 dni) minął: od zakupu upłynęło ${daysSincePurchase} dni (ZW-1, ZW-5).`,
    );
  }
  if (!isReturn && warranty === "expired") {
    hit("HR_WARRANTY", "reject", false, `Gwarancja (24 miesiące) wygasła ${warrantyEndDate} (RK-1).`);
  }
  if (order && order.status !== "completed") {
    const label = order.status === "cancelled" ? "anulowane" : "oczekujące";
    hit("HR_ORDER_STATUS", "reject", true, `Zamówienie jest ${label}, więc sprawa jest odrzucana i trafia do pracownika (OG-1).`);
  }
  if (!order) {
    hit("HR_NO_ORDER", "human", true, "Brak zamówienia w systemie, więc sprawa trafia do pracownika (OG-1).");
  }
  if (isReturn && input.reasonCategory === "wrong item delivered") {
    hit("HR_UNCOVERED_REASON", "human", true, "Błędnie dostarczony towar nie jest zwykłym zwrotem, więc sprawa trafia do pracownika (ZW-7).", ["ZW-7"]);
  }
  if (!isReturn && input.reasonCategory === "damaged in transport") {
    hit("HR_UNCOVERED_REASON", "human", true, "Uszkodzenie w transporcie wymaga oceny pracownika (RK-8).", ["RK-8"]);
  }
  if (order && productInOrder === "no") {
    hit("HR_PRODUCT_NOT_IN_ORDER", "human", true, "Produkt nie występuje w zamówieniu, więc sprawa trafia do pracownika (OG-2).");
  }

  return {
    businessDate,
    caseType: input.caseType,
    reasonCategory: input.reasonCategory,
    orderGiven: input.orderGiven,
    orderFound,
    orderStatus: order ? order.status : "n_a",
    productInOrder,
    effectivePurchaseDate,
    purchaseDateSource: order ? "order" : "form",
    daysSincePurchase,
    monthsSincePurchase,
    returnWindow,
    warranty,
    warrantyEndDate,
    productId: input.productId,
    cardExists: card !== null,
    knownIssueListed,
    knownIssueText: card?.knownIssuesText ?? null,
    knownIssueVerdict,
    purchaseInKnownIssueWindow,
    mismatches,
    hardRules,
    customerHistory: {
      priorComplaints: input.customerHistory.priorComplaints,
      priorReturns: input.customerHistory.priorReturns,
      reasonCategories: input.customerHistory.reasonCategories,
    },
  };
}

/** First hard rule that forces `reject`, or null. */
export function rejectingHardRule(results: RuleResults): HardRuleHit | null {
  return results.hardRules.find((h) => h.effect === "reject") ?? null;
}

/** Hard rules that send the case to a human (human effect, or reject + forcesHuman). */
export function humanHardRules(results: RuleResults): HardRuleHit[] {
  return results.hardRules.filter((h) => h.effect === "human" || h.forcesHuman);
}
