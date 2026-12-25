import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { ApiError, buildProductQueryParams, parseApiErrorPayload } from './api';

describe('apps/web API client helpers', () => {
  it('parses structured backend error envelopes into ApiError', () => {
    const err = parseApiErrorPayload(401, {
      error: {
        code: 'UNAUTHORIZED',
        message: 'Authentication required',
        details: { hint: 'Sign in' },
      },
      requestId: '11111111-1111-4111-8111-111111111111',
    });

    assert.ok(err instanceof ApiError);
    assert.equal(err.status, 401);
    assert.equal(err.code, 'UNAUTHORIZED');
    assert.equal(err.message, 'Authentication required');
    assert.deepEqual(err.details, { hint: 'Sign in' });
    assert.equal(err.requestId, '11111111-1111-4111-8111-111111111111');
  });

  it('handles plain message payloads and non-object errors gracefully', () => {
    const fromMsg = parseApiErrorPayload(403, { message: 'Forbidden resource' });
    assert.equal(fromMsg.status, 403);
    assert.equal(fromMsg.code, 'FORBIDDEN');
    assert.equal(fromMsg.message, 'Forbidden resource');

    const fromNull = parseApiErrorPayload(502, null);
    assert.equal(fromNull.status, 502);
    assert.equal(fromNull.code, 'UNKNOWN_ERROR');
    assert.equal(fromNull.message, 'API request failed (502)');
  });

  it('builds query strings for all Phase 2 product filter parameters including inStock=false', () => {
    const params = buildProductQueryParams({
      categorySlug: 'mens',
      search: 'OXF',
      minPrice: 0,
      maxPrice: 9000,
      size: 'M',
      color: 'Navy',
      inStock: false,
      page: 2,
      pageSize: 12,
      sort: 'price',
      order: 'asc',
    });

    assert.equal(params.get('categorySlug'), 'mens');
    assert.equal(params.get('search'), 'OXF');
    assert.equal(params.get('minPrice'), '0');
    assert.equal(params.get('maxPrice'), '9000');
    assert.equal(params.get('size'), 'M');
    assert.equal(params.get('color'), 'Navy');
    assert.equal(params.get('inStock'), 'false');
    assert.equal(params.get('page'), '2');
    assert.equal(params.get('pageSize'), '12');
    assert.equal(params.get('sort'), 'price');
    assert.equal(params.get('order'), 'asc');
    assert.equal(params.has('categoryId'), false);
  });

  it('never stores authentication tokens in localStorage or sessionStorage', () => {
    const src = fs.readFileSync(path.join(__dirname, 'api.ts'), 'utf8');
    assert.equal(src.includes('localStorage'), false);
    assert.equal(src.includes('sessionStorage'), false);
    assert.equal(src.includes("credentials: init.credentials ?? 'include'"), true);
  });
});
