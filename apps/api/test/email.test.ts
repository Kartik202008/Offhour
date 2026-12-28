import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  isBrevoConfigured,
  isResendConfigured,
  isTransactionalEmailConfigured,
  sendPasswordResetEmail,
  sendVerificationEmail,
  setResetPasswordEmailHook,
  setVerificationEmailHook,
} from '../src/lib/email.js';
import { resetEnvCache, validateEnv } from '../src/lib/env.js';
import { resetAuthCache } from '../src/lib/auth.js';
import { buildApp } from '../src/index.js';

const BASE_ENV = {
  NODE_ENV: 'test',
  DATABASE_URL: 'postgresql://user:pass@localhost:5432/offhour_test',
  API_URL: 'http://localhost:4000',
  WEB_URL: 'http://localhost:3000',
  BETTER_AUTH_URL: 'http://localhost:4000',
  BETTER_AUTH_SECRET: 'test-secret-at-least-32-characters-long',
};

const ENV_KEYS_TO_RESET = [
  'BREVO_API_KEY',
  'BREVO_FROM_EMAIL',
  'BREVO_FROM_NAME',
  'RESEND_API_KEY',
  'EMAIL_FROM',
  'GOOGLE_CLIENT_ID',
  'GOOGLE_CLIENT_SECRET',
];

function applyEnv(overrides: Record<string, string | undefined> = {}) {
  for (const key of ENV_KEYS_TO_RESET) {
    delete process.env[key];
  }
  Object.assign(process.env, BASE_ENV);
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  resetEnvCache();
  resetAuthCache();
}

describe('transactional email service (Brevo + Resend fallback)', () => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    setResetPasswordEmailHook(null);
    setVerificationEmailHook(null);
    applyEnv();
  });

  afterEach(() => {
    setResetPasswordEmailHook(null);
    setVerificationEmailHook(null);
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
    for (const key of Object.keys(process.env)) {
      if (!(key in originalEnv)) delete process.env[key];
    }
    Object.assign(process.env, originalEnv);
    resetEnvCache();
    resetAuthCache();
  });

  it('validates BREVO_* env variables and rejects invalid BREVO_FROM_EMAIL', () => {
    applyEnv({
      BREVO_API_KEY: 'xkeysib-test-key',
      BREVO_FROM_EMAIL: 'no-reply@offhour.test',
      BREVO_FROM_NAME: 'OFFHOUR Atelier',
    });
    expect(() => validateEnv()).not.toThrow();

    applyEnv({
      BREVO_API_KEY: 'xkeysib-test-key',
      BREVO_FROM_EMAIL: 'not-an-email',
    });
    expect(() => validateEnv()).toThrow();
  });

  it('sends password reset email via Brevo HTTP API with custom sender name', async () => {
    applyEnv({
      BREVO_API_KEY: 'xkeysib-test-secret-key',
      BREVO_FROM_EMAIL: 'no-reply@offhour.test',
      BREVO_FROM_NAME: 'OFFHOUR Atelier',
    });

    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ messageId: 'm_1' }), { status: 201 }));
    globalThis.fetch = fetchMock as typeof fetch;

    const result = await sendPasswordResetEmail({
      to: 'customer@example.com',
      name: 'Kartik <Admin>',
      resetUrl: 'https://offhour.test/reset?token=secret-reset-token',
    });

    expect(result).toEqual({ sent: true, provider: 'brevo' });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.brevo.com/v3/smtp/email');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>)['api-key']).toBe('xkeysib-test-secret-key');
    expect((init.headers as Record<string, string>)['Content-Type']).toBe('application/json');

    const body = JSON.parse(String(init.body)) as {
      sender: { email: string; name: string };
      to: Array<{ email: string }>;
      subject: string;
      htmlContent: string;
    };
    expect(body.sender).toEqual({ email: 'no-reply@offhour.test', name: 'OFFHOUR Atelier' });
    expect(body.to).toEqual([{ email: 'customer@example.com' }]);
    expect(body.subject).toBe('Reset your OFFHOUR password');
    expect(body.htmlContent).toContain('https://offhour.test/reset?token=secret-reset-token');
    expect(body.htmlContent).not.toContain('<Admin>');
  });

  it('defaults Brevo sender name to OFFHOUR when BREVO_FROM_NAME is unset', async () => {
    applyEnv({
      BREVO_API_KEY: 'xkeysib-test-key',
      BREVO_FROM_EMAIL: 'no-reply@offhour.test',
    });

    const fetchMock = vi.fn().mockResolvedValue(new Response('{}', { status: 201 }));
    globalThis.fetch = fetchMock as typeof fetch;

    const result = await sendVerificationEmail({
      to: 'member@example.com',
      name: 'Asha',
      verificationUrl: 'https://offhour.test/verify?token=secret-verify-token',
    });

    expect(result).toEqual({ sent: true, provider: 'brevo' });
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(String(init.body)) as {
      sender: { email: string; name: string };
      subject: string;
      htmlContent: string;
    };
    expect(body.sender).toEqual({ email: 'no-reply@offhour.test', name: 'OFFHOUR' });
    expect(body.subject).toBe('Verify your OFFHOUR email address');
    expect(body.htmlContent).toContain('https://offhour.test/verify?token=secret-verify-token');
  });

  it('prefers Brevo when both Brevo and Resend are configured', async () => {
    applyEnv({
      BREVO_API_KEY: 'xkeysib-test-key',
      BREVO_FROM_EMAIL: 'no-reply@offhour.test',
      RESEND_API_KEY: 're_test_key',
      EMAIL_FROM: 'fallback@offhour.test',
    });

    const fetchMock = vi.fn().mockResolvedValue(new Response('{}', { status: 201 }));
    globalThis.fetch = fetchMock as typeof fetch;

    const result = await sendPasswordResetEmail({
      to: 'customer@example.com',
      resetUrl: 'https://offhour.test/reset?token=tok',
    });

    expect(result).toEqual({ sent: true, provider: 'brevo' });
    expect(fetchMock.mock.calls[0]?.[0]).toBe('https://api.brevo.com/v3/smtp/email');
  });

  it('falls back to Resend HTTP API when Brevo is not configured', async () => {
    applyEnv({
      RESEND_API_KEY: 're_test_secret_key',
      EMAIL_FROM: 'OFFHOUR <no-reply@offhour.test>',
    });

    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ id: 'r_1' }), { status: 200 }));
    globalThis.fetch = fetchMock as typeof fetch;

    const result = await sendPasswordResetEmail({
      to: 'customer@example.com',
      name: 'Riya',
      resetUrl: 'https://offhour.test/reset?token=resend-tok',
    });

    expect(result).toEqual({ sent: true, provider: 'resend' });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.resend.com/emails');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer re_test_secret_key');
    const body = JSON.parse(String(init.body)) as { from: string; to: string[]; html: string };
    expect(body.from).toBe('OFFHOUR <no-reply@offhour.test>');
    expect(body.to).toEqual(['customer@example.com']);
    expect(body.html).toContain('https://offhour.test/reset?token=resend-tok');
  });

  it('skips sending safely without logging tokens or URLs when unconfigured', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as typeof fetch;

    const secretUrl = 'https://offhour.test/reset?token=DO_NOT_LOG_THIS_TOKEN';
    const result = await sendPasswordResetEmail({
      to: 'customer@example.com',
      resetUrl: secretUrl,
    });

    expect(result).toEqual({ sent: false, provider: 'unconfigured' });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledTimes(1);
    const logged = String(warnSpy.mock.calls[0]?.[0] ?? '');
    expect(logged).not.toContain('DO_NOT_LOG_THIS_TOKEN');
    expect(logged).not.toContain(secretUrl);
  });

  it('throws sanitized error on Brevo/Resend HTTP failure without leaking secrets or URLs', async () => {
    applyEnv({
      BREVO_API_KEY: 'xkeysib-SUPER-SECRET',
      BREVO_FROM_EMAIL: 'no-reply@offhour.test',
    });

    globalThis.fetch = vi.fn().mockResolvedValue(new Response('Unauthorized', { status: 401 })) as typeof fetch;

    await expect(
      sendPasswordResetEmail({
        to: 'customer@example.com',
        resetUrl: 'https://offhour.test/reset?token=SECRET_RESET_TOKEN',
      })
    ).rejects.toThrowError('Email provider rejected password reset request (401)');

    applyEnv({
      RESEND_API_KEY: 're_SUPER_SECRET',
      EMAIL_FROM: 'no-reply@offhour.test',
    });

    globalThis.fetch = vi.fn().mockResolvedValue(new Response('Bad request', { status: 422 })) as typeof fetch;

    await expect(
      sendVerificationEmail({
        to: 'customer@example.com',
        verificationUrl: 'https://offhour.test/verify?token=SECRET_VERIFY_TOKEN',
      })
    ).rejects.toThrowError('Email provider rejected verification request (422)');
  });

  it('preserves reset and verification test hooks without calling fetch', async () => {
    applyEnv({
      BREVO_API_KEY: 'xkeysib-test-key',
      BREVO_FROM_EMAIL: 'no-reply@offhour.test',
    });
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as typeof fetch;

    const resetCaptured: string[] = [];
    const verifyCaptured: string[] = [];
    setResetPasswordEmailHook(async ({ resetUrl }) => {
      resetCaptured.push(resetUrl);
    });
    setVerificationEmailHook(async ({ verificationUrl }) => {
      verifyCaptured.push(verificationUrl);
    });

    const resetRes = await sendPasswordResetEmail({
      to: 'a@example.com',
      resetUrl: 'https://offhour.test/r/1',
    });
    const verifyRes = await sendVerificationEmail({
      to: 'a@example.com',
      verificationUrl: 'https://offhour.test/v/1',
    });

    expect(resetRes).toEqual({ sent: true, provider: 'hook' });
    expect(verifyRes).toEqual({ sent: true, provider: 'hook' });
    expect(resetCaptured).toEqual(['https://offhour.test/r/1']);
    expect(verifyCaptured).toEqual(['https://offhour.test/v/1']);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reports configuration flags accurately for Brevo, Resend, partial, and unconfigured states', async () => {
    // Unconfigured
    expect(isBrevoConfigured()).toBe(false);
    expect(isResendConfigured()).toBe(false);
    expect(isTransactionalEmailConfigured()).toBe(false);

    // Partial Brevo (missing BREVO_FROM_EMAIL)
    applyEnv({ BREVO_API_KEY: 'xkeysib-only-key' });
    expect(isBrevoConfigured()).toBe(false);
    expect(isTransactionalEmailConfigured()).toBe(false);

    // Full Brevo
    applyEnv({
      BREVO_API_KEY: 'xkeysib-test-key',
      BREVO_FROM_EMAIL: 'no-reply@offhour.test',
    });
    expect(isBrevoConfigured()).toBe(true);
    expect(isResendConfigured()).toBe(false);
    expect(isTransactionalEmailConfigured()).toBe(true);

    const app = buildApp({ rateLimit: { enabled: false } });
    await app.ready();
    try {
      const res = await app.inject({ method: 'GET', url: '/api/auth/providers' });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({
        emailEnabled: true,
        googleEnabled: false,
        passwordResetEnabled: true,
      });
    } finally {
      await app.close();
    }

    // Resend only
    applyEnv({
      RESEND_API_KEY: 're_test_key',
      EMAIL_FROM: 'no-reply@offhour.test',
    });
    expect(isBrevoConfigured()).toBe(false);
    expect(isResendConfigured()).toBe(true);
    expect(isTransactionalEmailConfigured()).toBe(true);

    const app2 = buildApp({ rateLimit: { enabled: false } });
    await app2.ready();
    try {
      const res = await app2.inject({ method: 'GET', url: '/api/auth/providers' });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({
        emailEnabled: true,
        googleEnabled: false,
        passwordResetEnabled: true,
      });
    } finally {
      await app2.close();
    }
  });
});
