import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { PrismaClient } from '@prisma/client';
import { buildApp } from '../src/index.js';
import { resetEnvCache } from '../src/lib/env.js';

const FORBIDDEN_KEYS = new Set([
  'password',
  'passwordHash',
  'token',
  'accessToken',
  'refreshToken',
  'idToken',
  'sessions',
]);

function assertNoSensitiveKeys(obj: unknown, seen = new Set<unknown>()): void {
  if (!obj || typeof obj !== 'object' || seen.has(obj)) return;
  seen.add(obj);
  if (Array.isArray(obj)) {
    for (const item of obj) assertNoSensitiveKeys(item, seen);
    return;
  }
  for (const [key, value] of Object.entries(obj as Record<string, unknown>)) {
    expect(FORBIDDEN_KEYS.has(key), `Unexpected sensitive field leaked: ${key}`).toBe(false);
    assertNoSensitiveKeys(value, seen);
  }
}

describe('Admin Customer Directory API (read-only)', () => {
  let app: FastifyInstance;
  let prisma: PrismaClient;
  let adminCookie = '';
  let customerCookie = '';
  let customerId = '';
  let otherCustomerId = '';

  const suffix = `${Date.now()}`;
  const adminEmail = `custdir-admin-${suffix}@offhour.test`;
  const customerEmail = `custdir-arya-${suffix}@offhour.test`;
  const otherEmail = `custdir-rohan-${suffix}@offhour.test`;
  const password = 'StrongPassword!123';

  async function signUp(email: string, name: string) {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-up/email',
      payload: { email, name, password },
    });
    expect(res.statusCode).toBe(200);
    const setCookie = res.headers['set-cookie'];
    const cookieHeader = Array.isArray(setCookie)
      ? setCookie.map((c) => c.split(';')[0]).join('; ')
      : String(setCookie ?? '').split(';')[0];
    const body = res.json() as { user: { id: string } };
    return { userId: body.user.id, cookie: cookieHeader };
  }

  beforeAll(async () => {
    prisma = new PrismaClient();
    app = buildApp({ rateLimit: { enabled: false } });
    await app.ready();

    const admin = await signUp(adminEmail, 'Admin User');
    await prisma.user.update({ where: { id: admin.userId }, data: { role: 'ADMIN', emailVerified: true } });
    process.env.ADMIN_OWNER_EMAIL = adminEmail;
    resetEnvCache();
    adminCookie = admin.cookie;

    const c1 = await signUp(customerEmail, 'Arya Mehta');
    await prisma.user.update({ where: { id: c1.userId }, data: { emailVerified: true } });
    customerId = c1.userId;
    customerCookie = c1.cookie;

    const c2 = await signUp(otherEmail, 'Rohan Verma');
    otherCustomerId = c2.userId;

    // Seed one confirmed order + one cancelled order for Arya
    await prisma.order.create({
      data: {
        userId: customerId,
        orderNumber: `OH-DIR-1-${suffix}`,
        status: 'PAYMENT_CONFIRMED',
        paymentStatus: 'SUCCESS',
        paymentMethod: 'ONLINE',
        totalAmount: 450000,
        currency: 'INR',
        addressSnapshot: { city: 'Mumbai' },
      },
    });
    await prisma.order.create({
      data: {
        userId: customerId,
        orderNumber: `OH-DIR-2-${suffix}`,
        status: 'CANCELLED',
        paymentStatus: 'FAILED',
        paymentMethod: 'ONLINE',
        totalAmount: 900000,
        currency: 'INR',
        addressSnapshot: { city: 'Mumbai' },
      },
    });
  });

  afterAll(async () => {
    delete process.env.ADMIN_OWNER_EMAIL;
    resetEnvCache();
    await prisma.order.deleteMany({ where: { userId: { in: [customerId, otherCustomerId] } } });
    await prisma.user.deleteMany({ where: { email: { in: [adminEmail, customerEmail, otherEmail] } } });
    await app.close();
    await prisma.$disconnect();
  });

  it('returns 401 for unauthenticated requests and 403 for CUSTOMER role', async () => {
    for (const url of ['/api/v1/admin/customers', `/api/v1/admin/customers/${customerId}`]) {
      const unauth = await app.inject({ method: 'GET', url });
      expect(unauth.statusCode).toBe(401);

      const forbidden = await app.inject({
        method: 'GET',
        url,
        headers: { cookie: customerCookie },
      });
      expect(forbidden.statusCode).toBe(403);
    }
  });

  it('lists customers with pagination, search, verification filter, order count, and zero sensitive fields', async () => {
    const searchRes = await app.inject({
      method: 'GET',
      url: `/api/v1/admin/customers?search=arya&page=1&pageSize=10&verified=true`,
      headers: { cookie: adminCookie },
    });
    expect(searchRes.statusCode).toBe(200);
    const body = searchRes.json() as {
      items: Array<{
        id: string;
        email: string;
        name: string | null;
        role: string;
        emailVerified: boolean;
        authProviders: string[];
        orderCount: number;
        totalSpent: number;
      }>;
      total: number;
      page: number;
      pageSize: number;
      totalPages: number;
    };

    assertNoSensitiveKeys(body);
    const arya = body.items.find((u) => u.id === customerId);
    expect(arya).toBeDefined();
    expect(arya?.email).toBe(customerEmail);
    expect(arya?.name).toBe('Arya Mehta');
    expect(arya?.role).toBe('CUSTOMER');
    expect(arya?.emailVerified).toBe(true);
    expect(arya?.authProviders).toEqual(['credential']);
    expect(arya?.orderCount).toBe(2);
    // Only PAYMENT_CONFIRMED / FULFILLED count toward lifetime spend (excludes CANCELLED)
    expect(arya?.totalSpent).toBe(450000);
    expect(body.items.some((u) => u.id === otherCustomerId)).toBe(false);
  });

  it('returns customer detail with order history and handles 400/404 properly', async () => {
    const detailRes = await app.inject({
      method: 'GET',
      url: `/api/v1/admin/customers/${customerId}`,
      headers: { cookie: adminCookie },
    });
    expect(detailRes.statusCode).toBe(200);
    const body = detailRes.json() as {
      customer: { id: string; orderCount: number; totalSpent: number; addressCount: number; wishlistCount: number };
      orders: Array<{ orderNumber: string; status: string; totalAmount: number }>;
    };
    assertNoSensitiveKeys(body);
    expect(body.customer.id).toBe(customerId);
    expect(body.customer.orderCount).toBe(2);
    expect(body.customer.totalSpent).toBe(450000);
    expect(body.orders.length).toBe(2);
    expect(body.orders.some((o) => o.orderNumber === `OH-DIR-1-${suffix}`)).toBe(true);

    const badId = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/customers/not-a-uuid',
      headers: { cookie: adminCookie },
    });
    expect(badId.statusCode).toBe(400);

    const missing = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/customers/00000000-0000-4000-8000-000000000000',
      headers: { cookie: adminCookie },
    });
    expect(missing.statusCode).toBe(404);
  });

  it('exposes no role-escalation or mutation endpoints on /api/v1/admin/customers', async () => {
    for (const method of ['PATCH', 'PUT', 'POST', 'DELETE'] as const) {
      const res = await app.inject({
        method,
        url: `/api/v1/admin/customers/${customerId}`,
        headers: { cookie: adminCookie },
        payload: { role: 'ADMIN' },
      });
      expect(res.statusCode).toBe(404);
    }
    const stillCustomer = await prisma.user.findUnique({ where: { id: customerId }, select: { role: true } });
    expect(stillCustomer?.role).toBe('CUSTOMER');
  });
});
