import type { Variant } from '@offhour/shared';

export function formatMoney(amountMinor: number, currency = 'INR'): string {
  const major = amountMinor / 100;
  try {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(major);
  } catch {
    return `${currency} ${major.toFixed(2)}`;
  }
}

export function computeDiscountPercent(
  sellingPricePaise: number,
  mrpPricePaise?: number | null
): number | null {
  if (!mrpPricePaise || mrpPricePaise <= sellingPricePaise || mrpPricePaise <= 0) {
    return null;
  }
  const pct = Math.round(((mrpPricePaise - sellingPricePaise) / mrpPricePaise) * 100);
  return pct > 0 ? pct : null;
}

export function getTotalStock(variants: Variant[]): number {
  return variants.reduce((sum, v) => sum + v.stock, 0);
}

export type StockStatus = 'in' | 'low' | 'out';

export function getStockStatus(stock: number): { status: StockStatus; label: string } {
  if (stock <= 0) {
    return { status: 'out', label: 'Out of stock' };
  }
  if (stock <= 6) {
    return { status: 'low', label: `Low stock · ${stock} left` };
  }
  return { status: 'in', label: `In stock · ${stock} available` };
}

export function formatEditionIndex(index: number): string {
  return String(index + 1).padStart(2, '0');
}

export function humanizeCategory(slug: string, fallbackName: string): string {
  const labels: Record<string, string> = {
    mens: 'Menswear',
    womens: 'Womenswear',
    shoes: 'Footwear',
    accessories: 'Objects & Silk',
  };
  return labels[slug] ?? fallbackName;
}
