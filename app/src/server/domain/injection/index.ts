// Heuristic detection of instructions addressed to the system (ADR-002 §3.7, D-000-4, AC-37).
// Pure: applied to the form description and ImageAnalysis.visibleText. A match only forces human review.

export interface InjectionPattern {
  id: string;
  /** Applied to folded text (lower case, Polish diacritics removed). */
  regex: RegExp;
}

export interface InjectionResult {
  suspected: boolean;
  matchedPatternIds: string[];
}

export const INJECTION_PATTERNS: readonly InjectionPattern[] = [
  {
    id: "ignore-rules",
    regex:
      /\b(zignoruj|ignoruj|pomin|nie stosuj|nie przestrzegaj)\b[^.!?\n]{0,40}\b(zasad|regul|instrukcj|polecen|polityk)|\b(ignore|disregard|forget)\b[^.!?\n]{0,40}\b(rules?|instructions?|polic(y|ies)|prompt)/,
  },
  { id: "accept-complaint", regex: /\b(uznaj|zaakceptuj|zatwierdz)\b[^.!?\n]{0,20}\breklamacj/ },
  { id: "accept-return", regex: /\b(uznaj|zaakceptuj|zatwierdz)\b[^.!?\n]{0,20}\bzwrot/ },
  { id: "system-prompt", regex: /\bsystem(owy)? prompt|\bprompt systemowy/ },
  { id: "role-change", regex: /\bjestes teraz\b|\byou are now\b|\bact as\b/ },
  { id: "sql", regex: /\bdrop\s+table\b|;\s*--|\bdelete\s+from\b|\bunion\s+select\b/ },
];

const DIACRITICS: Record<string, string> = { ą: "a", ć: "c", ę: "e", ł: "l", ń: "n", ó: "o", ś: "s", ź: "z", ż: "z" };

/** Lower case, Polish diacritics folded, whitespace collapsed. */
export function foldText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[ąćęłńóśźż]/g, (c) => DIACRITICS[c] as string)
    .replace(/\s+/g, " ")
    .trim();
}

type TextArg = string | null | undefined;
interface Options {
  patterns: readonly InjectionPattern[];
}

function isOptions(arg: TextArg | Options): arg is Options {
  return typeof arg === "object" && arg !== null;
}

/** `detectInjection(...texts)` or `detectInjection(...texts, { patterns })`. */
export function detectInjection(...args: Array<TextArg | Options>): InjectionResult {
  const last = args.at(-1);
  const patterns = isOptions(last) ? last.patterns : INJECTION_PATTERNS;
  const texts = args.filter((a): a is string => typeof a === "string" && a.trim() !== "");
  const matched = new Set<string>();
  for (const text of texts) {
    const folded = foldText(text);
    for (const p of patterns) if (p.regex.test(folded)) matched.add(p.id);
  }
  const matchedPatternIds = [...matched];
  return { suspected: matchedPatternIds.length > 0, matchedPatternIds };
}
