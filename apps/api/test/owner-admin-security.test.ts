import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { PrismaClient } from '@prisma/client';
import { buildApp } from '../src/index.js';
import { resetEnvCache } from '../src/lib/env.js';

describe('Owner-Only Admin Authorization (ADMIN_OWNER_EMAIL)', () => {
  let app: FastifyInstance;
  let prisma: PrismaClient;

  const originalOwnerEnv = process.env.ADMIN_OWNER_EMAIL;
  const suffix = `${Date.now()}`;
  const ownerEmail = `owner-sec-${suffix}@offhour.test`;
  const customerEmail = `cust-sec-${suffix}@offhour.test`;
  const accidentalAdminEmail = `accidental-admin-${suffix}@offhour.test`;
  const password = 'StrongPassword!123';

  let ownerId = '';
  let ownerCookie = '';
  let customerId = '';
  let customerCookie = '';
  let accidentalAdminId = '';
  let accidentalAdminCookie = '';

  async function signUp(email: string, name: string) {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-up/email',
      payload: { email, name, password },
    });
    expect(res.statusCode).toBe(200);
    const setCookie = res.headers['set-cookie'];
    const cookie = Array.isArray(setCookie)
      ? setCookie.map((c) => c.split(';')[0]).join('; ')
      : String(setCookie ?? '').split(';')[0];
    return { userId: (res.json() as { user: { id: string } }).user.id, cookie };
  }

  beforeAll(async () => {
    prisma = new PrismaClient();
    app = buildApp({ rateLimit: { enabled: false } });
    await app.ready();

    const owner = await signUp(ownerEmail, 'Owner');
    ownerId = owner.userId;
    ownerCookie = owner.cookie;
    await prisma.user.update({
      where: { id: ownerId },
      data: { role: 'ADMIN', emailVerified: true },
    });

    const customer = await signUp(customerEmail, 'Non-Owner Customer');
    customerId = customer.userId;
    customerCookie = customer.cookie;
    await prisma.user.update({
      where: { id: customerId },
      data: { role: 'CUSTOMER', emailVerified: true },
    });

    const accidental = await signUp(accidentalAdminEmail, 'Accidental Admin');
    accidentalAdminId = accidental.userId;
    accidentalAdminCookie = accidental.cookie;
    await prisma.user.update({
      where: { id: accidentalAdminId },
      data: { role: 'ADMIN', emailVerified: true },
    });
  });

  beforeEach(async () => {
    process.env.ADMIN_OWNER_EMAIL = ownerEmail.toUpperCase();
    resetEnvCache();
    await prisma.user.update({
      where: { id: ownerId },
      data: { role: 'ADMIN', emailVerified: true },
    });
  });

  afterAll(async () => {
    if (originalOwnerEnv === undefined) delete process.env.ADMIN_OWNER_EMAIL;
    else process.env.ADMIN_OWNER_EMAIL = originalOwnerEnv;
    resetEnvCache();
    await prisma.user.deleteMany({
      where: { id: { in: [ownerId, customerId, accidentalAdminId] } },
    });
    await app.close();
    await prisma.$disconnect();
  });

  it('allows verified owner with ADMIN role (case-insensitive) and returns isAdminAuthorized=true', async () => {
    const me = await app.inject({
      method: 'GET',
      url: '/api/v1/me',
      headers: { cookie: ownerCookie },
    });
    expect(me.statusCode).toBe(200);
    const meBody = me.json() as { user: { isAdminAuthorized: boolean; role: string } };
    expect(meBody.user.role).toBe('ADMIN');
    expect(meBody.user.isAdminAuthorized).toBe(true);

    const overview = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/overview',
      headers: { cookie: ownerCookie },
    });
    expect(overview.statusCode).toBe(200);

    const customers = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/customers',
      headers: { cookie: ownerCookie },
    });
    expect(customers.statusCode).toBe(200);
  });

  it('denies non-owner CUSTOMER with 403 and returns isAdminAuthorized=false without leaking owner email', async () => {
    const me = await app.inject({
      method: 'GET',
      url: '/api/v1/me',
      headers: { cookie: customerCookie },
    });
    expect(me.statusCode).toBe(200);
    const raw = me.body;
    expect(raw).not.toContain(ownerEmail);
    expect((me.json() as { user: { isAdminAuthorized: boolean } }).user.isAdminAuthorized).toBe(false);

    const overview = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/overview',
      headers: { cookie: customerCookie },
    });
    expect(overview.statusCode).toBe(403);
    expect(overview.body).not.toContain(ownerEmail);
  });

  it('denies accidental non-owner ADMIN role with 403 across admin APIs', async () => {
    const me = await app.inject({
      method: 'GET',
      url: '/api/v1/me',
      headers: { cookie: accidentalAdminCookie },
    });
    expect(me.statusCode).toBe(200);
    expect((me.json() as { user: { role: string; isAdminAuthorized: boolean } }).user).toMatchObject({
      role: 'ADMIN',
      isAdminAuthorized: false,
    });

    for (const url of [
      '/api/v1/admin/overview',
      '/api/v1/admin/customers',
      '/api/v1/admin/products',
      '/api/v1/admin/orders',
    ]) {
      const res = await app.inject({
        method: 'GET',
        url,
        headers: { cookie: accidentalAdminCookie },
      });
      expect(res.statusCode, `Expected 403 for accidental non-owner ADMIN on ${url}`).toBe(403);
      expect(res.body).not.toContain(ownerEmail);
    }
  });

  it('denies unverified owner account with 403', async () => {
    await prisma.user.update({ where: { id: ownerId }, data: { emailVerified: false } });

    const me = await app.inject({
      method: 'GET',
      url: '/api/v1/me',
      headers: { cookie: ownerCookie },
    });
    expect(me.statusCode).toBe(200);
    expect((me.json() as { user: { isAdminAuthorized: boolean } }).user.isAdminAuthorized).toBe(false);

    const overview = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/overview',
      headers: { cookie: ownerCookie },
    });
    expect(overview.statusCode).toBe(403);
  });

  it('fails closed with 403 when ADMIN_OWNER_EMAIL is unset', async () => {
    delete process.env.ADMIN_OWNER_EMAIL;
    resetEnvCache();

    const me = await app.inject({
      method: 'GET',
      url: '/api/v1/me',
      headers: { cookie: ownerCookie },
    });
    expect(me.statusCode).toBe(200);
    expect((me.json() as { user: { isAdminAuthorized: boolean } }).user.isAdminAuthorized).toBe(false);

    const overview = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/overview',
      headers: { cookie: ownerCookie },
    });
    expect(overview.statusCode).toBe(403);
  });

  it('allows owner login with email and password without Google OAuth and never stores plaintext password', async () => {
    // Verify Better Auth stored a salted hash, never plaintext
    const credAccount = await prisma.account.findFirst({
      where: { userId: ownerId, providerId: 'credential' },
      select: { password: true },
    });
    expect(credAccount?.password).toBeTruthy();
    expect(credAccount?.password).not.toBe(password);
    expect(credAccount?.password?.includes(':')).toBe(true);

    // Fresh sign-in using ONLY email + password (case-insensitive owner email match)
    const signInRes = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      payload: { email: ownerEmail.toUpperCase(), password },
    });
    expect(signInRes.statusCode).toBe(200);
    const setCookie = signInRes.headers['set-cookie'];
    const freshCookie = Array.isArray(setCookie)
      ? setCookie.map((c) => c.split(';')[0]).join('; ')
      : String(setCookie ?? '').split(';')[0];

    const me = await app.inject({
      method: 'GET',
      url: '/api/v1/me',
      headers: { cookie: freshCookie },
    });
    expect(me.statusCode).toBe(200);
    expect((me.json() as { user: { isAdminAuthorized: boolean; role: string } }).user).toMatchObject({
      role: 'ADMIN',
      isAdminAuthorized: true,
    });
    expect(me.body).not.toContain(password);

    const overview = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/overview',
      headers: { cookie: freshCookie },
    });
    expect(overview.statusCode).toBe(200);

    // Non-owner email + password login must be denied admin access
    const nonOwnerLogin = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      payload: { email: customerEmail, password },
    });
    expect(nonOwnerLogin.statusCode).toBe(200);
    const nonOwnerSetCookie = nonOwnerLogin.headers['set-cookie'];
    const nonOwnerCookie = Array.isArray(nonOwnerSetCookie)
      ? nonOwnerSetCookie.map((c) => c.split(';')[0]).join('; ')
      : String(nonOwnerSetCookie ?? '').split(';')[0];

    const denied = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/overview',
      headers: { cookie: nonOwnerCookie },
    });
    expect(denied.statusCode).toBe(403);
  });

  it('keeps newly registered non-owner users strictly as CUSTOMER even if role: ADMIN is sent', async () => {
    const rogueEmail = `rogue-${suffix}@offhour.test`;
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/sign-up/email',
        payload: { email: rogueEmail, name: 'Rogue', password, role: 'ADMIN' },
      });
      expect(res.statusCode).toBe(200);
      const user = await prisma.user.findUnique({ where: { email: rogueEmail }, select: { role: true } });
      expect(user?.role).toBe('CUSTOMER');
    } finally {
      await prisma.user.deleteMany({ where: { email: rogueEmail } });
    }
  });
});
