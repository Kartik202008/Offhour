import crypto from 'node:crypto';
import { Prisma } from '@prisma/client';
import { db } from './db.js';
import { getEnv } from './env.js';
import { expireReservations } from '../routes/orders.js';
import {
  NoopNotificationProvider,
  enqueueOrderNotification,
  type NotificationProvider,
} from './notifications.js';
import { revokeUnusedIssuedVoucherForOrder } from './vouchers.js';
import type { RazorpayClient } from './razorpay.js';

const RESERVATION_EXPIRY_ADVISORY_LOCK_ID = 7031001;
const MAX_BACKOFF_MS = 60 * 60 * 1000; // 1 hour cap

export interface JobLogger {
  info(meta: Record<string, unknown>, msg: string): void;
  error(meta: Record<string, unknown>, msg: string): void;
}

const defaultLogger: JobLogger = {
  info(meta, msg) {
    console.log(JSON.stringify({ level: 'info', msg, ...meta }));
  },
  error(meta, msg) {
    console.error(JSON.stringify({ level: 'error', msg, ...meta }));
  },
};

export function computeBackoffMs(retryCount: number, baseMs: number): number {
  const exp = Math.max(0, retryCount - 1);
  return Math.min(MAX_BACKOFF_MS, baseMs * 2 ** exp);
}

/**
 * 1. Reservation expiry sweep guarded by a PostgreSQL transaction-scoped advisory lock
 *    so multiple concurrent workers never duplicate the sweep.
 */
export async function runReservationExpiryJob(): Promise<{
  acquired: boolean;
  expiredCount: number;
  cancelledOrderCount: number;
}> {
  return db.$transaction(
    async (tx) => {
      const lockRows = await tx.$queryRaw<{ locked: boolean }[]>(
        Prisma.sql`SELECT pg_try_advisory_xact_lock(${RESERVATION_EXPIRY_ADVISORY_LOCK_ID}) AS locked`
      );
      if (!lockRows[0]?.locked) {
        return { acquired: false, expiredCount: 0, cancelledOrderCount: 0 };
      }
      const res = await expireReservations(tx);
      return { acquired: true, ...res };
    },
    {
      isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
      maxWait: 5000,
      timeout: 15000,
    }
  );
}

export interface DispatchNotificationsOptions {
  provider: NotificationProvider;
  batchSize?: number;
  workerId?: string;
  staleLockMs?: number;
  backoffBaseMs?: number;
  budgetMs?: number;
}

/**
 * 2. Notification outbox dispatcher using FOR UPDATE SKIP LOCKED.
 *    Zero DB transactions are held open while calling the external NotificationProvider.
 *    Stale `lockedAt` claims are automatically recovered after crashes/restarts.
 */
export async function dispatchNotifications(
  options: DispatchNotificationsOptions
): Promise<{ claimed: number; sent: number; retried: number; failed: number }> {
  const batchSize = options.batchSize ?? 20;
  const workerId = options.workerId ?? `worker-${crypto.randomUUID().slice(0, 8)}`;
  const staleLockMs = options.staleLockMs ?? 120_000;
  const backoffBaseMs = options.backoffBaseMs ?? 1_000;
  const now = new Date();
  const staleCutoff = new Date(now.getTime() - staleLockMs);

  // Phase 1 (short DB tx): claim due rows with FOR UPDATE SKIP LOCKED
  const claimed = await db.$transaction(
    async (tx) => {
      const rows = await tx.$queryRaw<
        Array<{
          id: string;
          dedupeKey: string;
          type: string;
          channel: 'EMAIL' | 'SMS';
          recipient: string;
          payload: Prisma.JsonValue;
          retryCount: number;
          maxRetries: number;
        }>
      >(
        Prisma.sql`
          SELECT "id", "dedupeKey", "type", "channel", "recipient", "payload", "retryCount", "maxRetries"
          FROM "NotificationOutbox"
          WHERE "status" = 'PENDING'
            AND "nextAttemptAt" <= ${now}
            AND ("lockedAt" IS NULL OR "lockedAt" < ${staleCutoff})
          ORDER BY "nextAttemptAt" ASC, "id" ASC
          LIMIT ${batchSize}
          FOR UPDATE SKIP LOCKED
        `
      );

      if (rows.length === 0) return [];

      await tx.notificationOutbox.updateMany({
        where: { id: { in: rows.map((r) => r.id) } },
        data: { lockedAt: now, lockedBy: workerId, updatedAt: now },
      });

      return rows;
    },
    {
      isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
      maxWait: 5000,
      timeout: 10000,
    }
  );

  let sent = 0;
  let retried = 0;
  let failed = 0;
  const deadline =
    options.budgetMs !== undefined ? Date.now() + Math.max(0, options.budgetMs) : undefined;

  // Phase 2 (no DB tx open): send via provider & Phase 3: persist outcome
  for (let i = 0; i < claimed.length; i += 1) {
    if (deadline !== undefined && Date.now() >= deadline) {
      // Release remaining claimed locks cleanly without burning retries or marking SENT
      const remainingIds = claimed.slice(i).map((r) => r.id);
      if (remainingIds.length > 0) {
        await db.notificationOutbox.updateMany({
          where: { id: { in: remainingIds }, status: 'PENDING', lockedBy: workerId },
          data: { lockedAt: null, lockedBy: null },
        });
      }
      break;
    }

    const row = claimed[i]!;
    try {
      await options.provider.send({
        id: row.id,
        dedupeKey: row.dedupeKey,
        type: row.type,
        channel: row.channel,
        recipient: row.recipient,
        payload:
          row.payload && typeof row.payload === 'object' && !Array.isArray(row.payload)
            ? (row.payload as Record<string, unknown>)
            : {},
      });

      await db.notificationOutbox.update({
        where: { id: row.id },
        data: {
          status: 'SENT',
          sentAt: new Date(),
          lastError: null,
          lockedAt: null,
          lockedBy: null,
        },
      });
      sent += 1;
    } catch (err) {
      const nextRetry = row.retryCount + 1;
      const isTerminal = nextRetry >= row.maxRetries;
      const errorMessage = err instanceof Error ? err.message.slice(0, 500) : 'Notification send failed';
      const nextAttemptAt = new Date(Date.now() + computeBackoffMs(nextRetry, backoffBaseMs));

      await db.notificationOutbox.update({
        where: { id: row.id },
        data: {
          retryCount: nextRetry,
          status: isTerminal ? 'FAILED' : 'PENDING',
          nextAttemptAt: isTerminal ? new Date() : nextAttemptAt,
          lastError: errorMessage,
          lockedAt: null,
          lockedBy: null,
        },
      });

      if (isTerminal) {
        failed += 1;
      } else {
        retried += 1;
      }
    }
  }

  return { claimed: claimed.length, sent, retried, failed };
}

export interface ProcessPendingWebhooksOptions {
  batchSize?: number;
}

/**
 * 3. WebhookEvent sweeper using FOR UPDATE SKIP LOCKED.
 *    Never marks recoverable PENDING events FAILED and never mutates retryCount
 *    during passive polling — doing so would block legitimate Razorpay redeliveries.
 *    Only links newly resolvable `providerOrderId` -> `linkedOrderId` for visibility;
 *    actual business processing (capture/refund/stock/events/outbox) executes on
 *    authenticated provider redelivery in webhooks.ts with full HMAC verification.
 */
export async function processPendingWebhooks(
  options: ProcessPendingWebhooksOptions = {}
): Promise<{ checked: number; linked: number; awaitingRedelivery: number }> {
  const batchSize = options.batchSize ?? 20;
  const now = new Date();

  return db.$transaction(
    async (tx) => {
      const rows = await tx.$queryRaw<
        Array<{
          id: string;
          providerOrderId: string | null;
          linkedOrderId: string | null;
        }>
      >(
        Prisma.sql`
          SELECT "id", "providerOrderId", "linkedOrderId"
          FROM "WebhookEvent"
          WHERE "status" = 'PENDING'
          ORDER BY "createdAt" ASC, "id" ASC
          LIMIT ${batchSize}
          FOR UPDATE SKIP LOCKED
        `
      );

      let linked = 0;
      let awaitingRedelivery = 0;

      for (const row of rows) {
        if (!row.linkedOrderId && row.providerOrderId) {
          const payment = await tx.payment.findUnique({
            where: { providerOrderId: row.providerOrderId },
            select: { orderId: true },
          });
          if (payment) {
            await tx.webhookEvent.update({
              where: { id: row.id },
              data: { linkedOrderId: payment.orderId, updatedAt: now },
            });
            linked += 1;
            continue;
          }
        }
        awaitingRedelivery += 1;
      }

      return { checked: rows.length, linked, awaitingRedelivery };
    },
    {
      isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
      maxWait: 5000,
      timeout: 15000,
    }
  );
}

export interface ReconcileTimeoutRefundsOptions {
  razorpayClient: RazorpayClient;
  batchSize?: number;
}

/**
 * 4. Refund timeout reconciliation processor (TEST MODE Razorpay client).
 *    Fetches refunds from provider OUTSIDE any DB transaction, matches strictly by
 *    providerRefundId / notes.offhour_refund_id AND exact integer amount (paise),
 *    then resolves OPEN REFUND_TIMEOUT_RECONCILE records safely in one transaction.
 */
export async function reconcileTimeoutRefunds(
  options: ReconcileTimeoutRefundsOptions
): Promise<{ checked: number; resolvedProcessed: number; resolvedFailed: number; stillOpen: number }> {
  const batchSize = options.batchSize ?? 10;

  // Phase 1 (short read): discover OPEN REFUND_TIMEOUT_RECONCILE records
  const openRecons = await db.paymentReconciliation.findMany({
    where: {
      reason: 'REFUND_TIMEOUT_RECONCILE',
      status: 'OPEN',
      providerPaymentId: { not: null },
      paymentId: { not: null },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: batchSize,
  });

  let resolvedProcessed = 0;
  let resolvedFailed = 0;
  let stillOpen = 0;

  for (const recon of openRecons) {
    // Phase 2 (no DB tx open): fetch provider refunds for payment
    let providerRefunds;
    try {
      providerRefunds = await options.razorpayClient.fetchRefundsForPayment(recon.providerPaymentId!);
    } catch {
      stillOpen += 1;
      continue;
    }

    // Phase 3 (short DB tx): lock Order -> Payment -> Refund -> PaymentReconciliation
    const outcome = await db.$transaction(
      async (tx) => {
        const now = new Date();
        await tx.$queryRaw(
          Prisma.sql`SELECT "id" FROM "Order" WHERE "id" = ${recon.orderId} FOR UPDATE`
        );
        await tx.$queryRaw(
          Prisma.sql`SELECT "id" FROM "Payment" WHERE "id" = ${recon.paymentId!} FOR UPDATE`
        );
        await tx.$queryRaw(
          Prisma.sql`SELECT "id" FROM "Refund" WHERE "paymentId" = ${recon.paymentId!} ORDER BY "id" ASC FOR UPDATE`
        );
        await tx.$queryRaw(
          Prisma.sql`SELECT "id" FROM "PaymentReconciliation" WHERE "id" = ${recon.id} FOR UPDATE`
        );

        const currentRecon = await tx.paymentReconciliation.findUnique({ where: { id: recon.id } });
        if (!currentRecon || currentRecon.status === 'RESOLVED') {
          return 'already_resolved' as const;
        }

        const pendingRefund = await tx.refund.findFirst({
          where: {
            paymentId: recon.paymentId!,
            status: 'PENDING',
            amount: recon.amount,
          },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        });
        if (!pendingRefund) {
          return 'still_open' as const;
        }

        // Strict match by providerRefundId OR notes.offhour_refund_id AND exact integer amount
        const matched = providerRefunds.find(
          (pr) =>
            pr.amount === pendingRefund.amount &&
            ((pendingRefund.providerRefundId && pr.id === pendingRefund.providerRefundId) ||
              pr.notes?.offhour_refund_id === pendingRefund.id)
        );

        if (!matched || matched.status === 'pending') {
          return 'still_open' as const;
        }

        if (matched.status === 'failed') {
          await tx.refund.update({
            where: { id: pendingRefund.id },
            data: {
              providerRefundId: pendingRefund.providerRefundId ?? matched.id,
              status: 'FAILED',
              error: 'Confirmed failed during timeout reconciliation',
            },
          });
          await tx.paymentReconciliation.update({
            where: { id: recon.id },
            data: {
              status: 'RESOLVED',
              resolution: `Reconciled as FAILED at provider (${matched.id})`,
              resolvedAt: now,
            },
          });
          return 'failed' as const;
        }

        // matched.status === 'processed'
        await tx.refund.update({
          where: { id: pendingRefund.id },
          data: {
            providerRefundId: pendingRefund.providerRefundId ?? matched.id,
            status: 'SUCCESS',
            error: null,
          },
        });
        // Option A: any confirmed partial or full refund revokes the entire unused reward voucher
        await revokeUnusedIssuedVoucherForOrder(tx, recon.orderId);
        await tx.paymentReconciliation.update({
          where: { id: recon.id },
          data: {
            status: 'RESOLVED',
            resolution: `Confirmed processed via timeout reconciliation (${matched.id})`,
            resolvedAt: now,
          },
        });

        const orderRow = await tx.order.findUniqueOrThrow({ where: { id: recon.orderId } });
        await tx.orderEvent.create({
          data: {
            orderId: recon.orderId,
            actorType: 'SYSTEM',
            eventType: 'RECONCILIATION_RESOLVED',
            fromStatus: orderRow.status,
            toStatus: orderRow.status,
            reason: `Confirmed processed via timeout reconciliation (${matched.id})`,
            metadata: {
              reconciliationId: recon.id,
              refundId: pendingRefund.id,
              providerRefundId: matched.id,
              originalReason: 'REFUND_TIMEOUT_RECONCILE',
            },
          },
        });

        const allRefunds = await tx.refund.findMany({ where: { paymentId: recon.paymentId! } });
        const confirmedTotal = allRefunds
          .filter((r) => r.status === 'SUCCESS')
          .reduce((sum, r) => sum + r.amount, 0);

        const paymentRow = await tx.payment.findUniqueOrThrow({ where: { id: recon.paymentId! } });
        if (confirmedTotal >= paymentRow.amount && paymentRow.status === 'SUCCESS') {
          await tx.payment.update({
            where: { id: paymentRow.id },
            data: { status: 'REFUNDED', updatedAt: now },
          });
          const nextOrderStatus = orderRow.status !== 'CANCELLED' ? 'REFUNDED' : orderRow.status;
          await tx.order.update({
            where: { id: orderRow.id },
            data: {
              paymentStatus: 'REFUNDED',
              ...(orderRow.status !== 'CANCELLED' ? { status: 'REFUNDED' } : {}),
              updatedAt: now,
            },
          });
          await tx.orderEvent.create({
            data: {
              orderId: orderRow.id,
              actorType: 'SYSTEM',
              eventType: 'REFUND_CONFIRMED',
              fromStatus: orderRow.status,
              toStatus: nextOrderStatus,
              metadata: {
                refundId: pendingRefund.id,
                providerRefundId: matched.id,
                amount: pendingRefund.amount,
              },
            },
          });
          await enqueueOrderNotification(tx, {
            orderId: orderRow.id,
            userId: orderRow.userId,
            type: 'REFUND_CONFIRMED',
            dedupeKey: `refund_confirmed:${pendingRefund.id}`,
            payload: {
              orderNumber: orderRow.orderNumber,
              amount: pendingRefund.amount,
              currency: orderRow.currency,
              status: nextOrderStatus,
            },
          });
        }

        return 'processed' as const;
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
        maxWait: 5000,
        timeout: 15000,
      }
    );

    if (outcome === 'processed') resolvedProcessed += 1;
    else if (outcome === 'failed') resolvedFailed += 1;
    else if (outcome === 'still_open') stillOpen += 1;
  }

  return { checked: openRecons.length, resolvedProcessed, resolvedFailed, stillOpen };
}

export interface JobRunnerOptions {
  notificationProvider?: NotificationProvider;
  razorpayClient?: RazorpayClient;
  logger?: JobLogger;
  workerId?: string;
  unrefTimers?: boolean;
}

/**
 * Persistent, restart-safe background job runner.
 * - Prevents accidental double-start.
 * - Prevents overlapping executions of the same job.
 * - Never crashes the process if a job tick fails.
 * - Supports graceful stop() that waits for all in-flight tasks.
 */
export class JobRunner {
  private readonly notificationProvider: NotificationProvider;
  private readonly razorpayClient?: RazorpayClient;
  private readonly logger: JobLogger;
  private readonly workerId: string;
  private readonly unrefTimers: boolean;

  private started = false;
  private timers: NodeJS.Timeout[] = [];
  private readonly inFlight = new Set<string>();
  private readonly activePromises = new Set<Promise<void>>();

  constructor(options: JobRunnerOptions = {}) {
    this.notificationProvider = options.notificationProvider ?? new NoopNotificationProvider();
    this.razorpayClient = options.razorpayClient;
    this.logger = options.logger ?? defaultLogger;
    this.workerId = options.workerId ?? `offhour-worker-${crypto.randomUUID().slice(0, 8)}`;
    this.unrefTimers = options.unrefTimers ?? true;
  }

  isRunning(): boolean {
    return this.started;
  }

  private schedule(jobName: string, intervalMs: number, fn: () => Promise<unknown>): void {
    const tick = () => {
      if (!this.started || this.inFlight.has(jobName)) return;
      this.inFlight.add(jobName);
      const p = (async () => {
        try {
          const result = await fn();
          this.logger.info({ job: jobName, workerId: this.workerId, result }, 'job completed');
        } catch (err) {
          this.logger.error(
            {
              job: jobName,
              workerId: this.workerId,
              error: err instanceof Error ? err.message : 'Unknown job error',
            },
            'job failed'
          );
        } finally {
          this.inFlight.delete(jobName);
        }
      })();
      this.activePromises.add(p);
      void p.finally(() => this.activePromises.delete(p));
    };

    const timer = setInterval(tick, intervalMs);
    if (this.unrefTimers) {
      timer.unref?.();
    }
    this.timers.push(timer);
  }

  start(): void {
    if (this.started) return;
    this.started = true;

    const env = getEnv();
    this.logger.info({ workerId: this.workerId }, 'starting background job runner');

    this.schedule('reservation_expiry', env.JOB_RESERVATION_EXPIRY_MS, () =>
      runReservationExpiryJob()
    );
    this.schedule('notification_dispatch', env.JOB_NOTIFICATION_DISPATCH_MS, () =>
      dispatchNotifications({
        provider: this.notificationProvider,
        workerId: this.workerId,
        staleLockMs: env.JOB_STALE_LOCK_MS,
        backoffBaseMs: env.JOB_BACKOFF_BASE_MS,
      })
    );
    this.schedule('webhook_retry', env.JOB_WEBHOOK_RETRY_MS, () => processPendingWebhooks());

    if (this.razorpayClient) {
      const client = this.razorpayClient;
      this.schedule('refund_timeout_reconcile', env.JOB_REFUND_RECONCILE_MS, () =>
        reconcileTimeoutRefunds({ razorpayClient: client })
      );
    }
  }

  async stop(): Promise<void> {
    if (!this.started) return;
    this.started = false;
    for (const timer of this.timers) {
      clearInterval(timer);
    }
    this.timers = [];
    await Promise.allSettled(Array.from(this.activePromises));
    this.logger.info({ workerId: this.workerId }, 'background job runner stopped cleanly');
  }
}
