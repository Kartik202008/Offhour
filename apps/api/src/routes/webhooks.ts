import crypto from 'node:crypto';
import { FastifyPluginAsync } from 'fastify';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { ErrorCode } from '@offhour/shared';
import { db } from '../lib/db.js';
import { getEnv } from '../lib/env.js';
import { enqueueOrderNotification } from '../lib/notifications.js';
import {
  issueRewardVoucherForOrder,
  revokeUnusedIssuedVoucherForOrder,
} from '../lib/vouchers.js';
import { HttpRazorpayClient, type RazorpayClient } from '../lib/razorpay.js';

const MAX_TX_RETRIES = 4;

const RazorpayWebhookEnvelopeSchema = z.object({
  event: z.string().min(1),
  created_at: z.number().int().optional(),
  payload: z
    .object({
      payment: z
        .object({
          entity: z
            .object({
              id: z.string().min(1),
              order_id: z.string().min(1).optional(),
              amount: z.number().int().nonnegative().optional(),
              currency: z.string().min(1).optional(),
              status: z.string().optional(),
              error_description: z.string().nullable().optional(),
            })
            .passthrough(),
        })
        .optional(),
      refund: z
        .object({
          entity: z
            .object({
              id: z.string().min(1),
              payment_id: z.string().min(1),
              amount: z.number().int().nonnegative().optional(),
              currency: z.string().min(1).optional(),
              status: z.string().optional(),
              notes: z.record(z.string()).optional(),
            })
            .passthrough(),
        })
        .optional(),
    })
    .passthrough()
    .optional(),
});

function isRetryableWebhookConflict(err: unknown): boolean {
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2034') return true;
    const metaCode = typeof err.meta?.code === 'string' ? err.meta.code : '';
    if (metaCode === '40P01' || metaCode === '40001') return true;
  }
  const msg = err instanceof Error ? err.message : '';
  return /\b(40P01|40001|deadlock detected)\b/i.test(msg);
}

async function runWebhookTx<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  let attempt = 0;
  for (;;) {
    try {
      return await db.$transaction(fn, {
        isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
        maxWait: 5000,
        timeout: 15000,
      });
    } catch (err) {
      attempt += 1;
      if (isRetryableWebhookConflict(err) && attempt < MAX_TX_RETRIES) {
        await new Promise((r) => setTimeout(r, 15 * attempt + Math.floor(Math.random() * 25)));
        continue;
      }
      throw err;
    }
  }
}

function resolveDefaultRazorpayClient(): RazorpayClient | null {
  const env = getEnv();
  if (!env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET) {
    return null;
  }
  return new HttpRazorpayClient({
    keyId: env.RAZORPAY_KEY_ID,
    keySecret: env.RAZORPAY_KEY_SECRET,
    webhookSecret: env.RAZORPAY_WEBHOOK_SECRET,
  });
}

function sha256Hex(input: Buffer | string): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

async function ensureOpenReconciliation(
  tx: Prisma.TransactionClient,
  data: {
    orderId: string;
    paymentId: string | null;
    providerOrderId: string | null;
    providerPaymentId: string | null;
    amount: number;
    reason: string;
  }
): Promise<void> {
  const existing = await tx.paymentReconciliation.findFirst({
    where: {
      orderId: data.orderId,
      paymentId: data.paymentId,
      providerPaymentId: data.providerPaymentId,
      reason: data.reason,
      status: 'OPEN',
    },
    select: { id: true },
  });
  if (existing) return;

  await tx.paymentReconciliation.create({
    data: {
      orderId: data.orderId,
      paymentId: data.paymentId,
      providerOrderId: data.providerOrderId,
      providerPaymentId: data.providerPaymentId,
      amount: data.amount,
      reason: data.reason,
      status: 'OPEN',
    },
  });
}

export interface WebhookRoutesOptions {
  razorpayClient?: RazorpayClient;
}

export const webhookRoutes: FastifyPluginAsync<WebhookRoutesOptions> = async (
  fastify,
  options
) => {
  // Plugin-scoped raw-body parser strictly for HMAC-SHA256 verification on exact bytes
  fastify.addContentTypeParser(
    'application/json',
    { parseAs: 'buffer' },
    (_req, body, done) => {
      done(null, body);
    }
  );

  const getClient = (): RazorpayClient | null =>
    options.razorpayClient ?? resolveDefaultRazorpayClient();

  fastify.post('/razorpay', async (request, reply) => {
    const client = getClient();
    if (!client) {
      return reply.status(503).send({
        error: {
          code: ErrorCode.INTERNAL,
          message: 'Webhook handler is not configured in this environment',
        },
        requestId: request.id,
      });
    }

    // Strictly require raw Buffer body — never re-stringify request.body for HMAC verification
    if (!Buffer.isBuffer(request.body)) {
      return reply.status(415).send({
        error: {
          code: ErrorCode.VALIDATION_ERROR,
          message: 'Unsupported Media Type: expected raw application/json body',
        },
        requestId: request.id,
      });
    }
    const rawBody = request.body;

    const signatureHeader = request.headers['x-razorpay-signature'];
    const signature = typeof signatureHeader === 'string' ? signatureHeader : '';

    if (!signature || !client.verifyWebhookSignature(rawBody, signature)) {
      return reply.status(401).send({
        error: {
          code: ErrorCode.UNAUTHORIZED,
          message: 'Invalid webhook signature',
        },
        requestId: request.id,
      });
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawBody.toString('utf8'));
    } catch {
      return reply.status(400).send({
        error: {
          code: ErrorCode.VALIDATION_ERROR,
          message: 'Malformed webhook JSON payload',
        },
        requestId: request.id,
      });
    }

    const parsed = RazorpayWebhookEnvelopeSchema.safeParse(parsedJson);
    if (!parsed.success) {
      return reply.status(400).send({
        error: {
          code: ErrorCode.VALIDATION_ERROR,
          message: 'Invalid webhook payload schema',
        },
        requestId: request.id,
      });
    }

    const envelope = parsed.data;
    const payloadHash = sha256Hex(rawBody);
    const eventIdHeader = request.headers['x-razorpay-event-id'];
    const eventId =
      typeof eventIdHeader === 'string' && eventIdHeader.trim().length > 0
        ? eventIdHeader.trim()
        : payloadHash;

    const paymentEntity = envelope.payload?.payment?.entity;
    const refundEntity = envelope.payload?.refund?.entity;
    const providerOrderId = paymentEntity?.order_id ?? null;
    const providerPaymentId = paymentEntity?.id ?? refundEntity?.payment_id ?? null;
    const eventAmount = paymentEntity?.amount ?? refundEntity?.amount ?? null;
    const eventCurrency = paymentEntity?.currency ?? refundEntity?.currency ?? null;
    const eventTime = envelope.created_at ? new Date(envelope.created_at * 1000) : null;
    const eventType = envelope.event;

    // Step 1: Durable WebhookEvent inbox insert / dedupe check
    let inboxEvent = await db.webhookEvent.findUnique({ where: { eventId } });
    if (!inboxEvent) {
      try {
        inboxEvent = await db.webhookEvent.create({
          data: {
            provider: 'razorpay',
            eventId,
            eventType,
            amount: eventAmount,
            currency: eventCurrency,
            eventTime,
            providerOrderId,
            providerPaymentId,
            payloadHash,
            status: 'PENDING',
          },
        });
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
          inboxEvent = await db.webhookEvent.findUnique({ where: { eventId } });
        } else {
          throw err;
        }
      }
    }

    if (!inboxEvent) {
      return reply.status(503).send({
        error: { code: ErrorCode.INTERNAL, message: 'Unable to persist webhook event' },
        requestId: request.id,
      });
    }

    if (inboxEvent.status === 'PROCESSED' || inboxEvent.status === 'SKIPPED') {
      return reply.status(200).send({ status: 'duplicate', eventId });
    }

    if (inboxEvent.status === 'FAILED') {
      return reply.status(200).send({ status: 'failed_terminal', eventId });
    }

    const isPaymentEvent =
      eventType === 'payment.authorized' ||
      eventType === 'payment.captured' ||
      eventType === 'payment.failed';
    const isRefundEvent =
      eventType === 'refund.created' ||
      eventType === 'refund.processed' ||
      eventType === 'refund.failed';

    // Unsupported events are persisted cleanly as SKIPPED
    if (!isPaymentEvent && !isRefundEvent) {
      await db.webhookEvent.update({
        where: { id: inboxEvent.id },
        data: { status: 'SKIPPED', processedAt: new Date() },
      });
      return reply.status(200).send({ status: 'skipped', eventId });
    }

    if (isPaymentEvent && (!providerOrderId || !providerPaymentId)) {
      await db.webhookEvent.update({
        where: { id: inboxEvent.id },
        data: {
          status: 'FAILED',
          error: 'Missing provider order_id or payment id',
          processedAt: new Date(),
        },
      });
      return reply.status(200).send({ status: 'failed', eventId });
    }

    if (isRefundEvent && !refundEntity) {
      await db.webhookEvent.update({
        where: { id: inboxEvent.id },
        data: {
          status: 'FAILED',
          error: 'Missing refund entity in webhook payload',
          processedAt: new Date(),
        },
      });
      return reply.status(200).send({ status: 'failed', eventId });
    }

    // Handle refund webhooks (refund.created, refund.processed, refund.failed)
    if (isRefundEvent && refundEntity) {
      const outcome = await runWebhookTx(async (tx) => {
        const now = new Date();
        await tx.$queryRaw(
          Prisma.sql`SELECT "id" FROM "WebhookEvent" WHERE "id" = ${inboxEvent!.id} FOR UPDATE`
        );
        const currentEvent = await tx.webhookEvent.findUnique({ where: { id: inboxEvent!.id } });
        if (
          !currentEvent ||
          currentEvent.status === 'PROCESSED' ||
          currentEvent.status === 'SKIPPED'
        ) {
          return { kind: 'duplicate' as const };
        }

        const noteRefundId = refundEntity.notes?.offhour_refund_id;
        let refundLookup = await tx.refund.findUnique({
          where: { providerRefundId: refundEntity.id },
          include: { payment: { select: { id: true, orderId: true } } },
        });
        if (!refundLookup && noteRefundId) {
          refundLookup = await tx.refund.findUnique({
            where: { id: noteRefundId },
            include: { payment: { select: { id: true, orderId: true } } },
          });
        }

        if (!refundLookup) {
          const nextRetry = currentEvent.retryCount + 1;
          const terminal = nextRetry >= currentEvent.maxRetries;
          await tx.webhookEvent.update({
            where: { id: currentEvent.id },
            data: {
              retryCount: nextRetry,
              status: terminal ? 'FAILED' : 'PENDING',
              error: 'Refund record not found yet',
              ...(terminal ? { processedAt: now } : {}),
            },
          });
          return { kind: terminal ? ('unknown_terminal' as const) : ('early_retry' as const) };
        }

        // Global lock order: Order -> Payment -> Refund
        await tx.$queryRaw(
          Prisma.sql`SELECT "id" FROM "Order" WHERE "id" = ${refundLookup.payment.orderId} FOR UPDATE`
        );
        await tx.$queryRaw(
          Prisma.sql`SELECT "id" FROM "Payment" WHERE "id" = ${refundLookup.payment.id} FOR UPDATE`
        );
        await tx.$queryRaw(
          Prisma.sql`SELECT "id" FROM "Refund" WHERE "paymentId" = ${refundLookup.payment.id} ORDER BY "id" ASC FOR UPDATE`
        );

        const refund = await tx.refund.findUniqueOrThrow({ where: { id: refundLookup.id } });
        await tx.webhookEvent.update({
          where: { id: currentEvent.id },
          data: { linkedOrderId: refundLookup.payment.orderId },
        });

        // Duplicate/monotonic guard: never regress SUCCESS
        if (refund.status === 'SUCCESS') {
          await tx.webhookEvent.update({
            where: { id: currentEvent.id },
            data: { status: 'PROCESSED', processedAt: now },
          });
          return { kind: 'duplicate' as const };
        }

        if (eventType === 'refund.created') {
          if (!refund.providerRefundId) {
            await tx.refund.update({
              where: { id: refund.id },
              data: { providerRefundId: refundEntity.id },
            });
          }
          await tx.webhookEvent.update({
            where: { id: currentEvent.id },
            data: { status: 'PROCESSED', processedAt: now },
          });
          return { kind: 'refund_created' as const };
        }

        if (eventType === 'refund.failed') {
          if (refund.status === 'PENDING') {
            await tx.refund.update({
              where: { id: refund.id },
              data: {
                providerRefundId: refund.providerRefundId ?? refundEntity.id,
                status: 'FAILED',
                error: 'Refund failed at provider',
              },
            });
          }
          await tx.webhookEvent.update({
            where: { id: currentEvent.id },
            data: { status: 'PROCESSED', processedAt: now },
          });
          return { kind: 'refund_failed' as const };
        }

        // refund.processed — provider explicitly confirmed refund!
        await tx.refund.update({
          where: { id: refund.id },
          data: {
            providerRefundId: refund.providerRefundId ?? refundEntity.id,
            status: 'SUCCESS',
            error: null,
          },
        });
        // Option A: any confirmed partial or full refund revokes the entire unused reward voucher
        await revokeUnusedIssuedVoucherForOrder(tx, refundLookup.payment.orderId);

        // Resolve any open timeout reconciliation for this payment
        const resolvedRecons = await tx.paymentReconciliation.updateMany({
          where: {
            orderId: refundLookup.payment.orderId,
            paymentId: refundLookup.payment.id,
            reason: 'REFUND_TIMEOUT_RECONCILE',
            status: 'OPEN',
          },
          data: {
            status: 'RESOLVED',
            resolution: `Confirmed via refund.processed webhook (${refundEntity.id})`,
            resolvedAt: now,
          },
        });

        const orderRow = await tx.order.findUniqueOrThrow({
          where: { id: refundLookup.payment.orderId },
        });

        if (resolvedRecons.count > 0) {
          await tx.orderEvent.create({
            data: {
              orderId: orderRow.id,
              actorType: 'WEBHOOK',
              eventType: 'RECONCILIATION_RESOLVED',
              fromStatus: orderRow.status,
              toStatus: orderRow.status,
              reason: `Confirmed via refund.processed webhook (${refundEntity.id})`,
              metadata: {
                refundId: refund.id,
                providerRefundId: refund.providerRefundId ?? refundEntity.id,
                originalReason: 'REFUND_TIMEOUT_RECONCILE',
                resolvedCount: resolvedRecons.count,
              },
            },
          });
        }

        const allRefunds = await tx.refund.findMany({
          where: { paymentId: refundLookup.payment.id },
        });
        const confirmedTotal = allRefunds
          .filter((r) => r.status === 'SUCCESS')
          .reduce((sum, r) => sum + r.amount, 0);

        const paymentRow = await tx.payment.findUniqueOrThrow({
          where: { id: refundLookup.payment.id },
        });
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
              // Never overwrite CANCELLED status
              ...(orderRow.status !== 'CANCELLED' ? { status: 'REFUNDED' } : {}),
              updatedAt: now,
            },
          });
          await tx.orderEvent.create({
            data: {
              orderId: orderRow.id,
              actorType: 'WEBHOOK',
              eventType: 'REFUND_CONFIRMED',
              fromStatus: orderRow.status,
              toStatus: nextOrderStatus,
              metadata: {
                refundId: refund.id,
                providerRefundId: refund.providerRefundId ?? refundEntity.id,
                amount: refund.amount,
              },
            },
          });
          await enqueueOrderNotification(tx, {
            orderId: orderRow.id,
            userId: orderRow.userId,
            type: 'REFUND_CONFIRMED',
            dedupeKey: `refund_confirmed:${refund.id}`,
            payload: {
              orderNumber: orderRow.orderNumber,
              amount: refund.amount,
              currency: orderRow.currency,
              status: nextOrderStatus,
            },
          });
        }

        await tx.webhookEvent.update({
          where: { id: currentEvent.id },
          data: { status: 'PROCESSED', processedAt: now },
        });
        return { kind: 'refund_processed' as const };
      });

      if (outcome.kind === 'early_retry') {
        return reply.status(503).send({
          error: {
            code: ErrorCode.INTERNAL,
            message: 'Refund record not ready yet; retry later',
          },
          requestId: request.id,
        });
      }

      return reply.status(200).send({
        status: outcome.kind,
        eventId,
      });
    }

    // Step 2: Process event inside a single transaction using GLOBAL lock ordering:
    //   ProductVariant (asc id) -> Order (asc id) -> Payment (asc id) -> InventoryReservation (asc id)
    const outcome = await runWebhookTx(async (tx) => {
      const now = new Date();

      // Lock WebhookEvent row FIRST before reading/updating retryCount (prevents lost updates)
      await tx.$queryRaw(
        Prisma.sql`SELECT "id" FROM "WebhookEvent" WHERE "id" = ${inboxEvent!.id} FOR UPDATE`
      );

      const currentEvent = await tx.webhookEvent.findUnique({ where: { id: inboxEvent!.id } });
      if (
        !currentEvent ||
        currentEvent.status === 'PROCESSED' ||
        currentEvent.status === 'SKIPPED'
      ) {
        return { kind: 'duplicate' as const };
      }

      // Discover payment/order (unlocked read purely to determine lock set)
      const paymentLookup = await tx.payment.findUnique({
        where: { providerOrderId: providerOrderId! },
        select: { id: true, orderId: true },
      });

      if (!paymentLookup) {
        const nextRetryCount = currentEvent.retryCount + 1;
        const terminal = nextRetryCount >= currentEvent.maxRetries;
        await tx.webhookEvent.update({
          where: { id: currentEvent.id },
          data: {
            retryCount: nextRetryCount,
            status: terminal ? 'FAILED' : 'PENDING',
            error: 'Payment order not found yet',
            ...(terminal ? { processedAt: now } : {}),
          },
        });
        return { kind: terminal ? ('unknown_terminal' as const) : ('early_retry' as const) };
      }

      // Discover variant IDs for global lock ordering (ProductVariant MUST be locked before Order!)
      const resVariants = await tx.inventoryReservation.findMany({
        where: { orderId: paymentLookup.orderId },
        select: { variantId: true },
      });
      const itemVariants = await tx.orderItem.findMany({
        where: { orderId: paymentLookup.orderId },
        select: { variantId: true },
      });
      const variantIds = [
        ...new Set([
          ...resVariants.map((r) => r.variantId),
          ...itemVariants.map((i) => i.variantId),
        ]),
      ].sort();

      // 1. Lock ProductVariant rows (ascending id)
      if (variantIds.length > 0) {
        await tx.$queryRaw(
          Prisma.sql`SELECT "id", "stock" FROM "ProductVariant" WHERE "id" IN (${Prisma.join(variantIds)}) ORDER BY "id" ASC FOR UPDATE`
        );
      }

      // 2. Lock Order row
      await tx.$queryRaw(
        Prisma.sql`SELECT "id" FROM "Order" WHERE "id" = ${paymentLookup.orderId} FOR UPDATE`
      );

      // 3. Lock all Payment rows for this Order (ascending id)
      await tx.$queryRaw(
        Prisma.sql`SELECT "id" FROM "Payment" WHERE "orderId" = ${paymentLookup.orderId} ORDER BY "id" ASC FOR UPDATE`
      );

      // 4. Lock all InventoryReservation rows for this Order (ascending id)
      await tx.$queryRaw(
        Prisma.sql`SELECT "id" FROM "InventoryReservation" WHERE "orderId" = ${paymentLookup.orderId} ORDER BY "id" ASC FOR UPDATE`
      );

      const order = await tx.order.findUniqueOrThrow({ where: { id: paymentLookup.orderId } });
      const allPayments = await tx.payment.findMany({
        where: { orderId: order.id },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });
      const payment = allPayments.find((p) => p.id === paymentLookup.id)!;

      // Always link event to order
      await tx.webhookEvent.update({
        where: { id: currentEvent.id },
        data: { linkedOrderId: order.id },
      });

      // Handle payment.authorized (NEVER consume inventory or mark SUCCESS)
      if (eventType === 'payment.authorized') {
        if (!payment.providerPaymentId) {
          await tx.payment.update({
            where: { id: payment.id },
            data: { providerPaymentId },
          });
        }
        await tx.webhookEvent.update({
          where: { id: currentEvent.id },
          data: { status: 'PROCESSED', processedAt: now },
        });
        return { kind: 'authorized' as const };
      }

      // Handle payment.failed (strictly monotonic — never regress SUCCESS/REFUNDED)
      if (eventType === 'payment.failed') {
        if (payment.status === 'PENDING') {
          await tx.payment.update({
            where: { id: payment.id },
            data: {
              status: 'FAILED',
              ...(payment.providerPaymentId ? {} : { providerPaymentId }),
            },
          });
          const hasSuccess = allPayments.some((p) => p.status === 'SUCCESS');
          if (!hasSuccess && order.paymentStatus === 'PENDING') {
            await tx.order.update({
              where: { id: order.id },
              data: { paymentStatus: 'FAILED', updatedAt: now },
            });
          }
        }
        await tx.webhookEvent.update({
          where: { id: currentEvent.id },
          data: { status: 'PROCESSED', processedAt: now },
        });
        return { kind: 'failed_recorded' as const };
      }

      // ========== payment.captured ==========

      // Verify provider payment ID consistency
      if (payment.providerPaymentId && payment.providerPaymentId !== providerPaymentId!) {
        await ensureOpenReconciliation(tx, {
          orderId: order.id,
          paymentId: payment.id,
          providerOrderId,
          providerPaymentId,
          amount: eventAmount ?? payment.amount,
          reason: 'PROVIDER_PAYMENT_ID_MISMATCH',
        });
        await tx.webhookEvent.update({
          where: { id: currentEvent.id },
          data: {
            status: 'PROCESSED',
            error: 'providerPaymentId mismatch',
            processedAt: now,
          },
        });
        return { kind: 'reconciliation_opened' as const };
      }

      // Verify exact integer amount (paise) and currency
      if (
        eventAmount === null ||
        eventAmount !== payment.amount ||
        payment.amount !== order.totalAmount ||
        eventCurrency !== payment.currency ||
        eventCurrency !== order.currency
      ) {
        await ensureOpenReconciliation(tx, {
          orderId: order.id,
          paymentId: payment.id,
          providerOrderId,
          providerPaymentId,
          amount: eventAmount ?? payment.amount,
          reason: 'AMOUNT_OR_CURRENCY_MISMATCH',
        });
        await tx.webhookEvent.update({
          where: { id: currentEvent.id },
          data: {
            status: 'PROCESSED',
            error: 'Amount or currency mismatch',
            processedAt: now,
          },
        });
        return { kind: 'reconciliation_opened' as const };
      }

      // Idempotent if this exact payment attempt is already SUCCESS or REFUNDED
      if (payment.status === 'SUCCESS' || payment.status === 'REFUNDED') {
        await tx.webhookEvent.update({
          where: { id: currentEvent.id },
          data: { status: 'PROCESSED', processedAt: now },
        });
        return { kind: 'duplicate' as const };
      }

      // Duplicate capture on a DIFFERENT payment attempt for an already-paid order
      const otherSuccess = allPayments.find(
        (p) => p.id !== payment.id && (p.status === 'SUCCESS' || p.status === 'REFUNDED')
      );
      if (otherSuccess) {
        // Persist providerPaymentId on alternate attempt (without marking SUCCESS) so refunds can reference it
        if (!payment.providerPaymentId) {
          await tx.payment.update({
            where: { id: payment.id },
            data: { providerPaymentId },
          });
        }
        await ensureOpenReconciliation(tx, {
          orderId: order.id,
          paymentId: payment.id,
          providerOrderId,
          providerPaymentId,
          amount: eventAmount,
          reason: 'DUPLICATE_CAPTURE_DIFFERENT_ATTEMPT',
        });
        await tx.refund.upsert({
          where: {
            paymentId_idempotencyKey: {
              paymentId: payment.id,
              idempotencyKey: `dup-capture-refund:${payment.id}`,
            },
          },
          create: {
            paymentId: payment.id,
            idempotencyKey: `dup-capture-refund:${payment.id}`,
            requestFingerprint: sha256Hex(
              JSON.stringify({ paymentId: payment.id, amount: eventAmount, reason: 'duplicate_capture' })
            ),
            amount: eventAmount,
            reason: 'Duplicate capture on alternate payment attempt',
            status: 'PENDING',
          },
          update: {},
        });
        await tx.webhookEvent.update({
          where: { id: currentEvent.id },
          data: { status: 'PROCESSED', processedAt: now },
        });
        return { kind: 'duplicate_capture_reconciled' as const };
      }

      const reservations = await tx.inventoryReservation.findMany({
        where: { orderId: order.id },
        orderBy: [{ variantId: 'asc' }, { id: 'asc' }],
      });
      const activeReservations = reservations.filter((r) => r.status === 'ACTIVE');

      // LATE CAPTURE ON CANCELLED ORDER (or reservations already RELEASED / missing):
      // NEVER revive cancelled orders. NEVER decrement stock.
      // Record payment SUCCESS, open reconciliation, create PENDING refund.
      if (order.status === 'CANCELLED' || activeReservations.length === 0) {
        await tx.payment.update({
          where: { id: payment.id },
          data: {
            status: 'SUCCESS',
            providerPaymentId,
          },
        });
        await tx.order.update({
          where: { id: order.id },
          data: {
            paymentStatus: 'SUCCESS',
            updatedAt: now,
          },
        });
        await ensureOpenReconciliation(tx, {
          orderId: order.id,
          paymentId: payment.id,
          providerOrderId,
          providerPaymentId,
          amount: eventAmount,
          reason: 'LATE_CAPTURE_ON_CANCELLED_ORDER',
        });
        await tx.refund.upsert({
          where: {
            paymentId_idempotencyKey: {
              paymentId: payment.id,
              idempotencyKey: `late-capture-refund:${payment.id}`,
            },
          },
          create: {
            paymentId: payment.id,
            idempotencyKey: `late-capture-refund:${payment.id}`,
            requestFingerprint: sha256Hex(
              JSON.stringify({ paymentId: payment.id, amount: eventAmount, reason: 'late_capture' })
            ),
            amount: eventAmount,
            reason: 'Late capture on cancelled order',
            status: 'PENDING',
          },
          update: {},
        });
        await tx.webhookEvent.update({
          where: { id: currentEvent.id },
          data: { status: 'PROCESSED', processedAt: now },
        });
        await tx.orderEvent.create({
          data: {
            orderId: order.id,
            actorType: 'WEBHOOK',
            eventType: 'LATE_CAPTURE_RECONCILED',
            fromStatus: order.status,
            toStatus: order.status,
            reason: 'Late capture on cancelled order',
            metadata: { providerPaymentId, amount: eventAmount },
          },
        });
        return { kind: 'late_capture_reconciled' as const };
      }

      // NORMAL CAPTURE: Check physical stock for every ACTIVE reservation before consuming
      const variants = await tx.productVariant.findMany({
        where: { id: { in: variantIds } },
      });
      const variantMap = new Map(variants.map((v) => [v.id, v]));

      const neededByVariant = new Map<string, number>();
      for (const r of activeReservations) {
        neededByVariant.set(r.variantId, (neededByVariant.get(r.variantId) ?? 0) + r.quantity);
      }

      for (const [vid, needed] of neededByVariant.entries()) {
        const variant = variantMap.get(vid);
        if (!variant || variant.stock < needed) {
          // Stock unexpectedly insufficient: truthfully record payment, NEVER decrement below 0
          await tx.payment.update({
            where: { id: payment.id },
            data: { status: 'SUCCESS', providerPaymentId },
          });
          await tx.order.update({
            where: { id: order.id },
            data: { paymentStatus: 'SUCCESS', updatedAt: now },
          });
          await ensureOpenReconciliation(tx, {
            orderId: order.id,
            paymentId: payment.id,
            providerOrderId,
            providerPaymentId,
            amount: eventAmount,
            reason: 'CAPTURE_INSUFFICIENT_PHYSICAL_STOCK',
          });
          await tx.refund.upsert({
            where: {
              paymentId_idempotencyKey: {
                paymentId: payment.id,
                idempotencyKey: `oos-capture-refund:${payment.id}`,
              },
            },
            create: {
              paymentId: payment.id,
              idempotencyKey: `oos-capture-refund:${payment.id}`,
              requestFingerprint: sha256Hex(
                JSON.stringify({ paymentId: payment.id, amount: eventAmount, reason: 'oos_capture' })
              ),
              amount: eventAmount,
              reason: 'Insufficient physical stock on capture',
              status: 'PENDING',
            },
            update: {},
          });
          await tx.orderEvent.create({
            data: {
              orderId: order.id,
              actorType: 'WEBHOOK',
              eventType: 'LATE_CAPTURE_RECONCILED',
              fromStatus: order.status,
              toStatus: order.status,
              reason: 'Insufficient physical stock on capture',
              metadata: { providerPaymentId, amount: eventAmount },
            },
          });
          await tx.webhookEvent.update({
            where: { id: currentEvent.id },
            data: { status: 'PROCESSED', processedAt: now },
          });
          return { kind: 'late_capture_reconciled' as const };
        }
      }

      // Atomically decrement physical stock for all consumed variants (ascending id order)
      for (const vid of [...neededByVariant.keys()].sort()) {
        const qty = neededByVariant.get(vid)!;
        await tx.productVariant.update({
          where: { id: vid },
          data: { stock: { decrement: qty } },
        });
      }

      // Mark ACTIVE reservations as CONSUMED
      await tx.inventoryReservation.updateMany({
        where: {
          id: { in: activeReservations.map((r) => r.id) },
          status: 'ACTIVE',
        },
        data: { status: 'CONSUMED', updatedAt: now },
      });

      // Mark Payment SUCCESS & Order PAYMENT_CONFIRMED
      await tx.payment.update({
        where: { id: payment.id },
        data: { status: 'SUCCESS', providerPaymentId },
      });
      const confirmedOrder = await tx.order.update({
        where: { id: order.id },
        data: {
          status: 'PAYMENT_CONFIRMED',
          paymentStatus: 'SUCCESS',
          updatedAt: now,
        },
      });
      // Issue 7% reward voucher atomically only once payment is genuinely captured
      await issueRewardVoucherForOrder(tx, confirmedOrder, now);
      await tx.orderEvent.create({
        data: {
          orderId: order.id,
          actorType: 'WEBHOOK',
          eventType: 'PAYMENT_CAPTURED',
          fromStatus: order.status,
          toStatus: 'PAYMENT_CONFIRMED',
          metadata: { providerPaymentId, amount: eventAmount },
        },
      });
      await enqueueOrderNotification(tx, {
        orderId: order.id,
        userId: order.userId,
        type: 'PAYMENT_CONFIRMED',
        dedupeKey: `payment_confirmed:${order.id}`,
        payload: {
          orderNumber: order.orderNumber,
          status: 'PAYMENT_CONFIRMED',
          amount: eventAmount,
          currency: order.currency,
        },
      });

      await tx.webhookEvent.update({
        where: { id: currentEvent.id },
        data: { status: 'PROCESSED', processedAt: now },
      });

      return { kind: 'captured' as const };
    });

    if (outcome.kind === 'early_retry') {
      return reply.status(503).send({
        error: {
          code: ErrorCode.INTERNAL,
          message: 'Payment order not ready yet; retry later',
        },
        requestId: request.id,
      });
    }

    return reply.status(200).send({
      status: outcome.kind,
      eventId,
    });
  });
};

export default webhookRoutes;
