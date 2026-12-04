import path from "node:path";
import { describe, expect, it } from "vitest";
import { ProductCardSchema } from "@/shared";
import {
  checkMetadataConsistency,
  loadKnowledgeBase,
  normalizeName,
  resolveProductByName,
} from "@/server/kb";
import kbMetadata from "../../../config/kb-metadata.json";

const KB_DIR = path.resolve(process.cwd(), "../course-materials/exercise-data/kb");
const kb = loadKnowledgeBase(KB_DIR);

describe("card parser (real cards)", () => {
  it("loads 12 cards with IDs 1-12 that satisfy the shared schema", () => {
    const cards = kb.cards();
    expect(cards).toHaveLength(12);
    expect(cards.map((c) => c.productId).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    for (const c of cards) expect(() => ProductCardSchema.parse(c)).not.toThrow();
  });

  it("flags knownIssueListed for products 1,3,5,8,9,10 only", () => {
    const listed = kb.cards().filter((c) => c.knownIssueListed).map((c) => c.productId).sort((a, b) => a - b);
    expect(listed).toEqual([1, 3, 5, 8, 9, 10]);
  });

  it("keeps the text of Nexon X13 Air but marks it not listed", () => {
    const c = kb.getCard(2)!;
    expect(c.name).toBe("Nexon X13 Air");
    expect(c.category).toBe("laptop");
    expect(c.knownIssueListed).toBe(false);
    expect(c.knownIssuesText).toMatch(/^Brak znanych wad seryjnych\. Zawiasy/);
    expect(c.specText).toContain("Procesor");
    expect(c.warrantyText).toContain("Gwarancja");
    expect(c.fullText).toContain("# Nexon X13 Air");
  });

  it("returns undefined for unknown product", () => {
    expect(kb.getCard(99)).toBeUndefined();
  });
});

describe("name resolution", () => {
  const products = kb.cards().map((c) => ({ productId: c.productId, name: c.name }));
  it("normalizes case, diacritics and whitespace", () => {
    expect(normalizeName("  Żółć   ŁĄKA ")).toBe("zolc laka");
  });
  it.each([
    ["nexon x15", 1],
    ["Nexon  X15 Creator", 12],
    ["Nexon X 15", null],
    ["", null],
  ])("%s -> %s", (name, id) => {
    expect(resolveProductByName(name, products)).toBe(id);
  });
  it("matches diacritics-folded names", () => {
    expect(resolveProductByName("Velar Słim 17", [{ productId: 4, name: "Velar Slim 17" }])).toBe(4);
  });
});

describe("search", () => {
  it("ranks the Nexon X15 known-issue chunk first for a battery query", () => {
    const r = kb.search("bateria szybko sie rozladowuje", 1);
    expect(r.length).toBeGreaterThan(0);
    expect(r.length).toBeLessThanOrEqual(3);
    expect(r[0]!.productId).toBe(1);
    expect(r[0]!.cardName).toBe("Nexon X15");
    expect(r[0]!.sectionTitle).toMatch(/^Znane problemy/);
    expect(r[0]!.score).toBeGreaterThan(0);
  });
  it("folds diacritics in the query", () => {
    const r = kb.search("degradacja ogniwa baterii");
    expect(r[0]!.productId).toBe(1);
  });
  it("returns an empty list when nothing matches", () => {
    expect(kb.search("zzzqqq xyzxyz")).toEqual([]);
    expect(kb.search("a b")).toEqual([]);
  });
});

describe("metadata consistency", () => {
  it("has no missing entries for the committed kb-metadata.json", () => {
    const res = checkMetadataConsistency(kb.cards(), kbMetadata as never);
    expect(res.missingMetadata).toEqual([]);
    expect(res.extraMetadata).toEqual([]);
  });
  it("flags a removed entry", () => {
    const { "9": _removed, ...rest } = kbMetadata as Record<string, unknown>;
    void _removed;
    const res = checkMetadataConsistency(kb.cards(), rest as never);
    expect(res.missingMetadata).toEqual([9]);
  });
  it("flags an entry for a card without a listed issue", () => {
    const res = checkMetadataConsistency(kb.cards(), { ...(kbMetadata as object), "2": { verdict: "excludes" } } as never);
    expect(res.extraMetadata).toEqual([2]);
  });
});
