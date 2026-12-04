import {
  MANDATORY_DISCLAIMER,
  decisionLabel,
  routingLabel,
  type FinalizedProposal,
  type ImageAnalysis,
  type RuleResults,
} from "@/shared";

/**
 * First-message composer (ADR-001 §3.5, PRD AC-33..36). Pure and deterministic: the section order,
 * the hard-rule wording and the closing disclaimer are never produced by a model.
 */

export interface PolicyRuleText {
  title: string;
  text?: string;
}
export type PolicyRuleLookup = Map<string, PolicyRuleText> | Record<string, PolicyRuleText>;

export interface ComposeFirstMessageInput {
  finalized: FinalizedProposal;
  ruleResults: RuleResults;
  imageAnalysis: ImageAnalysis | null;
  policyRules: PolicyRuleLookup;
  jevUnavailable: boolean;
}

const JEV_UNAVAILABLE_NOTE = "Model Jev niedostępny";

const KNOWN_ISSUE_WORDING = {
  qualifies: "karta kwalifikuje problem do naprawy lub wymiany w ramach gwarancji",
  excludes: "karta wyłącza ten problem z gwarancji",
  not_applicable: "brak znanego problemu dla tego produktu",
} as const;

const bullets = (items: readonly string[]): string[] => items.map((i) => `- ${i}`);

function ruleTitle(rules: PolicyRuleLookup, id: string): string | undefined {
  const rule = rules instanceof Map ? rules.get(id) : Object.hasOwn(rules, id) ? rules[id] : undefined;
  return rule?.title;
}

export function composeFirstMessage(input: ComposeFirstMessageInput): string {
  const { finalized: f, ruleResults, imageAnalysis, policyRules, jevUnavailable } = input;
  const out: string[] = [];

  // 1. Greeting
  out.push("Dzień dobry, przeanalizowałem zgłoszenie. Poniżej propozycja decyzji wraz z uzasadnieniem.");

  // 2. Decision and routing
  const decision = [`**Decyzja:** ${decisionLabel(f.decision)} — ${routingLabel(f.routing)}`];
  const reasons = f.routing === "auto" ? [] : f.routingReasons.map((r) => r.messagePl);
  if (jevUnavailable && !reasons.includes(JEV_UNAVAILABLE_NOTE)) reasons.push(JEV_UNAVAILABLE_NOTE);
  if (reasons.length > 0) decision.push("", "Powody skierowania sprawy do pracownika:", ...bullets(reasons));
  out.push(decision.join("\n"));

  // 3. Justification
  const just = ["### Uzasadnienie", "", f.justificationPl];
  if (f.citedRuleIds.length > 0) {
    just.push("", "Przywołane reguły:");
    just.push(
      ...bullets(
        f.citedRuleIds.map((id) => {
          const title = ruleTitle(policyRules, id);
          return title ? `${id} — ${title}` : id;
        }),
      ),
    );
  }
  const ki = f.knownIssue;
  const issueParts: string[] = [];
  if (ki.cited && (ki.productName || ki.text)) {
    issueParts.push([ki.productName, ki.text].filter(Boolean).join(": "));
  }
  issueParts.push(KNOWN_ISSUE_WORDING[ki.cardVerdict]);
  just.push("", `**Znany problem:** ${issueParts.join(" — ")}`);
  out.push(just.join("\n"));

  // 4. Image
  const findings = f.imageFindingsPl.trim();
  const image = ["### Co widać na zdjęciu", ""];
  if (imageAnalysis === null) image.push("Analiza zdjęcia była niedostępna.");
  else image.push(findings !== "" ? findings : imageAnalysis.summaryPl);
  out.push(image.join("\n"));

  // 5. Conflict (AC-33)
  if (f.conflict) {
    const c = ["### Konflikt ocen", "", "Oceny źródeł nie są zgodne:", ...bullets(f.conflicts.map((x) => x.messagePl))];
    if (f.conflictNotePl && f.conflictNotePl.trim() !== "") c.push("", f.conflictNotePl);
    out.push(c.join("\n"));
  }

  // 6. Deciding hard rule (AC-34)
  if (f.hardRuleOverride !== null) {
    const hits = ruleResults.hardRules.filter((h) => h.id === f.hardRuleOverride);
    const o = ["### Reguła rozstrzygająca", ""];
    for (const h of hits) o.push(`- ${h.messagePl} (reguły: ${h.policyIds.join(", ")})`);
    o.push("", `Propozycja agenta: ${decisionLabel(f.agentDecision)}. Decyzję zmieniono na: ${decisionLabel(f.decision)}.`);
    out.push(o.join("\n"));
  }

  // 7. Next steps
  const next = ["### Następne kroki", "", "**Dla pracownika:**", ...bullets(f.nextStepsAgent.length > 0 ? f.nextStepsAgent : ["Brak dodatkowych kroków."])];
  next.push("", "**Dla klienta:**", ...bullets(f.nextStepsCustomer.length > 0 ? f.nextStepsCustomer : ["Brak dodatkowych kroków."]));
  if (f.routing === "ask_info") {
    next.push("", "Zapytaj klienta o:", ...bullets(f.customerQuestions));
  }
  out.push(next.join("\n"));

  // 8. Mandatory disclaimer: always the last line
  out.push(MANDATORY_DISCLAIMER);

  return out.join("\n\n");
}

/**
 * Splits text into chunks of `wordsPerChunk` words for `text-delta` streaming.
 * Whitespace stays attached to the preceding word, so `chunks.join("") === text`.
 */
export function chunkText(text: string, wordsPerChunk = 4): string[] {
  const size = Math.max(1, Math.floor(wordsPerChunk));
  const tokens = text.split(/(?<=\s)(?=\S)/).filter((t) => t !== "");
  const chunks: string[] = [];
  for (let i = 0; i < tokens.length; i += size) chunks.push(tokens.slice(i, i + size).join(""));
  return chunks;
}
