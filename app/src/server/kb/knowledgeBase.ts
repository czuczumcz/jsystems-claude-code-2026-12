import fs from "node:fs";
import path from "node:path";
import type { ProductCard } from "@/shared";
import { getConfig } from "@/server/config";
import { normalizeName } from "./normalize";
import { parseCard, splitSections } from "./parseCard";

export interface SearchHit {
  productId: number;
  cardName: string;
  sectionTitle: string;
  text: string;
  score: number;
}

export interface KnowledgeBase {
  getCard(productId: number): ProductCard | undefined;
  cards(): ProductCard[];
  search(query: string, productId?: number): SearchHit[];
}

interface Chunk {
  card: ProductCard;
  sectionTitle: string;
  text: string;
  tokens: string[];
}

const TOP_N = 3;
const PRODUCT_BONUS = 0.5;
const KNOWN_ISSUES_BONUS = 0.25;

const tokenize = (s: string) => normalizeName(s).split(/[^a-z0-9]+/).filter(Boolean);
/** Crude Polish stemming: long terms lose their last 2 chars so "baterii" matches "bateria". */
const stem = (t: string) => (t.length > 5 ? t.slice(0, -2) : t);

export function loadKnowledgeBase(kbDir: string): KnowledgeBase {
  const files = fs.readdirSync(kbDir).filter((f) => f.endsWith(".md")).sort();
  const cards = files.map((f) => parseCard(fs.readFileSync(path.join(kbDir, f), "utf8"), f));
  const byId = new Map<number, ProductCard>();
  for (const c of cards) {
    if (byId.has(c.productId)) throw new Error(`Duplicate product ID ${c.productId} (${c.fileName})`);
    byId.set(c.productId, c);
  }
  const chunks: Chunk[] = cards.flatMap((card) =>
    splitSections(card.fullText).map((s) => ({
      card,
      sectionTitle: s.title,
      text: s.text,
      tokens: tokenize(`${card.name} ${s.text}`),
    })),
  );

  return {
    getCard: (id) => byId.get(id),
    cards: () => [...cards],
    search(query, productId) {
      const terms = [...new Set(tokenize(query).filter((t) => t.length >= 3).map(stem))];
      if (terms.length === 0) return [];
      const hits: SearchHit[] = [];
      for (const ch of chunks) {
        let matched = 0;
        let extra = 0;
        for (const term of terms) {
          const n = ch.tokens.filter((tok) => tok.startsWith(term)).length;
          if (n > 0) {
            matched += 1;
            extra += Math.min(n - 1, 3) * 0.1;
          }
        }
        if (matched === 0) continue;
        let score = matched + extra;
        if (productId !== undefined && ch.card.productId === productId) score += PRODUCT_BONUS;
        if (ch.sectionTitle.startsWith("Znane problemy")) score += KNOWN_ISSUES_BONUS;
        hits.push({
          productId: ch.card.productId,
          cardName: ch.card.name,
          sectionTitle: ch.sectionTitle,
          text: ch.text,
          score: Math.round(score * 100) / 100,
        });
      }
      return hits.sort((a, b) => b.score - a.score || a.productId - b.productId).slice(0, TOP_N);
    },
  };
}

let cached: KnowledgeBase | undefined;
export function getKnowledgeBase(): KnowledgeBase {
  cached ??= loadKnowledgeBase(getConfig().kbDir);
  return cached;
}
export function resetKnowledgeBaseCache(): void {
  cached = undefined;
}
