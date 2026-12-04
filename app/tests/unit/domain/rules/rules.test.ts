import { describe, expect, it } from "vitest";
import { RuleResultsSchema, type KbMetadata, type OrderSnapshot, type ProductCard, type RuleResults } from "@/shared";
import {
  HARD_RULE_POLICY,
  computeRules,
  humanHardRules,
  rejectingHardRule,
  type RulesInput,
} from "@/server/domain/rules";

const BD = "2026-07-01";

const kbMeta: KbMetadata = {
  "1": { verdict: "qualifies", affectedPurchaseFrom: "2025-10-01" },
  "9": { verdict: "qualifies", affectedPurchaseTo: "2024-10-31" },
  "5": { verdict: "excludes" },
  "7": { verdict: "qualifies", affectedPurchaseFrom: "2025-01-01", affectedPurchaseTo: "2025-12-31" },
};

function card(over: Partial<ProductCard> = {}): ProductCard {
  return {
    productId: 1,
    name: "Nexon X15",
    category: "smartphone",
    fileName: "nexon-x15.md",
    specText: "s",
    warrantyText: "w",
    knownIssuesText: "Bateria",
    knownIssueListed: true,
    fullText: "full",
    ...over,
  };
}

function order(over: Partial<OrderSnapshot> = {}): OrderSnapshot {
  return {
    orderId: 10,
    orderDate: "2026-06-20",
    status: "completed",
    customerId: 3,
    items: [{ productId: 1, name: "Nexon X15", category: "smartphone", quantity: 1 }],
    ...over,
  };
}

function input(over: Partial<RulesInput> = {}): RulesInput {
  return {
    caseType: "return",
    reasonCategory: "changed mind",
    category: "smartphone",
    modelName: "Nexon X15",
    formPurchaseDate: "2026-06-20",
    productId: 1,
    orderGiven: true,
    customerHistory: { priorComplaints: 2, priorReturns: 1, reasonCategories: ["battery issue"] },
    ...over,
  };
}

function run(i: RulesInput, o: OrderSnapshot | null, c: ProductCard | null, bd = BD): RuleResults {
  const r = computeRules(i, o, c, kbMeta, bd);
  expect(RuleResultsSchema.safeParse(r).success).toBe(true);
  return r;
}

const ids = (r: RuleResults) => r.hardRules.map((h) => h.id);

describe("return window (AC-19)", () => {
  it("day 14 is open, no hard rule", () => {
    const r = run(input({ formPurchaseDate: "2026-06-17" }), order({ orderDate: "2026-06-17" }), card());
    expect(r.daysSincePurchase).toBe(14);
    expect(r.returnWindow).toBe("open");
    expect(ids(r)).toEqual([]);
  });
  it("day 15 is closed with HR_RETURN_WINDOW only", () => {
    const r = run(input({ formPurchaseDate: "2026-06-16" }), order({ orderDate: "2026-06-16" }), card());
    expect(r.daysSincePurchase).toBe(15);
    expect(r.returnWindow).toBe("closed");
    expect(ids(r)).toEqual(["HR_RETURN_WINDOW"]);
    expect(r.hardRules[0]).toMatchObject({ policyIds: ["ZW-1", "ZW-5"], effect: "reject", forcesHuman: false });
    expect(r.hardRules[0]?.messagePl.length).toBeGreaterThan(0);
  });
  it("day 0 is open", () => {
    const r = run(input({ formPurchaseDate: BD }), order({ orderDate: BD }), card());
    expect(r.daysSincePurchase).toBe(0);
    expect(r.returnWindow).toBe("open");
  });
  it("is n_a for complaints", () => {
    const r = run(
      input({ caseType: "complaint", reasonCategory: "battery issue", formPurchaseDate: "2026-01-01" }),
      order({ orderDate: "2026-01-01" }),
      card(),
    );
    expect(r.returnWindow).toBe("n_a");
    expect(ids(r)).toEqual([]);
  });
});

describe("warranty (AC-20)", () => {
  const complaint = (d: string, bd = BD) =>
    run(
      input({ caseType: "complaint", reasonCategory: "battery issue", formPurchaseDate: d }),
      order({ orderDate: d }),
      card(),
      bd,
    );
  it("month 24 active", () => {
    const r = complaint("2024-07-01");
    expect(r.warranty).toBe("active");
    expect(r.warrantyEndDate).toBe("2026-07-01");
    expect(r.monthsSincePurchase).toBe(24);
    expect(ids(r)).toEqual([]);
  });
  it("month 25 expired with HR_WARRANTY", () => {
    const r = complaint("2024-06-30");
    expect(r.warranty).toBe("expired");
    expect(ids(r)).toEqual(["HR_WARRANTY"]);
    expect(r.hardRules[0]).toMatchObject({ policyIds: ["RK-1"], effect: "reject", forcesHuman: false });
  });
  it("leap day clamps to 2026-02-28", () => {
    expect(complaint("2024-02-29", "2026-02-28")).toMatchObject({ warranty: "active", warrantyEndDate: "2026-02-28" });
    expect(complaint("2024-02-29", "2026-03-01").warranty).toBe("expired");
  });
  it("is reported for returns without a hard rule", () => {
    const r = run(input({ formPurchaseDate: "2026-06-16" }), order({ orderDate: "2026-06-16" }), card());
    expect(r.warranty).toBe("active");
    expect(ids(r)).not.toContain("HR_WARRANTY");
  });
});

describe("effective purchase date (AC-21) and mismatches", () => {
  it("order date wins and records a purchaseDate mismatch", () => {
    const r = run(input({ formPurchaseDate: "2026-06-25" }), order({ orderDate: "2026-06-10" }), card());
    expect(r.effectivePurchaseDate).toBe("2026-06-10");
    expect(r.purchaseDateSource).toBe("order");
    expect(r.mismatches).toEqual([{ field: "purchaseDate", formValue: "2026-06-25", orderValue: "2026-06-10" }]);
  });
  it("no order uses form date and HR_NO_ORDER", () => {
    const r = run(input({ orderGiven: false, formPurchaseDate: "2026-06-25" }), null, card());
    expect(r.effectivePurchaseDate).toBe("2026-06-25");
    expect(r.purchaseDateSource).toBe("form");
    expect(r).toMatchObject({ orderFound: "not_given", orderStatus: "n_a", productInOrder: "n_a", mismatches: [] });
    expect(ids(r)).toEqual(["HR_NO_ORDER"]);
    expect(r.hardRules[0]).toMatchObject({ policyIds: ["OG-1"], effect: "human", forcesHuman: true });
  });
  it("order given but not found -> orderFound no", () => {
    const r = run(input(), null, card());
    expect(r.orderFound).toBe("no");
    expect(ids(r)).toEqual(["HR_NO_ORDER"]);
  });
  it("category and model mismatches; model compare ignores case and whitespace", () => {
    const same = run(input({ modelName: "  nexon   X15 " }), order(), card());
    expect(same.mismatches).toEqual([]);
    const r = run(input({ category: "laptop", modelName: "Other" }), order(), card());
    expect(r.mismatches).toEqual([
      { field: "category", formValue: "laptop", orderValue: "smartphone" },
      { field: "modelName", formValue: "Other", orderValue: "Nexon X15" },
    ]);
  });
  it("no mismatches when product not in order", () => {
    const r = run(input({ productId: 99, category: "laptop" }), order(), null);
    expect(r.mismatches).toEqual([]);
  });
});

describe("order status", () => {
  it.each(["cancelled", "pending"] as const)("%s -> HR_ORDER_STATUS reject + human", (status) => {
    const r = run(input(), order({ status }), card());
    expect(r.orderStatus).toBe(status);
    expect(ids(r)).toEqual(["HR_ORDER_STATUS"]);
    expect(r.hardRules[0]).toMatchObject({ policyIds: ["OG-1"], effect: "reject", forcesHuman: true });
  });
  it("completed -> none", () => {
    const r = run(input(), order(), card());
    expect(r.orderStatus).toBe("completed");
    expect(r.orderFound).toBe("yes");
    expect(r.productInOrder).toBe("yes");
    expect(ids(r)).toEqual([]);
  });
});

describe("uncovered reasons", () => {
  it("wrong item delivered on return -> ZW-7", () => {
    const r = run(input({ reasonCategory: "wrong item delivered" }), order(), card());
    expect(r.hardRules).toHaveLength(1);
    expect(r.hardRules[0]).toMatchObject({ id: "HR_UNCOVERED_REASON", policyIds: ["ZW-7"], effect: "human" });
  });
  it("damaged in transport on complaint -> RK-8", () => {
    const r = run(input({ caseType: "complaint", reasonCategory: "damaged in transport" }), order(), card());
    expect(r.hardRules[0]).toMatchObject({ id: "HR_UNCOVERED_REASON", policyIds: ["RK-8"], effect: "human" });
  });
  it("other reasons do not trigger", () => {
    expect(ids(run(input({ caseType: "complaint", reasonCategory: "battery issue" }), order(), card()))).toEqual([]);
  });
});

describe("product not in order", () => {
  it("HR_PRODUCT_NOT_IN_ORDER when productId absent from items", () => {
    const r = run(input({ productId: 99 }), order(), null);
    expect(r.productInOrder).toBe("no");
    expect(r.hardRules[0]).toMatchObject({ id: "HR_PRODUCT_NOT_IN_ORDER", policyIds: ["OG-2"], effect: "human" });
  });
  it("null productId with a loaded order counts as not in order", () => {
    expect(run(input({ productId: null }), order(), null).productInOrder).toBe("no");
  });
});

describe("known issues and batch windows", () => {
  const x15 = (d: string) => run(input({ formPurchaseDate: d }), order({ orderDate: d }), card());
  it("X15 window from 2025-10-01", () => {
    expect(x15("2025-09-30")).toMatchObject({ knownIssueVerdict: "qualifies", purchaseInKnownIssueWindow: "outside" });
    expect(x15("2025-10-01").purchaseInKnownIssueWindow).toBe("inside");
  });
  it("ANC 700 window to 2024-10-31", () => {
    const anc = (d: string) =>
      run(
        input({ productId: 9, formPurchaseDate: d }),
        order({ orderDate: d, items: [{ productId: 9, name: "Nexon X15", category: "smartphone", quantity: 1 }] }),
        card({ productId: 9 }),
      );
    expect(anc("2024-10-31").purchaseInKnownIssueWindow).toBe("inside");
    expect(anc("2024-11-01").purchaseInKnownIssueWindow).toBe("outside");
  });
  it("two-sided window", () => {
    const c7 = (d: string) => run(input({ productId: 7, formPurchaseDate: d }), null, card({ productId: 7 }));
    expect(c7("2025-06-01").purchaseInKnownIssueWindow).toBe("inside");
    expect(c7("2026-01-01").purchaseInKnownIssueWindow).toBe("outside");
    expect(c7("2024-12-31").purchaseInKnownIssueWindow).toBe("outside");
  });
  it("excludes verdict without window -> not_applicable", () => {
    const r = run(input({ productId: 5 }), null, card({ productId: 5 }));
    expect(r).toMatchObject({ knownIssueVerdict: "excludes", purchaseInKnownIssueWindow: "not_applicable" });
    expect(r.knownIssueText).toBe("Bateria");
  });
  it("card without listed issue -> none", () => {
    const r = run(input(), order(), card({ knownIssueListed: false, knownIssuesText: "Brak znanych wad seryjnych." }));
    expect(r).toMatchObject({
      knownIssueListed: false,
      knownIssueVerdict: "none",
      purchaseInKnownIssueWindow: "not_applicable",
    });
  });
  it("listed issue without metadata entry -> none", () => {
    const r = run(input({ productId: 42 }), null, card({ productId: 42 }));
    expect(r.knownIssueVerdict).toBe("none");
  });
  it("no card -> cardExists false, null text", () => {
    const r = run(input({ productId: null }), null, null);
    expect(r).toMatchObject({ cardExists: false, knownIssueListed: false, knownIssueText: null, knownIssueVerdict: "none" });
  });
  it("listed card with null text", () => {
    expect(run(input(), order(), card({ knownIssuesText: null })).knownIssueText).toBeNull();
  });
});

describe("customer history and helpers", () => {
  it("copies history fields", () => {
    expect(run(input(), order(), card()).customerHistory).toEqual({
      priorComplaints: 2,
      priorReturns: 1,
      reasonCategories: ["battery issue"],
    });
  });
  it("HARD_RULE_POLICY covers every rule", () => {
    expect(HARD_RULE_POLICY.HR_RETURN_WINDOW).toEqual(["ZW-1", "ZW-5"]);
    expect(HARD_RULE_POLICY.HR_WARRANTY).toEqual(["RK-1"]);
    expect(HARD_RULE_POLICY.HR_ORDER_STATUS).toEqual(["OG-1"]);
    expect(HARD_RULE_POLICY.HR_NO_ORDER).toEqual(["OG-1"]);
    expect(HARD_RULE_POLICY.HR_PRODUCT_NOT_IN_ORDER).toEqual(["OG-2"]);
    expect(HARD_RULE_POLICY.HR_UNCOVERED_REASON).toEqual(["ZW-7", "RK-8"]);
  });
  it("rejectingHardRule / humanHardRules", () => {
    const none = run(input(), order(), card());
    expect(rejectingHardRule(none)).toBeNull();
    expect(humanHardRules(none)).toEqual([]);
    const cancelled = run(input(), order({ status: "cancelled" }), card());
    expect(rejectingHardRule(cancelled)?.id).toBe("HR_ORDER_STATUS");
    expect(humanHardRules(cancelled).map((h) => h.id)).toEqual(["HR_ORDER_STATUS"]);
    const noOrder = run(input({ orderGiven: false }), null, card());
    expect(rejectingHardRule(noOrder)).toBeNull();
    expect(humanHardRules(noOrder).map((h) => h.id)).toEqual(["HR_NO_ORDER"]);
  });
});
