import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/index.js';
import { resetEnvCache } from '../src/lib/env.js';
import { ORDER_NOTIFICATION_TIMEOUT_MS } from '../src/lib/email.js';
import { dispatchNotifications } from '../src/lib/jobs.js';
import { REDACT_PATHS } from '../src/lib/logger.js';
import {
  CRON_NOTIFICATION_BATCH_SIZE,
  CRON_NOTIFICATION_BUDGET_MS,
  verifyCronSecretHeader,
} from '../src/routes/internal-jobs.js';
import { cleanupTestDb, prisma } from './setup.js';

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

  it('bounds cron notification dispatch strictly below the 25s worker timeout with safe margin', () => {
    expect(CRON_NOTIFICATION_BATCH_SIZE).toBeGreaterThanOrEqual(1);
    expect(ORDER_NOTIFICATION_TIMEOUT_MS).toBeGreaterThan(0);
    expect(CRON_NOTIFICATION_BATCH_SIZE * ORDER_NOTIFICATION_TIMEOUT_MS).toBeLessThanOrEqual(
      CRON_NOTIFICATION_BUDGET_MS
    );
    expect(CRON_NOTIFICATION_BUDGET_MS).toBeLessThanOrEqual(15_000);
  });

  it('stops sending when budgetMs expires and releases unprocessed locks without marking SENT or burning retries', async () => {
    await cleanupTestDb();
    try {
      const ids: string[] = [];
      for (let i = 0; i < 3; i += 1) {
        const row = await prisma.notificationOutbox.create({
          data: {
            dedupeKey: `cron-budget-${i}`,
            type: 'ORDER_CREATED',
            recipient: `budget-${i}@offhour.test`,
            payload: { orderNumber: `OH-B-${i}` },
          },
        });
        ids.push(row.id);
      }

      let sendCount = 0;
      const slowProvider = {
        name: 'slow-test',
        async send() {
          sendCount += 1;
          await new Promise((r) => setTimeout(r, 60));
          return { providerMessageId: `slow_${sendCount}` };
        },
      };

      const res = await dispatchNotifications({
        provider: slowProvider,
        batchSize: 3,
        budgetMs: 25,
        workerId: 'budget-worker',
      });

      expect(res.claimed).toBe(3);
      expect(res.sent).toBe(1);
      expect(res.retried).toBe(0);
      expect(res.failed).toBe(0);
      expect(sendCount).toBe(1);

      const rows = await prisma.notificationOutbox.findMany({
        where: { id: { in: ids } },
      });
      const sentRows = rows.filter((r) => r.status === 'SENT');
      const pendingRows = rows.filter((r) => r.status === 'PENDING');
      expect(sentRows).toHaveLength(1);
      expect(pendingRows).toHaveLength(2);
      for (const r of pendingRows) {
        expect(r.retryCount).toBe(0);
        expect(r.sentAt).toBeNull();
        expect(r.lockedAt).toBeNull();
        expect(r.lockedBy).toBeNull();
      }
    } finally {
      await cleanupTestDb();
    }
  });

  describe('notification_dispatch retry & failure reporting', () => {
    const runWithProvider = async (
      provider: { name: string; send: () => Promise<{ providerMessageId: string }> }
    ) => {
      process.env.INTERNAL_CRON_SECRET = VALID_SECRET;
      resetEnvCache();
      const app = buildApp({
        internalJobs: {
          notificationProvider: provider,
          jobs: {
            runReservationExpiry: async () => ({ expiredOrders: 0, releasedReservations: 0 }),
            processPendingWebhooks: async () => {},
            reconcileTimeoutRefunds: async () => {},
          },
        },
      });
      await app.ready();
      try {
        return await app.inject({
          method: 'POST',
          url: '/api/v1/internal/jobs/run',
          headers: { 'x-cron-secret': VALID_SECRET },
        });
      } finally {
        await app.close();
      }
    };

    it('reports 207 degraded with safe counts when retried > 0 and sent === 0', async () => {
      await cleanupTestDb();
      try {
        await prisma.notificationOutbox.createMany({
          data: [
            {
              dedupeKey: 'rep-retried-1',
              type: 'ORDER_CREATED',
              recipient: 'private-buyer-1@offhour.test',
              payload: { orderNumber: 'OH-R1' },
              maxRetries: 5,
            },
            {
              dedupeKey: 'rep-retried-2',
              type: 'ORDER_CREATED',
              recipient: 'private-buyer-2@offhour.test',
              payload: { orderNumber: 'OH-R2' },
              maxRetries: 5,
            },
          ],
        });

        const res = await runWithProvider({
          name: 'failing-test',
          async send() {
            throw new Error('SECRET_PROVIDER_BODY_KEY_123');
          },
        });

        expect(res.statusCode).toBe(207);
        expect(res.body).not.toContain('private-buyer');
        expect(res.body).not.toContain('SECRET_PROVIDER_BODY_KEY_123');
        expect(res.body).not.toContain(VALID_SECRET);
        const body = res.json();
        expect(body.ok).toBe(false);
        expect(body.jobs.notification_dispatch.status).toBe('degraded');
        expect(body.jobs.notification_dispatch.counts).toEqual({
          sent: 0,
          retried: 2,
          failed: 0,
        });

        const rows = await prisma.notificationOutbox.findMany();
        expect(rows.every((r) => r.status === 'PENDING' && r.retryCount === 1)).toBe(true);
      } finally {
        await cleanupTestDb();
      }
    });

    it('reports 200 ok with counts when sent > 0 and retried > 0', async () => {
      await cleanupTestDb();
      try {
        await prisma.notificationOutbox.createMany({
          data: [
            {
              dedupeKey: 'rep-mixed-1',
              type: 'ORDER_CREATED',
              recipient: 'mixed-1@offhour.test',
              payload: { orderNumber: 'OH-M1' },
              maxRetries: 5,
            },
            {
              dedupeKey: 'rep-mixed-2',
              type: 'ORDER_CREATED',
              recipient: 'mixed-2@offhour.test',
              payload: { orderNumber: 'OH-M2' },
              maxRetries: 5,
            },
          ],
        });

        let calls = 0;
        const res = await runWithProvider({
          name: 'mixed-test',
          async send() {
            calls += 1;
            if (calls === 1) return { providerMessageId: 'ok_1' };
            throw new Error('Temporary provider blip');
          },
        });

        expect(res.statusCode).toBe(200);
        const body = res.json();
        expect(body.ok).toBe(true);
        expect(body.jobs.notification_dispatch.status).toBe('ok');
        expect(body.jobs.notification_dispatch.counts).toEqual({
          sent: 1,
          retried: 1,
          failed: 0,
        });
      } finally {
        await cleanupTestDb();
      }
    });

    it('preserves 207 error with counts on permanent failures', async () => {
      await cleanupTestDb();
      try {
        await prisma.notificationOutbox.create({
          data: {
            dedupeKey: 'rep-perm-1',
            type: 'ORDER_CREATED',
            recipient: 'perm-1@offhour.test',
            payload: { orderNumber: 'OH-P1' },
            maxRetries: 1,
          },
        });

        const res = await runWithProvider({
          name: 'perm-fail-test',
          async send() {
            throw new Error('Rejected');
          },
        });

        expect(res.statusCode).toBe(207);
        const body = res.json();
        expect(body.ok).toBe(false);
        expect(body.jobs.notification_dispatch.status).toBe('error');
        expect(body.jobs.notification_dispatch.counts).toEqual({
          sent: 0,
          retried: 0,
          failed: 1,
        });
      } finally {
        await cleanupTestDb();
      }
    });

    it('reports 200 ok with zero counts when no notifications are pending', async () => {
      await cleanupTestDb();
      try {
        const res = await runWithProvider({
          name: 'idle-test',
          async send() {
            throw new Error('Should not be called');
          },
        });

        expect(res.statusCode).toBe(200);
        const body = res.json();
        expect(body.ok).toBe(true);
        expect(body.jobs.notification_dispatch.status).toBe('ok');
        expect(body.jobs.notification_dispatch.counts).toEqual({
          sent: 0,
          retried: 0,
          failed: 0,
        });
      } finally {
        await cleanupTestDb();
      }
    });
  });
});
