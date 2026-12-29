import crypto from 'node:crypto';
import { FastifyPluginAsync } from 'fastify';
import { isTransactionalEmailConfigured } from '../lib/email.js';
import { EmailNotificationProvider } from '../lib/email-notifications.js';
import {
  dispatchNotifications,
  processPendingWebhooks,
  reconcileTimeoutRefunds,
  runReservationExpiryJob,
} from '../lib/jobs.js';
import type { NotificationProvider } from '../lib/notifications.js';
import { HttpRazorpayClient, type RazorpayClient } from '../lib/razorpay.js';

import { getEnv } from '../lib/env.js';

export const CRON_NOTIFICATION_BATCH_SIZE = 3;
export const CRON_NOTIFICATION_BUDGET_MS = 12_000;

export interface InternalJobRoutesOptions {
  razorpayClient?: RazorpayClient;
  notificationProvider?: NotificationProvider;
  jobs?: {
    runReservationExpiry?: () => Promise<{ expiredOrders: number; releasedReservations: number }>;
    processPendingWebhooks?: () => Promise<unknown>;
    dispatchNotifications?: () => Promise<unknown>;
    reconcileTimeoutRefunds?: () => Promise<unknown>;
  };
}

function sha256(value: string): Buffer {
  return crypto.createHash('sha256').update(value, 'utf8').digest();
}

export function verifyCronSecretHeader(provided: string | undefined, expected: string): boolean {
  if (!provided || typeof provided !== 'string') return false;
  return crypto.timingSafeEqual(sha256(provided), sha256(expected));
}

function createRazorpayClientIfConfigured(override?: RazorpayClient): RazorpayClient | undefined {
  if (override) return override;
  const env = getEnv();
  if (!env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET) {
    return undefined;
  }
  return new HttpRazorpayClient({
    keyId: env.RAZORPAY_KEY_ID,
    keySecret: env.RAZORPAY_KEY_SECRET,
    webhookSecret: env.RAZORPAY_WEBHOOK_SECRET,
  });
}

export const internalJobRoutes: FastifyPluginAsync<InternalJobRoutesOptions> = async (
  app,
  opts
) => {
  app.post('/jobs/run', async (request, reply) => {
    const env = getEnv();
    const expectedSecret = env.INTERNAL_CRON_SECRET;

    // Fail closed if secret is not configured
    if (!expectedSecret) {
      return reply.status(503).send({
        error: {
          code: 'SERVICE_UNAVAILABLE',
          message: 'Internal cron runner is not configured',
        },
        requestId: request.id,
      });
    }

    const rawHeader = request.headers['x-cron-secret'];
    const provided = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
    if (!verifyCronSecretHeader(provided, expectedSecret)) {
      return reply.status(401).send({
        error: {
          code: 'UNAUTHORIZED',
          message: 'Unauthorized',
        },
        requestId: request.id,
      });
    }

    const results: Record<
      string,
      {
        status: 'ok' | 'degraded' | 'error' | 'skipped';
        durationMs: number;
        counts?: { sent: number; retried: number; failed: number };
      }
    > = {};
    let hadError = false;

    const runStep = async (name: string, fn: () => Promise<unknown>) => {
      const start = Date.now();
      try {
        await fn();
        const durationMs = Date.now() - start;
        results[name] = { status: 'ok', durationMs };
        request.log.info({ requestId: request.id, job: name, status: 'ok', durationMs }, 'Internal job completed');
      } catch (err) {
        hadError = true;
        const durationMs = Date.now() - start;
        results[name] = { status: 'error', durationMs };
        request.log.error(
          {
            requestId: request.id,
            job: name,
            status: 'error',
            durationMs,
            errMessage: err instanceof Error ? err.message : 'Unknown job error',
          },
          'Internal job failed'
        );
      }
    };

    // Execute strictly sequentially for Render Free CPU/RAM safety
    await runStep('reservation_expiry', () =>
      opts.jobs?.runReservationExpiry ? opts.jobs.runReservationExpiry() : runReservationExpiryJob()
    );

    await runStep('webhook_retry', () =>
      opts.jobs?.processPendingWebhooks ? opts.jobs.processPendingWebhooks() : processPendingWebhooks()
    );

    if (opts.jobs?.dispatchNotifications) {
      await runStep('notification_dispatch', () => opts.jobs!.dispatchNotifications!());
    } else if (opts.notificationProvider || isTransactionalEmailConfigured()) {
      const provider = opts.notificationProvider ?? new EmailNotificationProvider();
      const start = Date.now();
      try {
        const res = await dispatchNotifications({
          provider,
          batchSize: CRON_NOTIFICATION_BATCH_SIZE,
          budgetMs: CRON_NOTIFICATION_BUDGET_MS,
          staleLockMs: env.JOB_STALE_LOCK_MS,
          backoffBaseMs: env.JOB_BACKOFF_BASE_MS,
        });
        const durationMs = Date.now() - start;
        const counts = { sent: res.sent, retried: res.retried, failed: res.failed };

        if (res.failed > 0) {
          hadError = true;
          results.notification_dispatch = { status: 'error', durationMs, counts };
          request.log.error(
            { requestId: request.id, job: 'notification_dispatch', status: 'error', durationMs, counts },
            'Internal notification dispatch completed with terminal failures'
          );
        } else if (res.retried > 0 && res.sent === 0) {
          hadError = true;
          results.notification_dispatch = { status: 'degraded', durationMs, counts };
          request.log.warn(
            { requestId: request.id, job: 'notification_dispatch', status: 'degraded', durationMs, counts },
            'Internal notification dispatch degraded: emails retried with zero delivered'
          );
        } else {
          results.notification_dispatch = { status: 'ok', durationMs, counts };
          request.log.info(
            { requestId: request.id, job: 'notification_dispatch', status: 'ok', durationMs, counts },
            'Internal job completed'
          );
        }
      } catch (err) {
        hadError = true;
        const durationMs = Date.now() - start;
        results.notification_dispatch = { status: 'error', durationMs };
        request.log.error(
          {
            requestId: request.id,
            job: 'notification_dispatch',
            status: 'error',
            durationMs,
            errMessage: err instanceof Error ? err.message : 'Unknown job error',
          },
          'Internal job failed'
        );
      }
    } else {
      // Never mark notifications SENT when no real email provider is configured
      results.notification_dispatch = { status: 'skipped', durationMs: 0 };
      request.log.warn(
        { requestId: request.id, job: 'notification_dispatch', status: 'skipped' },
        'Notification dispatch skipped: no transactional email provider configured'
      );
    }

    const razorpayClient = createRazorpayClientIfConfigured(opts.razorpayClient);
    if (opts.jobs?.reconcileTimeoutRefunds) {
      await runStep('refund_timeout_reconcile', () => opts.jobs!.reconcileTimeoutRefunds!());
    } else if (razorpayClient) {
      await runStep('refund_timeout_reconcile', () =>
        reconcileTimeoutRefunds({ razorpayClient })
      );
    } else {
      results.refund_timeout_reconcile = { status: 'skipped', durationMs: 0 };
    }

    return reply.status(hadError ? 207 : 200).send({
      ok: !hadError,
      jobs: results,
      requestId: request.id,
    });
  });
};
