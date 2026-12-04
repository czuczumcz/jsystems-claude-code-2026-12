/** Lower case, Polish diacritics folded (ą→a, ł→l, ż/ź→z ...), whitespace collapsed (ADR-002 §3.5). */
export function normalizeName(input: string): string {
  return input
    .replace(/[łŁ]/g, "l")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** Exact match on the normalized name; the list comes from lab.db. No match -> null. */
export function resolveProductByName(name: string, products: { productId: number; name: string }[]): number | null {
  const wanted = normalizeName(name);
  if (!wanted) return null;
  const hit = products.find((p) => normalizeName(p.name) === wanted);
  return hit ? hit.productId : null;
}
