import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const webRoot = path.resolve(import.meta.dirname, '../..');

describe('Frontend security headers & authorization checks', () => {
  it('configures hardened security headers in next.config.js without breaking Razorpay or OAuth', async () => {
    const mod = (await import(pathToFileURL(path.join(webRoot, 'next.config.js')).href)) as {
      default?: {
        headers: () => Promise<Array<{ source: string; headers: Array<{ key: string; value: string }> }>>;
      };
      headers?: () => Promise<Array<{ source: string; headers: Array<{ key: string; value: string }> }>>;
    };
    const nextConfig = mod.default ?? mod;
    assert.equal(typeof nextConfig.headers, 'function');
    const entries = await nextConfig.headers!();
    assert.ok(entries.length >= 1);
    const rootRule = entries.find((e) => e.source === '/(.*)');
    assert.ok(rootRule);

    const headerMap = new Map(rootRule.headers.map((h) => [h.key.toLowerCase(), h.value]));
    assert.equal(headerMap.get('x-content-type-options'), 'nosniff');
    assert.equal(headerMap.get('x-frame-options'), 'DENY');
    assert.equal(headerMap.get('referrer-policy'), 'strict-origin-when-cross-origin');
    assert.ok(headerMap.get('strict-transport-security')?.includes('max-age=31536000'));
    assert.ok(headerMap.get('permissions-policy')?.includes('camera=()'));

    const csp = headerMap.get('content-security-policy') ?? '';
    assert.ok(csp.includes("default-src 'self'"));
    assert.ok(csp.includes("object-src 'none'"));
    assert.ok(csp.includes("frame-ancestors 'none'"));
    assert.ok(csp.includes('https://checkout.razorpay.com'));
    assert.ok(csp.includes('https://api.razorpay.com'));
    assert.ok(csp.includes('https://accounts.google.com'));
    assert.equal(csp.includes('upgrade-insecure-requests'), false);
  });

  it('uses server-computed isAdminAuthorized for review delete button in UI', () => {
    const src = fs.readFileSync(
      path.join(webRoot, 'src/components/ProductDetailView/ProductReviewsSection.tsx'),
      'utf8'
    );
    assert.ok(src.includes('user.isAdminAuthorized === true'));
    assert.equal(src.includes("user.role === 'ADMIN'"), false);
  });

  it('skips Razorpay checkout for zero-total orders already marked PAYMENT_CONFIRMED', () => {
    const src = fs.readFileSync(
      path.join(webRoot, 'src/components/CheckoutView/CheckoutView.tsx'),
      'utf8'
    );
    assert.ok(src.includes("created.order.status === 'PAYMENT_CONFIRMED'"));
    assert.ok(src.includes('Complete Order with Voucher'));
  });
});
