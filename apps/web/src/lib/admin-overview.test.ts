import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { AdminOverviewResponse } from '@offhour/shared';
import {
  classifyAdminAccess,
  computeSharePercent,
  formatSnapshotTimestamp,
  isCatalogEmpty,
} from './admin-overview';

const SAMPLE_OVERVIEW: AdminOverviewResponse = {
  users: { total: 4, customers: 3, admins: 1 },
  catalog: {
    categories: 4,
    productsTotal: 5,
    productsActive: 4,
    productsInactive: 1,
    variantsTotal: 20,
    outOfStockVariants: 2,
  },
  generatedAt: '2026-12-25T12:00:00.000Z',
};

describe('admin overview helpers & guards', () => {
  it('classifies admin access states accurately', () => {
    assert.equal(
      classifyAdminAccess({ isLoading: true, isAuthenticated: false, user: null }),
      'loading'
    );
    assert.equal(
      classifyAdminAccess({ isLoading: false, isAuthenticated: false, user: null }),
      'unauthenticated'
    );
    assert.equal(
      classifyAdminAccess({
        isLoading: false,
        isAuthenticated: true,
        user: { role: 'CUSTOMER', emailVerified: true, isAdminAuthorized: false },
      }),
      'forbidden'
    );
    assert.equal(
      classifyAdminAccess({
        isLoading: false,
        isAuthenticated: true,
        user: { role: 'ADMIN', emailVerified: true, isAdminAuthorized: false },
      }),
      'forbidden'
    );
    assert.equal(
      classifyAdminAccess({
        isLoading: false,
        isAuthenticated: true,
        user: { role: 'ADMIN', emailVerified: true, isAdminAuthorized: true },
      }),
      'authorized'
    );
  });

  it('computes safe percentage shares without division-by-zero', () => {
    assert.equal(computeSharePercent(4, 5), 80);
    assert.equal(computeSharePercent(2, 20), 10);
    assert.equal(computeSharePercent(0, 0), null);
    assert.equal(computeSharePercent(10, 5), 100);
    assert.equal(computeSharePercent(-1, 5), 0);
  });

  it('detects empty catalog accurately', () => {
    assert.equal(isCatalogEmpty(SAMPLE_OVERVIEW), false);
    assert.equal(
      isCatalogEmpty({
        ...SAMPLE_OVERVIEW,
        catalog: {
          categories: 0,
          productsTotal: 0,
          productsActive: 0,
          productsInactive: 0,
          variantsTotal: 0,
          outOfStockVariants: 0,
        },
      }),
      true
    );
  });

  it('formats snapshot timestamps safely including invalid input fallback', () => {
    const formatted = formatSnapshotTimestamp(SAMPLE_OVERVIEW.generatedAt);
    assert.ok(formatted.includes('2026'));
    assert.equal(formatSnapshotTimestamp('not-a-date'), 'not-a-date');
  });

  it('enforces server-backed admin requests without token storage or duplicate fetch', () => {
    const viewPath = path.resolve(
      import.meta.dirname,
      '../components/AdminOverviewView/AdminOverviewView.tsx'
    );
    const source = fs.readFileSync(viewPath, 'utf8');

    assert.match(source, /getAdminOverview\(\)/);
    assert.match(source, /inFlightRef\.current/);
    assert.match(source, /status === 403/);
    assert.doesNotMatch(source, /localStorage|sessionStorage/);
  });
});
