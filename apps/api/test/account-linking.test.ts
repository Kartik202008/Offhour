import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp, db } from '../src/index.js';
import { setVerificationEmailHook } from '../src/lib/email.js';

describe('Secure Google Account Linking & Email Verification', () => {
  const app = buildApp();
  const email = `link-verify-${Date.now()}@offhour.test`;
  const password = 'StrongPassword123!';
  let capturedVerifyUrls: string[] = [];

  beforeAll(async () => {
    setVerificationEmailHook(async ({ verificationUrl }) => {
      capturedVerifyUrls.push(verificationUrl);
    });
    await app.ready();
  });

  afterAll(async () => {
    setVerificationEmailHook(null);
    await db.user.deleteMany({ where: { email } });
    await app.close();
  });

  function cookieHeader(headers: Record<string, unknown>): string {
    const raw = headers['set-cookie'];
    const list = Array.isArray(raw) ? raw : raw ? [String(raw)] : [];
    return list.map((c) => c.split(';')[0]).join('; ');
  }

  it('rejects unauthenticated access to /api/v1/me/accounts and /api/auth/link-social', async () => {
    const accts = await app.inject({
      method: 'GET',
      url: '/api/v1/me/accounts',
    });
    expect(accts.statusCode).toBe(401);

    const link = await app.inject({
      method: 'POST',
      url: '/api/auth/link-social',
      headers: { origin: 'http://localhost:3000' },
      payload: { provider: 'google', callbackURL: 'http://localhost:3000/account' },
    });
    expect(link.statusCode).toBe(401);
  });

  it('sends verification email on signup, verifies token, resends, blocks duplicates, and exposes safe linked accounts', async () => {
    capturedVerifyUrls = [];
    const signup = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-up/email',
      headers: { origin: 'http://localhost:3000' },
      payload: { name: 'Link Tester', email, password },
    });
    expect(signup.statusCode).toBe(200);
    expect(signup.json().user.emailVerified).toBe(false);
    expect(capturedVerifyUrls.length).toBe(1);

    const cookie = cookieHeader(signup.headers);

    // Duplicate registration blocked
    const dup = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-up/email',
      headers: { origin: 'http://localhost:3000' },
      payload: { name: 'Dup Tester', email, password },
    });
    expect(dup.statusCode).toBeGreaterThanOrEqual(400);

    // Authenticated linked accounts returns only safe fields (no tokens/passwords)
    const accts = await app.inject({
      method: 'GET',
      url: '/api/v1/me/accounts',
      headers: { cookie },
    });
    expect(accts.statusCode).toBe(200);
    const items = accts.json().items as Array<Record<string, unknown>>;
    expect(items.length).toBe(1);
    expect(items[0].providerId).toBe('credential');
    expect(items[0].password).toBeUndefined();
    expect(items[0].accessToken).toBeUndefined();
    expect(items[0].refreshToken).toBeUndefined();

    // Resend verification email
    capturedVerifyUrls = [];
    const resend = await app.inject({
      method: 'POST',
      url: '/api/auth/send-verification-email',
      headers: { origin: 'http://localhost:3000', cookie },
      payload: { email, callbackURL: 'http://localhost:3000/account' },
    });
    expect(resend.statusCode).toBe(200);
    expect(capturedVerifyUrls.length).toBe(1);

    // Invalid token rejected
    const badVerify = await app.inject({
      method: 'GET',
      url: '/api/auth/verify-email?token=invalid-token-xyz',
      headers: { origin: 'http://localhost:3000' },
    });
    expect(badVerify.statusCode).toBeGreaterThanOrEqual(400);

    // Valid token verifies email
    const verifyUrl = new URL(capturedVerifyUrls[0]);
    const verifyRes = await app.inject({
      method: 'GET',
      url: `${verifyUrl.pathname}${verifyUrl.search}`,
      headers: { origin: 'http://localhost:3000' },
    });
    expect([200, 302]).toContain(verifyRes.statusCode);

    const dbUser = await db.user.findUnique({ where: { email }, select: { emailVerified: true } });
    expect(dbUser?.emailVerified).toBe(true);
  });

  it('persists linked google account separately per user and keeps requireLocalEmailVerified invariant', async () => {
    const unverifiedEmail = `unverified-linked-${Date.now()}@offhour.test`;
    const otherUser = await db.user.create({
      data: {
        email: unverifiedEmail,
        name: 'Linked Customer',
        emailVerified: false,
        role: 'CUSTOMER',
        accounts: {
          create: {
            providerId: 'google',
            accountId: `google-sub-${Date.now()}`,
          },
        },
      },
      include: { accounts: { select: { providerId: true, accountId: true } } },
    });

    try {
      const found = await db.account.findFirst({
        where: {
          userId: otherUser.id,
          providerId: 'google',
        },
        select: { providerId: true, accountId: true },
      });
      expect(found?.providerId).toBe('google');
      expect(found?.accountId).toBeTruthy();

      // Confirm requireLocalEmailVerified remains true in Better Auth config
      const { getAuth } = await import('../src/lib/auth.js');
      const auth = getAuth();
      const linking = auth.options.account?.accountLinking;
      expect(linking?.enabled).toBe(true);
      expect(linking?.trustedProviders).toContain('google');
      expect(linking?.requireLocalEmailVerified).toBe(true);
    } finally {
      await db.user.deleteMany({ where: { id: otherUser.id } });
    }
  });
});
