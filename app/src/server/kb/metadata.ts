import type { KbMetadata, ProductCard } from "@/shared";

export interface MetadataConsistency {
  /** Cards with a listed known issue but no metadata entry (D-002-4). */
  missingMetadata: number[];
  /** Metadata entries for products without a listed known issue (or without a card). */
  extraMetadata: number[];
}

export function checkMetadataConsistency(cards: ProductCard[], kbMeta: KbMetadata): MetadataConsistency {
  const listed = new Set(cards.filter((c) => c.knownIssueListed).map((c) => c.productId));
  const metaIds = Object.keys(kbMeta).map(Number);
  return {
    missingMetadata: [...listed].filter((id) => !(String(id) in kbMeta)).sort((a, b) => a - b),
    extraMetadata: metaIds.filter((id) => !listed.has(id)).sort((a, b) => a - b),
  };
}
