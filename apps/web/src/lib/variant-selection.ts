import type { Variant } from '@offhour/shared';

export function getUniqueColors(variants: Variant[]): string[] {
  return Array.from(new Set(variants.map((v) => v.color)));
}

export function getVariantsForColor(variants: Variant[], color: string | null): Variant[] {
  if (!color) return variants;
  return variants.filter((v) => v.color === color);
}

/**
 * Picks the best default variant for a color: first in-stock variant, otherwise
 * first variant matching that color.
 */
export function pickDefaultVariantForColor(
  variants: Variant[],
  color: string | null
): Variant | null {
  const matching = getVariantsForColor(variants, color);
  if (matching.length === 0) return null;
  return matching.find((v) => v.stock > 0) ?? matching[0];
}

export function colorHasStock(variants: Variant[], color: string): boolean {
  return variants.some((v) => v.color === color && v.stock > 0);
}
