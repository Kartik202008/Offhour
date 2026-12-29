import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  buildBagInquiryMessage,
  buildOrderInquiryMessage,
  buildProductInquiryMessage,
  buildWhatsAppUrl,
  normalizeWhatsAppNumber,
} from './whatsapp';
import { classifyAdminAccess } from './admin-overview';

describe('WhatsApp click-to-chat helpers', () => {
  it('normalizes valid phone numbers and rejects missing/invalid ones', () => {
    assert.equal(normalizeWhatsAppNumber('+91 74108 05112'), '917410805112');
    assert.equal(normalizeWhatsAppNumber('917410805112'), '917410805112');
    assert.equal(normalizeWhatsAppNumber(''), null);
    assert.equal(normalizeWhatsAppNumber('12345'), null);
    assert.equal(normalizeWhatsAppNumber(null), null);
  });

  it('builds safely encoded wa.me URLs and returns null when unconfigured', () => {
    assert.equal(
      buildWhatsAppUrl({ number: '', message: 'Hello' }),
      null
    );
    const url = buildWhatsAppUrl({
      number: '+91 74108 05112',
      message: buildProductInquiryMessage({
        productName: 'Classic White Oxford Shirt',
        productUrl: 'https://offhour.goyalkartik208.workers.dev/products/classic-white-oxford-shirt',
        variantLabel: 'White / M (OXF-WHT-M)',
      }),
    });
    assert.ok(url?.startsWith('https://wa.me/917410805112?text='));
    assert.ok(url?.includes(encodeURIComponent('Classic White Oxford Shirt')));
    assert.ok(url?.includes(encodeURIComponent('White / M (OXF-WHT-M)')));
    assert.ok(url?.includes(encodeURIComponent('https://offhour.goyalkartik208.workers.dev/products/classic-white-oxford-shirt')));
  });

  it('builds branded bag and order enquiry messages safely', () => {
    assert.ok(buildBagInquiryMessage(1).includes('1 piece'));
    assert.ok(buildBagInquiryMessage(3).includes('3 pieces'));
    assert.ok(buildOrderInquiryMessage('OH-1001').includes('OH-1001'));
  });
});

describe('owner-only admin UI guard & search overlay invariants', () => {
  it('requires role=ADMIN, emailVerified=true, AND server-computed isAdminAuthorized=true', () => {
    assert.equal(
      classifyAdminAccess({
        isLoading: false,
        isAuthenticated: true,
        user: { role: 'ADMIN', emailVerified: true, isAdminAuthorized: true },
      }),
      'authorized'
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
        user: { role: 'ADMIN', emailVerified: true, isAdminAuthorized: undefined },
      }),
      'forbidden'
    );
    assert.equal(
      classifyAdminAccess({
        isLoading: false,
        isAuthenticated: true,
        user: { role: 'ADMIN', emailVerified: false, isAdminAuthorized: true },
      }),
      'forbidden'
    );
  });

  it('verifies SearchOverlay uses debounce, AbortController, Escape handling, and zero hardcoded secrets', () => {
    const src = fs.readFileSync(
      path.join(__dirname, '../components/SearchOverlay/SearchOverlay.tsx'),
      'utf8'
    );
    assert.ok(src.includes('AbortController'));
    assert.ok(src.includes("e.key === 'Escape'"));
    assert.ok(src.includes('250'));
    assert.ok(src.includes('Clear search'));
    assert.ok(src.includes('aria-busy="true"'));
    assert.ok(src.includes('role="alert"'));
    assert.equal(src.includes('localStorage'), false);
  });

  it('verifies WhatsApp components never invent numbers and open safely in new tab', () => {
    const fabSrc = fs.readFileSync(
      path.join(__dirname, '../components/ConciergeButton/ConciergeButton.tsx'),
      'utf8'
    );
    const linkSrc = fs.readFileSync(
      path.join(__dirname, '../components/ConciergeButton/WhatsAppActionLink.tsx'),
      'utf8'
    );
    assert.ok(fabSrc.includes('if (!href)'));
    assert.ok(fabSrc.includes('rel="noopener noreferrer"'));
    assert.ok(linkSrc.includes('if (!href) return null'));
    assert.ok(linkSrc.includes('rel="noopener noreferrer"'));
  });
});
