import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/index.js';
import { resetEnvCache } from '../src/lib/env.js';
import { REDACT_PATHS } from '../src/lib/logger.js';
import { verifyCronSecretHeader } from '../src/routes/internal-jobs.js';

const VALID_SECRET = 'c'.repeat(40);

describe('Internal Cron Jobs Endpoint (POST /api/v1/internal/jobs/run)', () => {
  const originalSecret = process.env.INTERNAL_CRON_SECRET;

  afterEach(() => {
    if (originalSecret === undefined) delete process.env.INTERNAL_CRON_SECRET;
    else process.env.INTERNAL_CRON_SECRET = originalSecret;
    resetEnvCache();
  });

  it('includes cron secrets in Pino REDACT_PATHS', () => {
    expect(REDACT_PATHS).toContain('req.headers["x-cron-secret"]');
    expect(REDACT_PATHS).toContain('internalCronSecret');
    expect(REDACT_PATHS).toContain('INTERNAL_CRON_SECRET');
    expect(REDACT_PATHS).toContain('*.internalCronSecret');
  });

  it('verifies cron secrets using equal-length SHA-256 timingSafeEqual', () => {
    expect(verifyCronSecretHeader(VALID_SECRET, VALID_SECRET)).toBe(true);
    expect(verifyCronSecretHeader('wrong', VALID_SECRET)).toBe(false);
    expect(verifyCronSecretHeader(undefined, VALID_SECRET)).toBe(false);
  });

  it('fails closed with 503 when INTERNAL_CRON_SECRET is unset', async () => {
    delete process.env.INTERNAL_CRON_SECRET;
    resetEnvCache();
    const app = buildApp();
    await app.ready();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/internal/jobs/run',
        headers: { 'x-cron-secret': VALID_SECRET },
      });
      expect(res.statusCode).toBe(503);
    } finally {
      await app.close();
    }
  });

  it('rejects missing, wrong, and query-string secrets with 401', async () => {
    process.env.INTERNAL_CRON_SECRET = VALID_SECRET;
    resetEnvCache();
    const app = buildApp();
    await app.ready();
    try {
      const noHeader = await app.inject({ method: 'POST', url: '/api/v1/internal/jobs/run' });
      expect(noHeader.statusCode).toBe(401);

      const badHeader = await app.inject({
        method: 'POST',
        url: '/api/v1/internal/jobs/run',
        headers: { 'x-cron-secret': 'wrong-secret-value' },
      });
      expect(badHeader.statusCode).toBe(401);

      const queryOnly = await app.inject({
        method: 'POST',
        url: `/api/v1/internal/jobs/run?secret=${VALID_SECRET}`,
      });
      expect(queryOnly.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });

  it('runs all 4 jobs sequentially and isolates partial failures without leaking details', async () => {
    process.env.INTERNAL_CRON_SECRET = VALID_SECRET;
    resetEnvCache();

    const order: string[] = [];
    const app = buildApp({
      internalJobs: {
        jobs: {
          runReservationExpiry: async () => {
            order.push('reservation_expiry');
            return { expiredOrders: 0, releasedReservations: 0 };
          },
          processPendingWebhooks: async () => {
            order.push('webhook_retry');
            throw new Error('SECRET_DB_STACK_TRACE');
          },
          dispatchNotifications: async () => {
            order.push('notification_dispatch');
          },
          reconcileTimeoutRefunds: async () => {
            order.push('refund_timeout_reconcile');
          },
        },
      },
    });
    await app.ready();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/internal/jobs/run',
        headers: { 'x-cron-secret': VALID_SECRET },
      });
      expect(res.statusCode).toBe(207);
      expect(order).toEqual([
        'reservation_expiry',
        'webhook_retry',
        'notification_dispatch',
        'refund_timeout_reconcile',
      ]);
      const raw = res.body;
      expect(raw).not.toContain('SECRET_DB_STACK_TRACE');
      expect(raw).not.toContain(VALID_SECRET);
      const body = res.json();
      expect(body.ok).toBe(false);
      expect(body.jobs.reservation_expiry.status).toBe('ok');
      expect(body.jobs.webhook_retry.status).toBe('error');
      expect(body.jobs.notification_dispatch.status).toBe('ok');
      expect(body.jobs.refund_timeout_reconcile.status).toBe('ok');
    } finally {
      await app.close();
    }
  });

  it('enforces dedicated 6 req/min rate limit and handles concurrent requests safely', async () => {
    process.env.INTERNAL_CRON_SECRET = VALID_SECRET;
    resetEnvCache();
    const calls = vi.fn(async () => ({ expiredOrders: 0, releasedReservations: 0 }));

    const app = buildApp({
      rateLimit: { enabled: true, windowMs: 60_000, internalMax: 6 },
      internalJobs: {
        jobs: {
          runReservationExpiry: calls,
          processPendingWebhooks: async () => {},
          dispatchNotifications: async () => {},
          reconcileTimeoutRefunds: async () => {},
        },
      },
    });
    await app.ready();
    try {
      const results = await Promise.all(
        Array.from({ length: 6 }, () =>
          app.inject({
            method: 'POST',
            url: '/api/v1/internal/jobs/run',
            headers: { 'x-cron-secret': VALID_SECRET },
          })
        )
      );
      expect(results.every((r) => r.statusCode === 200)).toBe(true);
      expect(calls).toHaveBeenCalledTimes(6);

      const seventh = await app.inject({
        method: 'POST',
        url: '/api/v1/internal/jobs/run',
        headers: { 'x-cron-secret': VALID_SECRET },
      });
      expect(seventh.statusCode).toBe(429);
    } finally {
      await app.close();
    }
  });
});
