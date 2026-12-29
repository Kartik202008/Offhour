import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  assertStagingNeonUrl,
  parseBootstrapMode,
} from '../scripts/staging-safety.js';
import {
  STAGING_CATEGORIES,
  STAGING_PRODUCTS,
  runCatalogBootstrap,
  validateStagingCatalog,
} from '../scripts/bootstrap-staging-catalog.js';
import {
  promoteAdminByEmail,
  resolveTargetEmail,
  sanitizeEmailInput,
  type AdminPromotionDb,
} from '../scripts/promote-staging-admin.js';

describe('staging safety guards', () => {
  it('accepts direct unpooled Neon SSL PostgreSQL URLs', () => {
    expect(
      assertStagingNeonUrl(
        'postgresql://user:pass@ep-example-123456.ap-southeast-1.aws.neon.tech/neondb?sslmode=require'
      )
    ).toEqual({ protocol: 'postgresql:', sslMode: 'require' });
  });

  it('rejects pooler, non-Neon, localhost, and non-SSL URLs without leaking secrets', () => {
    const poolerUrl =
      'postgresql://secretuser:SUPER_SECRET_PW@ep-example-pooler.us-east-1.aws.neon.tech/neondb?sslmode=require';
    expect(() => assertStagingNeonUrl(poolerUrl)).toThrow(/unpooled/i);
    try {
      assertStagingNeonUrl(poolerUrl);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      expect(msg).not.toContain('SUPER_SECRET_PW');
      expect(msg).not.toContain('ep-example-pooler');
    }

    expect(() =>
      assertStagingNeonUrl('postgresql://user:pass@localhost:5432/offhour_dev?sslmode=require')
    ).toThrow(/neon/i);

    expect(() =>
      assertStagingNeonUrl('postgresql://user:pass@ep-example.us-east-1.aws.neon.tech/neondb')
    ).toThrow(/ssl/i);
  });

  it('defaults to dry-run and requires both --apply and --confirm-staging to write', () => {
    expect(parseBootstrapMode([])).toBe('dry-run');
    expect(parseBootstrapMode(['--confirm-staging'])).toBe('dry-run');
    expect(() => parseBootstrapMode(['--apply'])).toThrow(/--confirm-staging/);
    expect(parseBootstrapMode(['--apply', '--confirm-staging'])).toBe('apply');
  });
});

describe('staging catalog bootstrap', () => {
  it('validates all categories, products, variants, INR paise pricing, and images', () => {
    const summary = validateStagingCatalog(STAGING_CATEGORIES, STAGING_PRODUCTS);
    expect(summary).toEqual({
      categoryCount: 4,
      productCount: 5,
      variantCount: 13,
      imageCount: 10,
    });

    for (const product of STAGING_PRODUCTS) {
      expect(product.currency).toBe('INR');
      expect(product.price).toBeGreaterThanOrEqual(100000); // >= ₹1,000 in paise
      expect(product.mrpPrice).toBeGreaterThanOrEqual(product.price);

      // Every local image path referenced by the staging catalog must exist in apps/web/public
      for (const img of product.images) {
        const diskPath = path.resolve(process.cwd(), '../web/public', img.url.replace(/^\//, ''));
        expect(fs.existsSync(diskPath), `Missing image asset: ${diskPath}`).toBe(true);
      }
    }
  });

  it('returns dry-run summary without requiring a PrismaClient or performing writes', async () => {
    const res = await runCatalogBootstrap({ mode: 'dry-run' });
    expect(res).toEqual({
      mode: 'dry-run',
      categories: 4,
      products: 5,
      variants: 13,
      imagesCreated: 10,
      imagesSkipped: 0,
    });
  });

  it('rejects duplicate SKUs and invalid pricing', () => {
    const dup = [
      STAGING_PRODUCTS[0]!,
      {
        ...STAGING_PRODUCTS[1]!,
        variants: [STAGING_PRODUCTS[0]!.variants[0]!],
      },
    ];
    expect(() => validateStagingCatalog(STAGING_CATEGORIES, dup)).toThrow(/Duplicate variant SKU/);

    const badMrp = [
      {
        ...STAGING_PRODUCTS[0]!,
        price: 500000,
        mrpPrice: 400000,
      },
    ];
    expect(() => validateStagingCatalog(STAGING_CATEGORIES, badMrp)).toThrow(/mrpPrice < price/);
  });
});

describe('staging admin promotion', () => {
  function createMockDb(user: { id: string; role: 'CUSTOMER' | 'ADMIN'; emailVerified: boolean } | null) {
    const update = vi.fn().mockResolvedValue({ id: user?.id ?? '', role: 'ADMIN' });
    const findFirst = vi.fn().mockResolvedValue(user);
    return {
      db: { user: { findFirst, update } } as AdminPromotionDb,
      findFirst,
      update,
    };
  }

  it('strips bracketed-paste ANSI escape sequences and control characters from email input', () => {
    expect(sanitizeEmailInput('\x1b[200~Owner@Example.com\x1b[201~\r\n')).toEqual({
      email: 'owner@example.com',
      controlCharsStripped: true,
    });
    expect(sanitizeEmailInput('owner@example.com')).toEqual({
      email: 'owner@example.com',
      controlCharsStripped: false,
    });
  });

  it('resolves email from env, --email-stdin, or interactive prompt safely', async () => {
    expect(
      await resolveTargetEmail({
        argv: [],
        env: { BOOTSTRAP_ADMIN_EMAIL: '  owner@example.com  ' },
        isTTY: false,
      })
    ).toBe('owner@example.com');

    expect(
      await resolveTargetEmail({
        argv: ['--email-stdin'],
        env: {},
        isTTY: false,
        stdinFn: async () => ' piped@example.com \n',
      })
    ).toBe('piped@example.com');

    expect(
      await resolveTargetEmail({
        argv: [],
        env: {},
        isTTY: true,
        promptFn: async () => 'prompted@example.com',
      })
    ).toBe('prompted@example.com');

    expect(await resolveTargetEmail({ argv: [], env: {}, isTTY: false })).toBe('');
  });

  it('previews promotion in dry-run without writing and uses case-insensitive lookup', async () => {
    const { db, findFirst, update } = createMockDb({
      id: 'u-1',
      role: 'CUSTOMER',
      emailVerified: true,
    });
    const res = await promoteAdminByEmail({
      email: 'Owner@Example.com',
      mode: 'dry-run',
      prisma: db,
    });
    expect(res).toEqual({
      mode: 'dry-run',
      status: 'would_promote',
      dbWrites: 0,
      matchedUser: { role: 'CUSTOMER', emailVerified: true },
    });
    expect(findFirst).toHaveBeenCalledWith({
      where: { email: { equals: 'owner@example.com', mode: 'insensitive' } },
      select: { id: true, role: true, emailVerified: true },
    });
    expect(update).not.toHaveBeenCalled();
  });

  it('promotes an existing verified customer in apply mode', async () => {
    const { db, findFirst, update } = createMockDb({
      id: 'u-1',
      role: 'CUSTOMER',
      emailVerified: true,
    });
    const res = await promoteAdminByEmail({
      email: 'owner@example.com',
      mode: 'apply',
      prisma: db,
    });
    expect(res).toEqual({
      mode: 'apply',
      status: 'promoted',
      dbWrites: 1,
      matchedUser: { role: 'ADMIN', emailVerified: true },
    });
    expect(findFirst).toHaveBeenCalledWith({
      where: { email: { equals: 'owner@example.com', mode: 'insensitive' } },
      select: { id: true, role: true, emailVerified: true },
    });
    expect(update).toHaveBeenCalledWith({
      where: { id: 'u-1' },
      data: { role: 'ADMIN' },
      select: { id: true, role: true },
    });
  });

  it('is idempotent for existing admins and rejects missing, unverified, or invalid emails', async () => {
    const adminMock = createMockDb({ id: 'u-a', role: 'ADMIN', emailVerified: true });
    expect(
      await promoteAdminByEmail({ email: 'a@example.com', mode: 'apply', prisma: adminMock.db })
    ).toEqual({
      mode: 'apply',
      status: 'already_admin',
      dbWrites: 0,
      matchedUser: { role: 'ADMIN', emailVerified: true },
    });
    expect(adminMock.update).not.toHaveBeenCalled();

    const missingMock = createMockDb(null);
    expect(
      await promoteAdminByEmail({ email: 'm@example.com', mode: 'apply', prisma: missingMock.db })
    ).toEqual({
      mode: 'apply',
      status: 'not_found',
      dbWrites: 0,
      diagnostics: { inputLength: 13, controlCharsStripped: false },
    });
    expect(missingMock.update).not.toHaveBeenCalled();

    const unverifiedMock = createMockDb({ id: 'u-u', role: 'CUSTOMER', emailVerified: false });
    expect(
      await promoteAdminByEmail({ email: 'u@example.com', mode: 'apply', prisma: unverifiedMock.db })
    ).toEqual({
      mode: 'apply',
      status: 'unverified',
      dbWrites: 0,
      matchedUser: { role: 'CUSTOMER', emailVerified: false },
    });
    expect(unverifiedMock.update).not.toHaveBeenCalled();

    await expect(
      promoteAdminByEmail({ email: 'not-an-email', mode: 'dry-run', prisma: missingMock.db })
    ).rejects.toThrow(/valid email address/);
  });
});
