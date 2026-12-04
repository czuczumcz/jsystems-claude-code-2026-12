import { describe, expect, it } from "vitest";
import { chunkText, composeFirstMessage } from "@/server/ai/compose-first-message";
import { applyThresholds, finalize } from "@/server/domain/routing";
import { MANDATORY_DISCLAIMER, type FinalizedProposal, type ImageAnalysis, type RuleResults } from "@/shared";
import { HR, THRESHOLDS, jev, proposal, rules } from "../../domain/routing/fixtures";

const policyRules = new Map([
  ["RK-3", { title: "Wada fabryczna w gwarancji", text: "Naprawa lub wymiana." }],
  ["ZW-1", { title: "Termin zwrotu", text: "Zwrot w ustawowym terminie." }],
  ["ZW-5", { title: "Po terminie", text: "Odrzucenie." }],
  ["RK-1", { title: "Okres gwarancji", text: "Gwarancja trwa określony czas." }],
]);

const image: ImageAnalysis = {
  damageVisible: "no",
  damageType: null,
  damageLocation: null,
  likelyCause: "manufacturing_or_wear",
  signsOfUse: "no",
  appearsComplete: "yes",
  originalPackagingVisible: "cannot_judge",
  resellableAsNew: "yes",
  visibleText: "",
  uncertaintyNote: "",
  summaryPl: "Urządzenie bez widocznych uszkodzeń.",
};

function fin(
  p = proposal(),
  r: RuleResults = rules(),
  j: Parameters<typeof jev>[0] | null = {},
): FinalizedProposal {
  const interpreted = j === null ? null : applyThresholds(jev(j), THRESHOLDS, r);
  return finalize(p, r, interpreted, { imageUnavailable: false, injectionSuspected: false, source: "pipeline", sequence: 1 });
}

const compose = (f: FinalizedProposal, r: RuleResults = rules(), img: ImageAnalysis | null = image, jevUnavailable = false) =>
  composeFirstMessage({ finalized: f, ruleResults: r, imageAnalysis: img, policyRules, jevUnavailable });

const ENGLISH_ENUMS = /\b(accept|reject|partial_refund|auto|human|ask_info)\b/;

describe("composeFirstMessage (ADR-001 §3.5)", () => {
  it("accept + auto: labels, cited rules with titles, no conflict or override sections", () => {
    const f = fin();
    expect(f.routing).toBe("auto");
    const m = compose(f);
    expect(m).toContain("**Decyzja:** Uznany — Gotowe do zatwierdzenia");
    expect(m).toContain("### Uzasadnienie");
    expect(m).toContain("Wada fabryczna w okresie gwarancji.");
    expect(m).toContain("- RK-3 — Wada fabryczna w gwarancji");
    expect(m).toContain("### Co widać na zdjęciu");
    expect(m).toContain("Brak uszkodzeń mechanicznych.");
    expect(m).toContain("### Następne kroki");
    expect(m).toContain("Przyjmij sprzęt do serwisu");
    expect(m).toContain("Dostarcz urządzenie");
    expect(m).not.toContain("### Konflikt ocen");
    expect(m).not.toContain("### Reguła rozstrzygająca");
    expect(m).not.toContain("Zapytaj klienta o:");
    expect(m).not.toMatch(ENGLISH_ENUMS);
  });

  it("unknown cited rule id is shown with the id alone", () => {
    const m = compose(fin(proposal({ citedRuleIds: ["RK-9"] })));
    expect(m).toContain("- RK-9");
  });

  it("accepts a plain record for policy rules", () => {
    const m = composeFirstMessage({
      finalized: fin(),
      ruleResults: rules(),
      imageAnalysis: image,
      policyRules: { "RK-3": { title: "Tytuł z rekordu", text: "t" } },
      jevUnavailable: false,
    });
    expect(m).toContain("- RK-3 — Tytuł z rekordu");
  });

  it("reject with hard-rule override names the rule, policy IDs and the agent's original decision", () => {
    const r = rules({ caseType: "return", returnWindow: "closed", hardRules: [HR.window!] });
    const f = fin(proposal({ decision: "accept", citedRuleIds: ["ZW-1"] }), r);
    expect(f.hardRuleOverride).toBe("HR_RETURN_WINDOW");
    const m = compose(f, r);
    expect(m).toContain("### Reguła rozstrzygająca");
    expect(m).toContain("ZW-1");
    expect(m).toContain("ZW-5");
    expect(m).toContain("Termin zwrotu minął");
    expect(m).toContain("Uznany");
    expect(m).toContain("**Decyzja:** Odrzucony — Wymaga oceny człowieka");
    expect(m).not.toMatch(ENGLISH_ENUMS);
  });

  it("no override section when the agent already agrees with the hard rule", () => {
    const r = rules({ hardRules: [HR.warranty!] });
    const f = fin(proposal({ decision: "reject", citedRuleIds: ["RK-1"] }), r);
    expect(f.hardRuleOverride).toBeNull();
    expect(compose(f, r)).not.toContain("### Reguła rozstrzygająca");
  });

  it("conflict section lists both sides and the agent's note", () => {
    const f = fin(proposal({ decision: "accept", conflictNotePl: "Agent widzi wadę, karta ją wyklucza." }), rules(), { dec: "reject", decP: 0.95 });
    expect(f.conflict).toBe(true);
    const m = compose(f);
    expect(m).toContain("### Konflikt ocen");
    for (const c of f.conflicts) expect(m).toContain(c.messagePl);
    expect(m).toContain("Agent widzi wadę, karta ją wyklucza.");
  });

  it("no conflict section without a conflict", () => {
    expect(compose(fin())).not.toContain("Konflikt ocen");
  });

  it("human routing lists the reasons", () => {
    const f = fin(proposal(), rules({ mismatches: [{ field: "category", formValue: "laptop", orderValue: "tablet" }] }));
    expect(f.routing).toBe("human");
    const m = compose(f);
    for (const reason of f.routingReasons) expect(m).toContain(reason.messagePl);
  });

  it("ask_info adds the customer questions", () => {
    const f = fin(proposal({ customerQuestions: ["Czy urządzenie było zalane?", "Kiedy pojawiła się usterka?"] }), rules(), { next: "ask_customer" });
    expect(f.routing).toBe("ask_info");
    const m = compose(f);
    expect(m).toContain("Zapytaj klienta o:");
    expect(m).toContain("- Czy urządzenie było zalane?");
    expect(m).toContain("- Kiedy pojawiła się usterka?");
    expect(m.indexOf("Zapytaj klienta o:")).toBeGreaterThan(m.indexOf("### Następne kroki"));
    expect(m).not.toMatch(ENGLISH_ENUMS);
  });

  it("Jev unavailable is stated once in the decision section", () => {
    const f = fin(proposal(), rules(), null);
    const m = compose(f, rules(), image, true);
    expect(m.match(/Model Jev niedostępny/g)).toHaveLength(1);
    expect(m.indexOf("Model Jev niedostępny")).toBeLessThan(m.indexOf("### Uzasadnienie"));
    expect(m).not.toMatch(ENGLISH_ENUMS);
  });

  it("Jev unavailable flag adds the note even when reasons lack it", () => {
    const m = compose(fin(), rules(), image, true);
    expect(m).toContain("Model Jev niedostępny");
  });

  it("image unavailable note", () => {
    const m = compose(fin(), rules(), null);
    expect(m).toContain("Analiza zdjęcia była niedostępna");
    expect(m).not.toContain("Brak uszkodzeń mechanicznych.");
  });

  it.each([
    ["qualifies", "karta kwalifikuje problem do naprawy lub wymiany w ramach gwarancji"],
    ["excludes", "karta wyłącza ten problem z gwarancji"],
    ["not_applicable", "brak znanego problemu dla tego produktu"],
  ] as const)("known issue verdict %s (AC-36)", (cardVerdict, wording) => {
    const f = fin(
      proposal({
        knownIssue: { cited: cardVerdict !== "not_applicable", productName: "Nexon X15", text: cardVerdict === "not_applicable" ? null : "Zawias skrzypi", cardVerdict },
      }),
    );
    const m = compose(f);
    expect(m).toContain(wording);
    if (cardVerdict !== "not_applicable") expect(m).toContain("Zawias skrzypi");
  });

  it("sections appear in the AC-35 order and the disclaimer is the last line (TAC-001-03)", () => {
    const r = rules({ caseType: "return", returnWindow: "closed", hardRules: [HR.window!], knownIssueListed: true });
    const f = fin(
      proposal({
        decision: "accept",
        citedRuleIds: ["ZW-1"],
        conflictNotePl: "n",
        customerQuestions: ["Pytanie?"],
        knownIssue: { cited: true, productName: "X", text: "t", cardVerdict: "qualifies" },
      }),
      r,
      { kim: 0.05, next: "ask_customer" },
    );
    expect(f.conflict).toBe(true);
    const m = compose(f, r);
    const order = [
      "**Decyzja:**",
      "### Uzasadnienie",
      "### Co widać na zdjęciu",
      "### Reguła rozstrzygająca",
      "### Następne kroki",
    ].map((s) => m.indexOf(s));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(m.indexOf("### Konflikt ocen")).toBeGreaterThan(order[2]!);
    expect(m.indexOf("### Konflikt ocen")).toBeLessThan(order[3]!);
    expect(m.split("\n").at(-1)).toBe(MANDATORY_DISCLAIMER);
    expect(m.endsWith(MANDATORY_DISCLAIMER)).toBe(true);
    // greeting precedes the decision
    expect(m.indexOf("Dzień dobry")).toBe(0);
  });

  it("disclaimer is last for every scenario", () => {
    for (const f of [fin(), fin(proposal(), rules(), null), fin(proposal({ customerQuestions: ["Q?"] }), rules(), { next: "ask_customer" })]) {
      expect(compose(f).split("\n").at(-1)).toBe(MANDATORY_DISCLAIMER);
    }
  });
});

describe("chunkText", () => {
  it("joins back to the original text exactly", () => {
    const m = compose(fin(proposal({ customerQuestions: ["A?"] }), rules(), { next: "ask_customer" }));
    for (const n of [1, 2, 4, 7]) expect(chunkText(m, n).join("")).toBe(m);
  });

  it("chunks of at most N words", () => {
    const chunks = chunkText("a b c d e f g", 3);
    expect(chunks).toHaveLength(3);
    expect(chunks.join("")).toBe("a b c d e f g");
  });

  it("handles leading whitespace, blank lines and empty text", () => {
    expect(chunkText("  \n\nab  cd\n\n\nef", 2).join("")).toBe("  \n\nab  cd\n\n\nef");
    expect(chunkText("", 4)).toEqual([]);
  });

  it("default is four words per chunk", () => {
    expect(chunkText("1 2 3 4 5").length).toBe(2);
  });
});
