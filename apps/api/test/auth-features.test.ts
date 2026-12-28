import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp, db } from '../src/index.js';
import { setResetPasswordEmailHook } from '../src/lib/email.js';

describe('Auth Features (Signup, Login, RBAC, Reset Password, Providers)', () => {
  const app = buildApp();
  const ts = Date.now();
  const email = `auth-feat-${ts}@offhour.test`;
  const initialPassword = 'InitialPassword123!';
  const newPassword = 'UpdatedPassword456!';
  let capturedResetUrls: string[] = [];

  beforeAll(async () => {
    setResetPasswordEmailHook(async ({ resetUrl }) => {
      capturedResetUrls.push(resetUrl);
    });
    await app.ready();
  });

  afterAll(async () => {
    setResetPasswordEmailHook(null);
    await db.user.deleteMany({ where: { email } });
    await app.close();
  });

  function cookieHeader(headers: Record<string, unknown>): string {
    const raw = headers['set-cookie'];
    const list = Array.isArray(raw) ? raw : raw ? [String(raw)] : [];
    return list.map((c) => c.split(';')[0]).join('; ');
  }

  it('exposes public provider capability flags without secrets', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/auth/providers',
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.emailEnabled).toBe(true);
    expect(typeof body.googleEnabled).toBe('boolean');
    expect(typeof body.passwordResetEnabled).toBe('boolean');
    expect(JSON.stringify(body)).not.toMatch(/clientSecret|RESEND_API_KEY/i);
  });

  it('supports signup, session persistence, RBAC denial, role protection, and password reset lifecycle', async () => {
    // 1. Register (attempting ADMIN self-promotion must stay CUSTOMER)
    const signup = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-up/email',
      headers: { origin: 'http://localhost:3000' },
      payload: {
        name: 'Auth Tester',
        email,
        password: initialPassword,
        role: 'ADMIN',
      },
    });
    expect(signup.statusCode).toBe(200);
    const signupBody = signup.json();
    expect(signupBody.user.role).toBe('CUSTOMER');
    expect(signupBody.token).toBeUndefined();
    expect(signupBody.user.passwordHash).toBeUndefined();

    const setCookieRaw = String(signup.headers['set-cookie'] ?? '');
    expect(setCookieRaw).toMatch(/HttpOnly/i);
    expect(setCookieRaw).toMatch(/SameSite=Lax/i);

    const cookie = cookieHeader(signup.headers);
    expect(cookie).toContain('better-auth.session_token=');

    // 2. Duplicate registration fails
    const dup = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-up/email',
      headers: { origin: 'http://localhost:3000' },
      payload: { name: 'Dup User', email, password: initialPassword },
    });
    expect(dup.statusCode).toBeGreaterThanOrEqual(400);

    // 3. Session works on /api/v1/me, denied on /api/v1/admin/overview
    const me = await app.inject({
      method: 'GET',
      url: '/api/v1/me',
      headers: { cookie },
    });
    expect(me.statusCode).toBe(200);
    expect(me.json().user.email).toBe(email);
    expect(me.json().user.role).toBe('CUSTOMER');

    const adminDenied = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/overview',
      headers: { cookie },
    });
    expect(adminDenied.statusCode).toBe(403);

    // 4. Request password reset (captures real token via email hook)
    capturedResetUrls = [];
    const reqReset = await app.inject({
      method: 'POST',
      url: '/api/auth/request-password-reset',
      headers: { origin: 'http://localhost:3000' },
      payload: {
        email,
        redirectTo: 'http://localhost:3000/reset-password',
      },
    });
    expect(reqReset.statusCode).toBe(200);
    expect(capturedResetUrls.length).toBe(1);

    const resetUrl = new URL(capturedResetUrls[0]);
    const resetToken =
      resetUrl.searchParams.get('token') ?? resetUrl.pathname.split('/').filter(Boolean).pop()!;
    expect(resetToken).toBeTruthy();

    // 5. Invalid token rejected
    const badReset = await app.inject({
      method: 'POST',
      url: '/api/auth/reset-password',
      headers: { origin: 'http://localhost:3000' },
      payload: {
        newPassword,
        token: 'invalid-token-value',
      },
    });
    expect(badReset.statusCode).toBeGreaterThanOrEqual(400);

    // 6. Valid token resets password and revokes old session
    const goodReset = await app.inject({
      method: 'POST',
      url: '/api/auth/reset-password',
      headers: { origin: 'http://localhost:3000' },
      payload: {
        newPassword,
        token: resetToken,
      },
    });
    expect(goodReset.statusCode).toBe(200);

    const meAfterReset = await app.inject({
      method: 'GET',
      url: '/api/v1/me',
      headers: { cookie },
    });
    expect(meAfterReset.statusCode).toBe(401);

    // 7. Reused token fails
    const reusedReset = await app.inject({
      method: 'POST',
      url: '/api/auth/reset-password',
      headers: { origin: 'http://localhost:3000' },
      payload: {
        newPassword: 'AnotherPassword789!',
        token: resetToken,
      },
    });
    expect(reusedReset.statusCode).toBeGreaterThanOrEqual(400);

    // 8. Old password fails, new password succeeds
    const oldLogin = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers: { origin: 'http://localhost:3000' },
      payload: { email, password: initialPassword },
    });
    expect(oldLogin.statusCode).toBe(401);

    const newLogin = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers: { origin: 'http://localhost:3000' },
      payload: { email, password: newPassword },
    });
    expect(newLogin.statusCode).toBe(200);
    const newCookie = cookieHeader(newLogin.headers);

    // 9. Logout clears session
    const logout = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-out',
      headers: { origin: 'http://localhost:3000', cookie: newCookie },
    });
    expect(logout.statusCode).toBe(200);

    const afterLogout = await app.inject({
      method: 'GET',
      url: '/api/v1/me',
      headers: { cookie: newCookie },
    });
    expect(afterLogout.statusCode).toBe(401);

    // 10. Expired token is rejected
    capturedResetUrls = [];
    const reqReset2 = await app.inject({
      method: 'POST',
      url: '/api/auth/request-password-reset',
      headers: { origin: 'http://localhost:3000' },
      payload: {
        email,
        redirectTo: 'http://localhost:3000/reset-password',
      },
    });
    expect(reqReset2.statusCode).toBe(200);
    const resetUrl2 = new URL(capturedResetUrls[0]);
    const expiredToken =
      resetUrl2.searchParams.get('token') ?? resetUrl2.pathname.split('/').filter(Boolean).pop()!;

    // Expire verification record in DB
    await db.verification.updateMany({
      where: { identifier: { contains: expiredToken } },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });

    const expRes = await app.inject({
      method: 'POST',
      url: '/api/auth/reset-password',
      headers: { origin: 'http://localhost:3000' },
      payload: { newPassword: 'ThirdPassword999!', token: expiredToken },
    });
    expect(expRes.statusCode).toBeGreaterThanOrEqual(400);
  });

  it('allows trusted CORS origin and blocks untrusted origin', async () => {
    const allowed = await app.inject({
      method: 'GET',
      url: '/api/auth/providers',
      headers: { origin: 'http://localhost:3000' },
    });
    expect(allowed.headers['access-control-allow-origin']).toBe('http://localhost:3000');
    expect(allowed.headers['access-control-allow-credentials']).toBe('true');

    const blocked = await app.inject({
      method: 'GET',
      url: '/api/auth/providers',
      headers: { origin: 'https://evil.example.com' },
    });
    expect(blocked.headers['access-control-allow-origin']).toBeUndefined();
  });
});
