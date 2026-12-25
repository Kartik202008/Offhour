import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { buildApp } from '../src/index.js';
import { prisma, cleanupTestDb } from './setup.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function extractSetCookies(
  headers: Record<string, string | string[] | number | undefined>
): string[] {
  const raw = headers['set-cookie'];
  if (!raw) return [];
  if (Array.isArray(raw)) return raw;
  return [String(raw)];
}

function buildCookieHeader(setCookies: string[]): string {
  return setCookies.map((c) => c.split(';')[0]).join('; ');
}

function assertNoSensitiveKeys(obj: unknown): void {
  const forbidden = new Set([
    'token',
    'password',
    'passwordHash',
    'accessToken',
    'refreshToken',
    'idToken',
  ]);
  const walk = (node: unknown) => {
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (node && typeof node === 'object') {
      for (const [key, val] of Object.entries(node as Record<string, unknown>)) {
        expect(forbidden.has(key), `Unexpected sensitive field exposed: ${key}`).toBe(false);
        walk(val);
      }
    }
  };
  walk(obj);
}

describe('Authentication & Secure Sessions (Subtask 3)', () => {
  let app!: Awaited<ReturnType<typeof buildApp>>;

  beforeAll(async () => {
    await cleanupTestDb();
    app = buildApp();
    await app.ready();
  });

  afterAll(async () => {
    if (app) await app.close();
    await cleanupTestDb();
    await prisma.$disconnect();
  });

  it('signs up a customer, enforces UUID IDs, sets HttpOnly cookie, and prevents ADMIN self-promotion', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-up/email',
      headers: {
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
      },
      payload: {
        email: 'aria@offhour.test',
        password: 'StrongPassword!123',
        name: 'Aria Mehta',
        role: 'ADMIN', // Escalation attempt must be stripped/ignored
      },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    assertNoSensitiveKeys(body);
    expect(body.user.id).toMatch(UUID_REGEX);
    expect(body.user.email).toBe('aria@offhour.test');
    expect(body.user.role).toBe('CUSTOMER');

    // Cookie security attributes
    const setCookies = extractSetCookies(res.headers);
    expect(setCookies.length).toBeGreaterThan(0);
    const sessionCookie = setCookies.find((c) => c.toLowerCase().includes('session_token'));
    expect(sessionCookie).toBeDefined();
    expect(sessionCookie).toMatch(/HttpOnly/i);
    expect(sessionCookie).toMatch(/SameSite=Lax/i);
    expect(sessionCookie).toMatch(/Path=\//i);

    // Verify DB records directly: role=CUSTOMER, UUID IDs, password hashed (never plaintext)
    const dbUser = await prisma.user.findUnique({ where: { email: 'aria@offhour.test' } });
    expect(dbUser).not.toBeNull();
    expect(dbUser?.id).toMatch(UUID_REGEX);
    expect(dbUser?.role).toBe('CUSTOMER');
    expect(dbUser?.passwordHash).toBeNull();

    const dbAccount = await prisma.account.findFirst({ where: { userId: dbUser!.id } });
    expect(dbAccount).not.toBeNull();
    expect(dbAccount?.providerId).toBe('credential');
    expect(dbAccount?.password).toBeTruthy();
    expect(dbAccount?.password).not.toBe('StrongPassword!123');
    expect(dbAccount?.id).toMatch(UUID_REGEX);

    const dbSession = await prisma.session.findFirst({ where: { userId: dbUser!.id } });
    expect(dbSession).not.toBeNull();
    expect(dbSession?.id).toMatch(UUID_REGEX);
  });

  it('rejects duplicate email signup', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-up/email',
      headers: {
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
      },
      payload: {
        email: 'aria@offhour.test',
        password: 'AnotherStrongPassword!456',
        name: 'Duplicate Aria',
      },
    });

    expect(res.statusCode).toBeGreaterThanOrEqual(400);
    expect(res.statusCode).toBeLessThan(500);
    const count = await prisma.user.count({ where: { email: 'aria@offhour.test' } });
    expect(count).toBe(1);
  });

  it('rejects invalid credentials on sign-in', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers: {
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
      },
      payload: {
        email: 'aria@offhour.test',
        password: 'WrongPassword!999',
      },
    });

    expect(res.statusCode).toBe(401);
    assertNoSensitiveKeys(res.json());
  });

  it('returns 401 on GET /api/v1/me when unauthenticated or cookie is invalid', async () => {
    const unauth = await app.inject({ method: 'GET', url: '/api/v1/me' });
    expect(unauth.statusCode).toBe(401);
    expect(unauth.json().error.code).toBe('UNAUTHORIZED');

    const badCookie = await app.inject({
      method: 'GET',
      url: '/api/v1/me',
      headers: { cookie: 'better-auth.session_token=forged-invalid-token' },
    });
    expect(badCookie.statusCode).toBe(401);
    expect(badCookie.json().error.code).toBe('UNAUTHORIZED');
  });

  it('signs in, reads /api/v1/me without sensitive fields, blocks role update escalation, and signs out cleanly', async () => {
    // 1. Sign in
    const signIn = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers: {
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
      },
      payload: {
        email: 'aria@offhour.test',
        password: 'StrongPassword!123',
      },
    });
    expect(signIn.statusCode).toBe(200);
    assertNoSensitiveKeys(signIn.json());

    const setCookies = extractSetCookies(signIn.headers);
    expect(setCookies.length).toBeGreaterThan(0);
    const cookieHeader = buildCookieHeader(setCookies);

    // 2. GET /api/v1/me
    const me = await app.inject({
      method: 'GET',
      url: '/api/v1/me',
      headers: { cookie: cookieHeader },
    });
    expect(me.statusCode).toBe(200);
    const meBody = me.json();
    assertNoSensitiveKeys(meBody);
    expect(meBody.user.email).toBe('aria@offhour.test');
    expect(meBody.user.role).toBe('CUSTOMER');
    expect(meBody.session.id).toMatch(UUID_REGEX);

    // 3. GET /api/auth/get-session must also never leak passwordHash/tokens
    const sessionRes = await app.inject({
      method: 'GET',
      url: '/api/auth/get-session',
      headers: { cookie: cookieHeader },
    });
    expect(sessionRes.statusCode).toBe(200);
    assertNoSensitiveKeys(sessionRes.json());

    // 4. Role escalation attempt via update-user must NOT promote to ADMIN
    await app.inject({
      method: 'POST',
      url: '/api/auth/update-user',
      headers: {
        origin: 'http://localhost:3000',
        cookie: cookieHeader,
        'content-type': 'application/json',
      },
      payload: {
        name: 'Aria M.',
        role: 'ADMIN',
      },
    });
    const afterUpdate = await prisma.user.findUnique({ where: { email: 'aria@offhour.test' } });
    expect(afterUpdate?.role).toBe('CUSTOMER');

    // 5. Sign out invalidates session cookie
    const signOut = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-out',
      headers: {
        origin: 'http://localhost:3000',
        cookie: cookieHeader,
      },
    });
    expect(signOut.statusCode).toBe(200);

    const afterSignOut = await app.inject({
      method: 'GET',
      url: '/api/v1/me',
      headers: { cookie: cookieHeader },
    });
    expect(afterSignOut.statusCode).toBe(401);
  });

  it('allows credentialed CORS preflight from localhost:3000', async () => {
    const res = await app.inject({
      method: 'OPTIONS',
      url: '/api/auth/sign-in/email',
      headers: {
        origin: 'http://localhost:3000',
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'content-type',
      },
    });
    expect(res.statusCode).toBeLessThan(300);
    expect(res.headers['access-control-allow-origin']).toBe('http://localhost:3000');
    expect(res.headers['access-control-allow-credentials']).toBe('true');
  });

  it('ignores spoofed Host header and anchors Better Auth requests to BETTER_AUTH_URL origin', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers: {
        host: 'evil.attacker.example',
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
      },
      payload: {
        email: 'aria@offhour.test',
        password: 'StrongPassword!123',
      },
    });
    expect(res.statusCode).toBe(200);
    assertNoSensitiveKeys(res.json());
    expect(JSON.stringify(res.headers)).not.toContain('evil.attacker.example');
    expect(res.body).not.toContain('evil.attacker.example');

    const cookieHeader = buildCookieHeader(extractSetCookies(res.headers));
    const sessionRes = await app.inject({
      method: 'GET',
      url: '/api/auth/get-session',
      headers: {
        host: 'evil.attacker.example',
        cookie: cookieHeader,
      },
    });
    expect(sessionRes.statusCode).toBe(200);
    assertNoSensitiveKeys(sessionRes.json());
    expect(sessionRes.body).not.toContain('evil.attacker.example');
  });
});
