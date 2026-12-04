import type { ProductCard } from "@/shared";

const NO_ISSUES_PREFIX = "Brak znanych wad seryjnych";
// Nexon X15 Creator's section only states that it is NOT affected by the X15 battery issue
// (ADR-002 §3.5 literal prefix rule would list it; see T05 report).
const NOT_AFFECTED = /NIE jest obj[eę]ty/;

/** Splits markdown into `## Title` sections (title -> trimmed body). */
export function splitSections(markdown: string): { title: string; text: string }[] {
  const sections: { title: string; text: string }[] = [];
  let current: { title: string; lines: string[] } | null = null;
  for (const line of markdown.split(/\r?\n/)) {
    const h = /^##\s+(.+?)\s*$/.exec(line);
    if (h) {
      if (current) sections.push({ title: current.title, text: current.lines.join("\n").trim() });
      current = { title: h[1]!, lines: [] };
    } else if (current) {
      current.lines.push(line);
    }
  }
  if (current) sections.push({ title: current.title, text: current.lines.join("\n").trim() });
  return sections;
}

function bullet(markdown: string, label: string): string | undefined {
  const m = new RegExp(`^-\\s+\\*\\*${label}:\\*\\*\\s*(.+?)\\s*$`, "m").exec(markdown);
  return m?.[1];
}

export function parseCard(markdown: string, fileName: string): ProductCard {
  const title = /^#\s+(.+?)\s+-\s+karta produktu\s*$/m.exec(markdown);
  if (!title) throw new Error(`${fileName}: missing title line "# <Name> - karta produktu"`);
  const idText = bullet(markdown, "ID w bazie");
  const productId = idText !== undefined && /^\d+$/.test(idText) ? Number(idText) : NaN;
  if (!Number.isInteger(productId)) throw new Error(`${fileName}: missing or invalid "ID w bazie"`);
  const category = bullet(markdown, "Kategoria");
  if (!category) throw new Error(`${fileName}: missing "Kategoria"`);

  const sections = splitSections(markdown);
  const find = (prefix: string) => sections.find((s) => s.title.startsWith(prefix))?.text;
  const knownIssuesText = find("Znane problemy") ?? null;
  return {
    productId,
    name: title[1]!,
    category,
    fileName,
    specText: find("Specyfikacja") ?? "",
    warrantyText: find("Gwarancja i zwroty") ?? "",
    knownIssuesText,
    knownIssueListed: knownIssuesText !== null && !knownIssuesText.startsWith(NO_ISSUES_PREFIX) && !NOT_AFFECTED.test(knownIssuesText),
    fullText: markdown.trim(),
  };
}
