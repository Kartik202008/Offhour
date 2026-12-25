import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Variant } from '@offhour/shared';
import {
  colorHasStock,
  getUniqueColors,
  getVariantsForColor,
  pickDefaultVariantForColor,
} from './variant-selection';

function makeVariant(overrides: Partial<Variant>): Variant {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    sku: 'SKU-1',
    size: 'S',
    color: 'White',
    stock: 10,
    priceAdj: 0,
    productId: '00000000-0000-4000-8000-000000000099',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('color & size variant selection helpers', () => {
  const variants: Variant[] = [
    makeVariant({ id: 'v1', sku: 'WHT-S', color: 'White', size: 'S', stock: 0 }),
    makeVariant({ id: 'v2', sku: 'WHT-M', color: 'White', size: 'M', stock: 6 }),
    makeVariant({ id: 'v3', sku: 'NVY-L', color: 'Navy', size: 'L', stock: 0 }),
    makeVariant({ id: 'v4', sku: 'NVY-XL', color: 'Navy', size: 'XL', stock: 0 }),
  ];

  it('extracts unique colors in stable order', () => {
    assert.deepEqual(getUniqueColors(variants), ['White', 'Navy']);
  });

  it('filters sizes strictly to selected color', () => {
    assert.deepEqual(
      getVariantsForColor(variants, 'White').map((v) => v.sku),
      ['WHT-S', 'WHT-M']
    );
    assert.deepEqual(
      getVariantsForColor(variants, 'Navy').map((v) => v.sku),
      ['NVY-L', 'NVY-XL']
    );
  });

  it('picks first in-stock variant for a color, or first variant when all sold out', () => {
    assert.equal(pickDefaultVariantForColor(variants, 'White')?.sku, 'WHT-M');
    assert.equal(pickDefaultVariantForColor(variants, 'Navy')?.sku, 'NVY-L');
  });

  it('reports stock availability per color accurately', () => {
    assert.equal(colorHasStock(variants, 'White'), true);
    assert.equal(colorHasStock(variants, 'Navy'), false);
  });
});
