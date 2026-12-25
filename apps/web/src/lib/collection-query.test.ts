import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  countActiveCollectionFilters,
  parseCollectionUrlState,
  toApiProductQuery,
  toCollectionSearchParams,
  validatePriceRange,
} from './collection-query';

describe('collection URL query & API conversion helpers', () => {
  it('parses all filter, sort, and pagination parameters from URLSearchParams', () => {
    const state = parseCollectionUrlState(
      new URLSearchParams(
        'category=mens&search=OXF&minPrice=40&maxPrice=90&size=M&color=Navy&inStock=true&sort=price-asc&page=2&pageSize=6'
      )
    );

    assert.equal(state.category, 'mens');
    assert.equal(state.search, 'OXF');
    assert.equal(state.minPrice, '40');
    assert.equal(state.maxPrice, '90');
    assert.equal(state.size, 'M');
    assert.equal(state.color, 'Navy');
    assert.equal(state.availability, 'in');
    assert.equal(state.sort, 'price-asc');
    assert.equal(state.page, 2);
    assert.equal(state.pageSize, 6);
    assert.equal(countActiveCollectionFilters(state), 4);
  });

  it('converts rupee inputs cleanly to paise and maps availability/sort to API query', () => {
    const state = parseCollectionUrlState(
      new URLSearchParams('category=shoes&minPrice=50.5&maxPrice=99.99&inStock=false&sort=name-asc&page=3&pageSize=12')
    );
    const api = toApiProductQuery(state);

    assert.equal(api.categorySlug, 'shoes');
    assert.equal(api.minPrice, 5050);
    assert.equal(api.maxPrice, 9999);
    assert.equal(api.inStock, false);
    assert.equal(api.sort, 'name');
    assert.equal(api.order, 'asc');
    assert.equal(api.page, 3);
    assert.equal(api.pageSize, 12);
  });

  it('round-trips clean URLs omitting defaults', () => {
    const state = parseCollectionUrlState(new URLSearchParams('category=womens&sort=price-desc'));
    const qs = toCollectionSearchParams(state).toString();
    assert.equal(qs, 'category=womens&sort=price-desc');
  });

  it('validates price range accurately', () => {
    assert.equal(validatePriceRange('10', '50'), null);
    assert.equal(validatePriceRange('', ''), null);
    assert.ok(validatePriceRange('100', '50'));
    assert.ok(validatePriceRange('-5', '10'));
  });

  it('never uses localStorage or sessionStorage in Wishlist UI', () => {
    const files = [
      path.join(__dirname, '../components/WishlistProvider/WishlistProvider.tsx'),
      path.join(__dirname, '../components/WishlistView/WishlistView.tsx'),
      path.join(__dirname, '../components/WishlistButton/WishlistButton.tsx'),
    ];
    for (const file of files) {
      const src = fs.readFileSync(file, 'utf8');
      assert.equal(src.includes('localStorage'), false, `${file} must not touch localStorage`);
      assert.equal(src.includes('sessionStorage'), false, `${file} must not touch sessionStorage`);
    }
  });
});
