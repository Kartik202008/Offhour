import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { buildApp } from '../src/index.js';
import { resetEnvCache } from '../src/lib/env.js';
import { prisma, cleanupTestDb } from './setup.js';

function cookieHeaderFrom(headers: Record<string, string | string[] | number | undefined>): string {
  const raw = headers['set-cookie'];
  const list = !raw ? [] : Array.isArray(raw) ? raw : [String(raw)];
  return list.map((c) => c.split(';')[0]).join('; ');
}

describe('RBAC & Admin Overview (Subtask 4)', () => {
  let app!: Awaited<ReturnType<typeof buildApp>>;
  let customerCookie = '';
  let adminCookie = '';

  beforeAll(async () => {
    await cleanupTestDb();

    // Seed catalog fixtures
    const mens = await prisma.category.create({ data: { slug: 'mens', name: "Men's Clothing" } });
    const shoes = await prisma.category.create({ data: { slug: 'shoes', name: 'Shoes' } });
    await prisma.product.create({
      data: {
        slug: 'rbac-shirt',
        name: 'RBAC Shirt',
        price: 4500,
        currency: 'INR',
        categoryId: mens.id,
        isActive: true,
        variants: {
          create: [
            { sku: 'RBAC-S', size: 'S', color: 'White', stock: 10 },
            { sku: 'RBAC-M', size: 'M', color: 'White', stock: 0 },
          ],
        },
      },
    });
    await prisma.product.create({
      data: {
        slug: 'rbac-inactive',
        name: 'RBAC Inactive',
        price: 8900,
        currency: 'INR',
        categoryId: shoes.id,
        isActive: false,
        variants: {
          create: [{ sku: 'RBAC-SHOE', size: '8', color: 'Black', stock: 0 }],
        },
      },
    });

    app = buildApp();
    await app.ready();

    // Create customer via public signup
    const custRes = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-up/email',
      headers: { origin: 'http://localhost:3000', 'content-type': 'application/json' },
      payload: {
        email: 'customer@offhour.test',
        password: 'CustomerPassword!123',
        name: 'Customer One',
      },
    });
    customerCookie = cookieHeaderFrom(custRes.headers);

    // Create second user via signup, then promote ONLY via direct DB update in test setup
    const adminRes = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-up/email',
      headers: { origin: 'http://localhost:3000', 'content-type': 'application/json' },
      payload: {
        email: 'admin-rbac@offhour.test',
        password: 'AdminPassword!123',
        name: 'Admin One',
      },
    });
    const adminId = adminRes.json().user.id as string;
    await prisma.user.update({
      where: { id: adminId },
      data: { role: 'ADMIN', emailVerified: true },
    });
    process.env.ADMIN_OWNER_EMAIL = 'admin-rbac@offhour.test';
    resetEnvCache();
    adminCookie = cookieHeaderFrom(adminRes.headers);
  });

  afterAll(async () => {
    delete process.env.ADMIN_OWNER_EMAIL;
    resetEnvCache();
    if (app) await app.close();
    await cleanupTestDb();
    await prisma.$disconnect();
  });

  it('rejects unauthenticated access to /api/v1/admin/overview with 401 UNAUTHORIZED', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/admin/overview' });
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('UNAUTHORIZED');
  });

  it('rejects invalid/forged session cookie with 401 UNAUTHORIZED', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/overview',
      headers: { cookie: 'better-auth.session_token=forged-token-123' },
    });
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('UNAUTHORIZED');
  });

  it('denies CUSTOMER access to /api/v1/admin/overview with 403 FORBIDDEN even with spoofed role inputs', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/overview?role=ADMIN',
      headers: {
        cookie: customerCookie,
        'x-role': 'ADMIN',
        'x-user-role': 'ADMIN',
      },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('FORBIDDEN');
  });

  it('allows ADMIN access using authoritative DB role and returns accurate catalog/user stats', async () => {
    // Also confirm /api/v1/me reflects live DB promotion to ADMIN
    const meRes = await app.inject({
      method: 'GET',
      url: '/api/v1/me',
      headers: { cookie: adminCookie },
    });
    expect(meRes.statusCode).toBe(200);
    expect(meRes.json().user.role).toBe('ADMIN');

    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/overview',
      headers: { cookie: adminCookie },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();

    expect(body.users).toEqual({
      total: 2,
      customers: 1,
      admins: 1,
    });
    expect(body.catalog).toEqual({
      categories: 2,
      productsTotal: 2,
      productsActive: 1,
      productsInactive: 1,
      variantsTotal: 3,
      outOfStockVariants: 2,
    });
    expect(body.generatedAt).toBeTruthy();
    expect(body.orders).toEqual({
      total: 0,
      byStatus: {
        PENDING: 0,
        RAZORPAY_FAILED: 0,
        PAYMENT_PENDING: 0,
        PAYMENT_CONFIRMED: 0,
        CANCELLED: 0,
        FULFILLED: 0,
        REFUNDED: 0,
      },
    });
    expect(body.reconciliations).toEqual({ open: 0, resolved: 0 });
    expect(body.refunds).toEqual({ confirmedCount: 0, confirmedTotalPaise: 0 });
  });

  it('returns 401 when admin session is revoked in DB', async () => {
    const tempRes = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers: { origin: 'http://localhost:3000', 'content-type': 'application/json' },
      payload: {
        email: 'admin-rbac@offhour.test',
        password: 'AdminPassword!123',
      },
    });
    const tempCookie = cookieHeaderFrom(tempRes.headers);
    const sessionId = (
      await app.inject({ method: 'GET', url: '/api/v1/me', headers: { cookie: tempCookie } })
    ).json().session.id as string;

    await prisma.session.delete({ where: { id: sessionId } });

    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/overview',
      headers: { cookie: tempCookie },
    });
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('UNAUTHORIZED');
  });
});
