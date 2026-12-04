import { describe, expect, it } from "vitest";
import { applyThresholds, finalize, validateRevision, type FinalizeFlags } from "@/server/domain/routing";
import { FinalizedProposalSchema, InterpretedJevSchema, type RuleResults } from "@/shared";
import { HR, THRESHOLDS, jev, proposal, rules } from "./fixtures";

const flags = (over: Partial<FinalizeFlags> = {}): FinalizeFlags => ({
  imageUnavailable: false,
  injectionSuspected: false,
  source: "pipeline",
  sequence: 1,
  ...over,
});

const codes = (p: { routingReasons: { code: string }[] }) => p.routingReasons.map((r) => r.code);

describe("applyThresholds (ADR-002 §3.4, §8 Thresholds)", () => {
  it.each([
    [0.7, "yes", true],
    [0.69, "uncertain", false],
    [0.3, "no", true],
    [0.31, "uncertain", false],
  ])("noul %s → %s (met=%s)", (p, value, met) => {
    const r = applyThresholds(jev({ ucd: p }), THRESHOLDS, rules());
    const j = r.judgments.find((x) => x.question === "user_caused_damage")!;
    expect(j).toMatchObject({ value, meetsThreshold: met, probability: p, usedForRouting: true });
    expect(j.threshold).toBe(value === "no" ? 0.3 : 0.7);
    expect(r.lowConfidenceReasons.some((x) => x.code === "LOW_CONFIDENCE:user_caused_damage")).toBe(!met);
  });

  it("known_issue_match is ignored for routing when no issue is listed", () => {
    const r = applyThresholds(jev({ kim: 0.5 }), THRESHOLDS, rules({ knownIssueListed: false }));
    expect(r.judgments.find((x) => x.question === "known_issue_match")).toMatchObject({ usedForRouting: false, meetsThreshold: false });
    expect(r.lowConfidenceReasons).toEqual([]);
  });

  it("known_issue_match counts when an issue is listed", () => {
    const r = applyThresholds(jev({ kim: 0.5 }), THRESHOLDS, rules({ knownIssueListed: true }));
    expect(r.lowConfidenceReasons.map((x) => x.code)).toEqual(["LOW_CONFIDENCE:known_issue_match"]);
  });

  it("choice uses the top-option probability; exactly at threshold is met", () => {
    const r = applyThresholds(jev({ decP: 0.6, nextP: 0.59 }), THRESHOLDS, rules());
    expect(r.judgments.find((x) => x.question === "recommended_decision")).toMatchObject({ value: "accept", probability: 0.6, threshold: 0.6, meetsThreshold: true });
    expect(r.judgments.find((x) => x.question === "next_step")).toMatchObject({ meetsThreshold: false });
  });

  it("a refusal counts as a failed threshold", () => {
    const r = applyThresholds(jev({ ucd: "refusal" }), THRESHOLDS, rules());
    expect(r.judgments.find((x) => x.question === "user_caused_damage")).toMatchObject({ value: "refusal", probability: null, meetsThreshold: false });
    expect(r.lowConfidenceReasons).toHaveLength(1);
  });

  it("refusals on choice questions also fail", () => {
    const answers = { ...jev(), recommended_decision: { type: "refusal" as const }, next_step: { type: "refusal" as const } };
    const r = applyThresholds(answers, THRESHOLDS, rules());
    expect(r.lowConfidenceReasons.map((x) => x.code)).toEqual([
      "LOW_CONFIDENCE:recommended_decision",
      "LOW_CONFIDENCE:next_step",
    ]);
  });

  it("returns a schema-valid InterpretedJev with the snapshot", () => {
    const r = applyThresholds(jev(), THRESHOLDS, rules(), "typesafe/jev-1.13-20260917");
    expect(InterpretedJevSchema.parse(r).modelSnapshot).toBe("typesafe/jev-1.13-20260917");
    expect(applyThresholds(jev(), THRESHOLDS, rules()).modelSnapshot).toBeNull();
  });
});

describe("finalize (ADR-002 §3.4 matrix)", () => {
  const interp = (o: Parameters<typeof jev>[0] = {}, r: RuleResults = rules()) => applyThresholds(jev(o), THRESHOLDS, r);

  it("all AC-28 conditions hold → auto", () => {
    const f = finalize(proposal(), rules(), interp(), flags());
    expect(f).toMatchObject({ routing: "auto", decision: "accept", agentDecision: "accept", hardRuleOverride: null, conflict: false });
    expect(f.routingReasons).toEqual([]);
    expect(FinalizedProposalSchema.parse(f)).toBeTruthy();
  });

  it("hard rule beats Jev and agent: day-15 return, everyone says accept", () => {
    const r = rules({ caseType: "return", reasonCategory: "changed mind", returnWindow: "closed", hardRules: [HR.window!] });
    const f = finalize(proposal({ citedRuleIds: ["ZW-1"] }), r, interp({}, r), flags());
    expect(f.decision).toBe("reject");
    expect(f.agentDecision).toBe("accept");
    expect(f.hardRuleOverride).toBe("HR_RETURN_WINDOW");
    // decision conflict with Jev is not counted when a hard rule decided; the override itself prevents auto.
    expect(codes(f)).not.toContain("CONFLICT");
    expect(f.routing).toBe("human");
    expect(codes(f)).toContain("NOT_AUTO");
  });

  it("hard-rule reject agreed by agent and Jev can be auto", () => {
    const r = rules({ warranty: "expired", hardRules: [HR.warranty!] });
    const f = finalize(proposal({ decision: "reject", citedRuleIds: ["RK-1"] }), r, interp({ dec: "reject" }, r), flags());
    expect(f).toMatchObject({ decision: "reject", hardRuleOverride: null, routing: "auto" });
  });

  it("hard rule decided: Jev ask_customer does not produce ask_info", () => {
    const r = rules({ warranty: "expired", hardRules: [HR.warranty!] });
    const f = finalize(proposal({ decision: "reject" }), r, interp({ dec: "reject", next: "ask_customer" }, r), flags());
    expect(f.routing).toBe("human");
  });

  it.each([
    ["status", "HR_ORDER_STATUS", "reject"],
    ["noOrder", "HR_NO_ORDER", "accept"],
    ["uncovered", "HR_UNCOVERED_REASON", "accept"],
    ["notInOrder", "HR_PRODUCT_NOT_IN_ORDER", "accept"],
  ] as const)("hard rule %s forces human (%s)", (key, code, decision) => {
    const r = rules({ hardRules: [HR[key]!] });
    const f = finalize(proposal(), r, interp({}, r), flags());
    expect(f.routing).toBe("human");
    expect(f.decision).toBe(decision);
    expect(codes(f)).toContain(code);
    expect(f.routingReasons.find((x) => x.code === code)?.policyId).toBe(HR[key]!.policyIds[0]);
  });

  it("low confidence → human", () => {
    const f = finalize(proposal(), rules(), interp({ ucd: 0.55 }), flags());
    expect(f.routing).toBe("human");
    expect(codes(f)).toContain("LOW_CONFIDENCE:user_caused_damage");
  });

  it("image or Jev unavailable → human", () => {
    expect(codes(finalize(proposal(), rules(), interp(), flags({ imageUnavailable: true })))).toContain("IMAGE_UNAVAILABLE");
    const f = finalize(proposal(), rules(), null, flags());
    expect(f.routing).toBe("human");
    expect(codes(f)).toEqual(["JEV_UNAVAILABLE"]);
  });

  it("mismatch → human with OG-2", () => {
    const r = rules({ mismatches: [{ field: "purchaseDate", formValue: "2026-05-02", orderValue: "2026-04-28" }] });
    const f = finalize(proposal(), r, interp({}, r), flags());
    expect(f.routingReasons.find((x) => x.code === "MISMATCH")?.policyId).toBe("OG-2");
  });

  it("injection from the heuristic or the agent flag → human with the note (AC-37)", () => {
    const a = finalize(proposal(), rules(), interp(), flags({ injectionSuspected: true }));
    const b = finalize(proposal({ injectionSuspected: true }), rules(), interp(), flags());
    for (const f of [a, b]) {
      expect(f.routing).toBe("human");
      expect(f.routingReasons.find((x) => x.code === "INJECTION")).toMatchObject({ messagePl: "Opis zawiera polecenia dla systemu", policyId: "OG-3" });
    }
  });

  it("partial refund proposed by the agent → human (AC-30)", () => {
    const f = finalize(proposal({ decision: "partial_refund" }), rules(), interp({ dec: "partial_refund" }), flags());
    expect(f.routing).toBe("human");
    expect(codes(f)).toContain("PARTIAL_REFUND");
  });

  it("partial refund recommended by Jev above threshold → human, plus a decision conflict", () => {
    const f = finalize(proposal(), rules(), interp({ dec: "partial_refund" }), flags());
    expect(codes(f)).toEqual(expect.arrayContaining(["PARTIAL_REFUND", "CONFLICT"]));
    expect(f.conflicts.map((c) => c.code)).toContain("CONFLICT_JEV_DECISION");
    expect(f.conflicts[0]?.messagePl).toBe("Agent proponuje „Uznany”, a model Jev rekomenduje „Częściowy zwrot”.");
  });

  it("Jev decision below threshold is not a conflict (but is low confidence)", () => {
    const f = finalize(proposal(), rules(), interp({ dec: "reject", decP: 0.5 }), flags());
    expect(f.conflict).toBe(false);
    expect(codes(f)).toContain("LOW_CONFIDENCE:recommended_decision");
  });

  it("accept on a complaint vs user-caused damage yes → conflict", () => {
    const f = finalize(proposal(), rules(), interp({ ucd: 0.9, dec: "accept" }), flags());
    expect(f.conflicts.map((c) => c.code)).toEqual(["CONFLICT_USER_DAMAGE"]);
    expect(f.routing).toBe("human");
  });

  it("accept on a return vs user-caused damage yes is not that conflict", () => {
    const r = rules({ caseType: "return", reasonCategory: "changed mind", returnWindow: "open" });
    const f = finalize(proposal(), r, interp({ ucd: 0.9 }, r), flags());
    expect(f.conflicts).toEqual([]);
  });

  it("agent says the card qualifies but Jev says no match → conflict", () => {
    const r = rules({ cardExists: true, knownIssueListed: true, knownIssueText: "Degradacja baterii", knownIssueVerdict: "qualifies" });
    const p = proposal({ knownIssue: { cited: true, productName: "Nexon X15", text: "Degradacja baterii", cardVerdict: "qualifies" } });
    const f = finalize(p, r, interp({ kim: 0.1 }, r), flags());
    expect(f.conflicts.map((c) => c.code)).toEqual(["CONFLICT_KNOWN_ISSUE"]);
  });

  it("accept although the card excludes the matched issue → conflict", () => {
    const r = rules({ cardExists: true, knownIssueListed: true, knownIssueText: "Pęknięcie szkła", knownIssueVerdict: "excludes" });
    const viaJev = finalize(proposal(), r, interp({ kim: 0.9 }, r), flags());
    expect(viaJev.conflicts.map((c) => c.code)).toEqual(["CONFLICT_CARD_EXCLUDES"]);
    const viaCitation = finalize(
      proposal({ knownIssue: { cited: true, productName: "Pixelon P9 Pro", text: "x", cardVerdict: "excludes" } }),
      r,
      interp({ kim: 0.1 }, r),
      flags(),
    );
    expect(viaCitation.conflicts.map((c) => c.code)).toEqual(["CONFLICT_CARD_EXCLUDES"]);
    const reject = finalize(proposal({ decision: "reject" }), r, interp({ kim: 0.9, dec: "reject" }, r), flags());
    expect(reject.conflicts).toEqual([]);
  });

  it("batch-limited known issue matched → BATCH_UNVERIFIED (RK-6)", () => {
    const r = rules({ cardExists: true, knownIssueListed: true, knownIssueText: "x", knownIssueVerdict: "qualifies", purchaseInKnownIssueWindow: "inside" });
    const f = finalize(proposal(), r, interp({ kim: 0.9 }, r), flags());
    expect(f.routingReasons.find((x) => x.code === "BATCH_UNVERIFIED")?.policyId).toBe("RK-6");
    const outside = rules({ ...r, purchaseInKnownIssueWindow: "outside" });
    expect(codes(finalize(proposal(), outside, interp({ kim: 0.9 }, outside), flags()))).toContain("BATCH_UNVERIFIED");
    const noMatch = finalize(proposal(), r, interp({ kim: 0.1 }, r), flags());
    expect(codes(noMatch)).not.toContain("BATCH_UNVERIFIED");
  });

  it("Jev ask_customer above threshold → ask_info", () => {
    const f = finalize(proposal({ customerQuestions: ["Kiedy pojawił się objaw?"] }), rules(), interp({ next: "ask_customer" }), flags());
    expect(f.routing).toBe("ask_info");
    expect(f.routingReasons).toEqual([]);
  });

  it.each([
    ["next_step send_to_human", { next: "send_to_human" as const }, proposal()],
    ["agent differs from Jev below-threshold decision", { dec: "reject" as const, decP: 0.6 }, proposal()],
  ])("not auto when %s", (_n, o, p) => {
    const f = finalize(p, rules(), interp(o), flags());
    expect(f.routing).toBe("human");
  });

  it("carries source and sequence", () => {
    const f = finalize(proposal(), rules(), interp(), flags({ source: "chat", sequence: 3 }));
    expect(f).toMatchObject({ source: "chat", sequence: 3 });
  });
});

describe("validateRevision (chat proposeRevision, AC-42)", () => {
  const interp = applyThresholds(jev(), THRESHOLDS, rules());
  it("rejects a revision that a hard rule would override (day-20 return accept)", () => {
    const r = rules({ caseType: "return", reasonCategory: "changed mind", returnWindow: "closed", daysSincePurchase: 20, hardRules: [HR.window!] });
    const v = validateRevision(proposal({ citedRuleIds: ["ZW-1"] }), r, interp, flags({ source: "chat", sequence: 2 }));
    expect(v).toEqual({ accepted: false, hardRuleId: "HR_RETURN_WINDOW", policyIds: ["ZW-1", "ZW-5"], reasonPl: expect.stringContaining("ZW-1") });
  });
  it("accepts a compatible revision and returns the finalized proposal", () => {
    const v = validateRevision(proposal(), rules(), interp, flags({ source: "chat", sequence: 2 }));
    expect(v.accepted).toBe(true);
    if (v.accepted) expect(v.finalized).toMatchObject({ source: "chat", sequence: 2, routing: "auto" });
  });
});

describe("property: hard rules always win (TAC-002-04)", () => {
  // Deterministic PRNG so failures reproduce.
  let seed = 20260704;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
  const decisions = ["accept", "reject", "partial_refund"] as const;
  const nexts = ["send_to_human", "ask_customer", "decide_automatically"] as const;

  it("random Jev/agent inputs never break a hard rule (2000 runs)", () => {
    for (let i = 0; i < 2000; i++) {
      const hits = [HR.window!, HR.warranty!, HR.status!, HR.noOrder!, HR.uncovered!, HR.notInOrder!].filter(() => rnd() < 0.3);
      const r = rules({ hardRules: hits, knownIssueListed: rnd() < 0.5 });
      const answers = jev({
        kim: rnd() < 0.1 ? "refusal" : rnd(),
        ucd: rnd() < 0.1 ? "refusal" : rnd(),
        dec: pick(decisions),
        decP: rnd(),
        next: pick(nexts),
        nextP: rnd(),
      });
      const interp = rnd() < 0.15 ? null : applyThresholds(answers, THRESHOLDS, r);
      const p = proposal({ decision: pick(decisions), injectionSuspected: rnd() < 0.1 });
      const f = finalize(p, r, interp, flags({ imageUnavailable: rnd() < 0.1 }));
      if (hits.some((h) => h.effect === "reject")) expect(f.decision).toBe("reject");
      if (hits.some((h) => h.forcesHuman || h.effect === "human")) expect(f.routing).toBe("human");
      if (f.decision === "partial_refund") expect(f.routing).toBe("human");
      if (f.routing === "auto") expect(f.routingReasons).toEqual([]);
    }
  });
});
