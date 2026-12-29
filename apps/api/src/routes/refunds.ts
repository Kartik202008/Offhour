import crypto from 'node:crypto';
import { FastifyPluginAsync } from 'fastify';
import { Prisma } from '@prisma/client';
import { z, ZodError } from 'zod';
import {
  AdminRestockRefundInputSchema,
  ErrorCode,
  ErrorResponseSchema,
  PaymentReconciliationQuerySchema,
  ResolveReconciliationInputSchema,
  jsonSchema,
} from '@offhour/shared';
import { db } from '../lib/db.js';
import { getEnv } from '../lib/env.js';
import { requireRole } from '../lib/guards.js';
import { enqueueOrderNotification } from '../lib/notifications.js';
import { revokeUnusedIssuedVoucherForOrder } from '../lib/vouchers.js';
import { HttpRazorpayClient, RazorpayApiError, type RazorpayClient } from '../lib/razorpay.js';

const MAX_TX_RETRIES = 4;

const OrderIdParamsSchema = z.object({
  orderId: z.string().uuid(),
});

const AdminRefundBodySchema = z.object({
  idempotencyKey: z.string().min(1).max(255),
  amount: z.number().int().positive('Refund amount must be a positive integer in paise'),
  reason: z.string().max(500).optional(),
  paymentId: z.string().uuid().optional(),
});

function isRetryableRefundConflict(err: unknown): boolean {
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2034') return true;
    const metaCode = typeof err.meta?.code === 'string' ? err.meta.code : '';
    if (metaCode === '40P01' || metaCode === '40001') return true;
  }
  const msg = err instanceof Error ? err.message : '';
  return /\b(40P01|40001|deadlock detected)\b/i.test(msg);
}

/**
 * Global lock order: Order -> Payment (asc id) -> Refund (asc id)
 */
async function runRefundTx<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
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
      if (isRetryableRefundConflict(err) && attempt < MAX_TX_RETRIES) {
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

function computeRefundFingerprint(params: {
  paymentId: string;
  amount: number;
  reason?: string | null;
}): string {
  return crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        paymentId: params.paymentId,
        amount: params.amount,
        reason: params.reason ?? null,
      })
    )
    .digest('hex');
}

function serializeRefund(refund: {
  id: string;
  paymentId: string;
  providerRefundId: string | null;
  idempotencyKey: string;
  requestFingerprint: string;
  amount: number;
  reason: string | null;
  status: string;
  retryCount: number;
  maxRetries: number;
  error: string | null;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: refund.id,
    paymentId: refund.paymentId,
    providerRefundId: refund.providerRefundId ?? undefined,
    idempotencyKey: refund.idempotencyKey,
    requestFingerprint: refund.requestFingerprint,
    amount: refund.amount,
    reason: refund.reason ?? undefined,
    status: refund.status,
    retryCount: refund.retryCount,
    maxRetries: refund.maxRetries,
    error: refund.error ?? undefined,
    createdAt: refund.createdAt.toISOString(),
    updatedAt: refund.updatedAt.toISOString(),
  };
}

export interface RefundRoutesOptions {
  razorpayClient?: RazorpayClient;
}

export const adminRefundRoutes: FastifyPluginAsync<RefundRoutesOptions> = async (
  fastify,
  options
) => {
  const getClient = (): RazorpayClient | null =>
    options.razorpayClient ?? resolveDefaultRazorpayClient();

  /**
   * POST /api/v1/admin/orders/:orderId/refunds
   * Admin-only, 2-phase idempotent refund API (ZERO HTTP inside DB transactions).
   * Marks refunds SUCCESS strictly after explicit provider confirmation (`processed`).
   * Never blindly retries ambiguous/timeout refund requests.
   */
  fastify.post(
    '/orders/:orderId/refunds',
    {
      preHandler: [requireRole('ADMIN')],
      schema: {
        params: {
          type: 'object',
          properties: { orderId: { type: 'string' } },
          required: ['orderId'],
        },
        response: {
          400: jsonSchema(ErrorResponseSchema),
          401: jsonSchema(ErrorResponseSchema),
          403: jsonSchema(ErrorResponseSchema),
          404: jsonSchema(ErrorResponseSchema),
          409: jsonSchema(ErrorResponseSchema),
          502: jsonSchema(ErrorResponseSchema),
          503: jsonSchema(ErrorResponseSchema),
          504: jsonSchema(ErrorResponseSchema),
        },
      },
    },
    async (request, reply) => {
      const client = getClient();
      if (!client) {
        return reply.status(503).send({
          error: {
            code: ErrorCode.INTERNAL,
            message: 'Payment provider is not configured in this environment',
          },
          requestId: request.id,
        });
      }

      let orderId: string;
      let body: z.infer<typeof AdminRefundBodySchema>;
      try {
        orderId = OrderIdParamsSchema.parse(request.params).orderId;
        body = AdminRefundBodySchema.parse(request.body);
      } catch (e) {
        if (e instanceof ZodError) {
          return reply.status(400).send({
            error: {
              code: ErrorCode.VALIDATION_ERROR,
              message: 'Request validation failed',
              details: { validation: e.flatten() },
            },
            requestId: request.id,
          });
        }
        throw e;
      }

      // Phase 1 (Tx A — DB only): Lock Order -> Payment -> Refund, validate eligibility & over-refund
      const prep = await runRefundTx(async (tx) => {
        const lockedOrders = await tx.$queryRaw<{ id: string }[]>(
          Prisma.sql`SELECT "id" FROM "Order" WHERE "id" = ${orderId} FOR UPDATE`
        );
        if (lockedOrders.length === 0) {
          return { kind: 'order_not_found' as const };
        }

        await tx.$queryRaw(
          Prisma.sql`SELECT "id" FROM "Payment" WHERE "orderId" = ${orderId} ORDER BY "id" ASC FOR UPDATE`
        );

        const payments = await tx.payment.findMany({
          where: { orderId },
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        });

        const payment = body.paymentId
          ? payments.find((p) => p.id === body.paymentId)
          : payments.find((p) => p.status === 'SUCCESS' || p.status === 'REFUNDED');

        if (!payment) {
          return { kind: 'payment_not_found' as const };
        }

        if (!payment.providerPaymentId) {
          return { kind: 'missing_provider_payment_id' as const };
        }

        // Check idempotency key FIRST so replays on already-refunded payments succeed cleanly
        await tx.$queryRaw(
          Prisma.sql`SELECT "id" FROM "Refund" WHERE "paymentId" = ${payment.id} ORDER BY "id" ASC FOR UPDATE`
        );

        const existingRefunds = await tx.refund.findMany({
          where: { paymentId: payment.id },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        });

        const requestFingerprint = computeRefundFingerprint({
          paymentId: payment.id,
          amount: body.amount,
          reason: body.reason,
        });

        const existingByKey = existingRefunds.find(
          (r) => r.idempotencyKey === body.idempotencyKey
        );

        if (existingByKey) {
          if (existingByKey.requestFingerprint !== requestFingerprint) {
            return { kind: 'idempotent_conflict' as const };
          }
          if (
            existingByKey.status === 'SUCCESS' ||
            existingByKey.status === 'FAILED' ||
            existingByKey.providerRefundId
          ) {
            return { kind: 'replay' as const, refund: existingByKey };
          }
          // Check if an ambiguous timeout reconciliation is OPEN — NEVER blindly retry!
          const openTimeout = await tx.paymentReconciliation.findFirst({
            where: {
              orderId,
              paymentId: payment.id,
              reason: 'REFUND_TIMEOUT_RECONCILE',
              status: 'OPEN',
            },
            select: { id: true },
          });
          if (openTimeout) {
            return { kind: 'ambiguous_timeout' as const, refund: existingByKey };
          }
          return {
            kind: 'needs_provider_call' as const,
            payment,
            refund: existingByKey,
          };
        }

        // Eligibility: payment must be SUCCESS, OR an alternate-attempt duplicate capture with an OPEN reconciliation
        if (payment.status !== 'SUCCESS') {
          const altRecon = await tx.paymentReconciliation.findFirst({
            where: {
              orderId,
              paymentId: payment.id,
              reason: 'DUPLICATE_CAPTURE_DIFFERENT_ATTEMPT',
              status: 'OPEN',
            },
            select: { id: true },
          });
          if (!altRecon) {
            return { kind: 'payment_not_refundable' as const, status: payment.status };
          }
        }

        // Over-refund protection: sum all PENDING + SUCCESS refunds against payment.amount
        const committedPaise = existingRefunds
          .filter((r) => r.status === 'PENDING' || r.status === 'SUCCESS')
          .reduce((sum, r) => sum + r.amount, 0);

        if (committedPaise + body.amount > payment.amount) {
          return {
            kind: 'over_refund' as const,
            remaining: Math.max(0, payment.amount - committedPaise),
          };
        }

        const created = await tx.refund.create({
          data: {
            paymentId: payment.id,
            idempotencyKey: body.idempotencyKey,
            requestFingerprint,
            amount: body.amount,
            reason: body.reason ?? null,
            status: 'PENDING',
          },
        });

        return {
          kind: 'needs_provider_call' as const,
          payment,
          refund: created,
        };
      });

      if (prep.kind === 'order_not_found' || prep.kind === 'payment_not_found') {
        return reply.status(404).send({
          error: {
            code: ErrorCode.NOT_FOUND,
            message:
              prep.kind === 'order_not_found' ? 'Order not found' : 'Refundable payment not found',
          },
          requestId: request.id,
        });
      }

      if (prep.kind === 'missing_provider_payment_id') {
        return reply.status(409).send({
          error: {
            code: ErrorCode.CONFLICT,
            message: 'Payment has no providerPaymentId recorded for refund',
          },
          requestId: request.id,
        });
      }

      if (prep.kind === 'payment_not_refundable') {
        return reply.status(409).send({
          error: {
            code: ErrorCode.CONFLICT,
            message: `Payment in status ${prep.status} cannot be refunded`,
          },
          requestId: request.id,
        });
      }

      if (prep.kind === 'idempotent_conflict') {
        return reply.status(409).send({
          error: {
            code: ErrorCode.CONFLICT,
            message: 'Same refund idempotency key used with different payload',
          },
          requestId: request.id,
        });
      }

      if (prep.kind === 'ambiguous_timeout') {
        return reply.status(409).send({
          error: {
            code: ErrorCode.CONFLICT,
            message:
              'Previous refund request timed out with uncertain outcome; reconcile with provider before retrying',
          },
          requestId: request.id,
        });
      }

      if (prep.kind === 'over_refund') {
        return reply.status(409).send({
          error: {
            code: ErrorCode.CONFLICT,
            message: 'Refund amount exceeds remaining refundable balance',
            details: { remaining: prep.remaining },
          },
          requestId: request.id,
        });
      }

      if (prep.kind === 'replay') {
        return reply.status(200).send({
          refund: serializeRefund(prep.refund),
          replayed: true,
        });
      }

      // Phase 2 (External HTTP — outside DB transaction)
      let providerRefund: Awaited<ReturnType<RazorpayClient['createRefund']>>;
      try {
        providerRefund = await client.createRefund({
          paymentId: prep.payment.providerPaymentId!,
          amount: prep.refund.amount,
          notes: {
            offhour_refund_id: prep.refund.id,
            idempotencyKey: prep.refund.idempotencyKey,
          },
        });
      } catch (err) {
        const isAmbiguous =
          !(err instanceof RazorpayApiError) ||
          err.isTimeout ||
          err.status === 0 ||
          err.status >= 500;

        const errMessage =
          err instanceof Error ? err.message : 'Refund provider call failed';

        // Phase 3 (Error compensation — DB only)
        const updatedErrRefund = await runRefundTx(async (tx) => {
          await tx.$queryRaw(
            Prisma.sql`SELECT "id" FROM "Order" WHERE "id" = ${orderId} FOR UPDATE`
          );
          await tx.$queryRaw(
            Prisma.sql`SELECT "id" FROM "Payment" WHERE "id" = ${prep.payment.id} FOR UPDATE`
          );
          await tx.$queryRaw(
            Prisma.sql`SELECT "id" FROM "Refund" WHERE "id" = ${prep.refund.id} FOR UPDATE`
          );

          if (isAmbiguous) {
            // Keep PENDING and open reconciliation — NEVER blindly retry or falsely mark FAILED
            const existingOpen = await tx.paymentReconciliation.findFirst({
              where: {
                orderId,
                paymentId: prep.payment.id,
                providerPaymentId: prep.payment.providerPaymentId,
                reason: 'REFUND_TIMEOUT_RECONCILE',
                status: 'OPEN',
              },
              select: { id: true },
            });
            if (!existingOpen) {
              await tx.paymentReconciliation.create({
                data: {
                  orderId,
                  paymentId: prep.payment.id,
                  providerOrderId: prep.payment.providerOrderId,
                  providerPaymentId: prep.payment.providerPaymentId,
                  amount: prep.refund.amount,
                  reason: 'REFUND_TIMEOUT_RECONCILE',
                  status: 'OPEN',
                },
              });
            }
            return tx.refund.update({
              where: { id: prep.refund.id },
              data: { error: errMessage },
            });
          }

          // Deterministic 4xx rejection from provider
          return tx.refund.update({
            where: { id: prep.refund.id },
            data: { status: 'FAILED', error: errMessage },
          });
        });

        const statusCode = isAmbiguous ? 504 : 502;
        return reply.status(statusCode).send({
          error: {
            code: ErrorCode.INTERNAL,
            message: isAmbiguous
              ? 'Refund request outcome uncertain; reconciliation opened'
              : errMessage,
            details: { refundId: updatedErrRefund.id, status: updatedErrRefund.status },
          },
          requestId: request.id,
        });
      }

      // Phase 3 (Success path — DB only): Mark SUCCESS strictly when provider returns 'processed'
      const finalized = await runRefundTx(async (tx) => {
        const now = new Date();
        await tx.$queryRaw(
          Prisma.sql`SELECT "id" FROM "Order" WHERE "id" = ${orderId} FOR UPDATE`
        );
        await tx.$queryRaw(
          Prisma.sql`SELECT "id" FROM "Payment" WHERE "id" = ${prep.payment.id} FOR UPDATE`
        );
        await tx.$queryRaw(
          Prisma.sql`SELECT "id" FROM "Refund" WHERE "paymentId" = ${prep.payment.id} ORDER BY "id" ASC FOR UPDATE`
        );

        const nextStatus =
          providerRefund.status === 'processed'
            ? 'SUCCESS'
            : providerRefund.status === 'failed'
            ? 'FAILED'
            : 'PENDING';

        const updatedRefund = await tx.refund.update({
          where: { id: prep.refund.id },
          data: {
            providerRefundId: providerRefund.id,
            status: nextStatus,
            error: nextStatus === 'FAILED' ? 'Provider rejected refund' : null,
          },
        });

        if (nextStatus === 'SUCCESS') {
          // Option A: any confirmed partial or full refund revokes the entire unused reward voucher
          await revokeUnusedIssuedVoucherForOrder(tx, orderId);

          const allRefunds = await tx.refund.findMany({
            where: { paymentId: prep.payment.id },
          });
          const confirmedTotal = allRefunds
            .filter((r) => r.status === 'SUCCESS')
            .reduce((sum, r) => sum + r.amount, 0);

          const paymentRow = await tx.payment.findUniqueOrThrow({
            where: { id: prep.payment.id },
          });
          if (confirmedTotal >= paymentRow.amount && paymentRow.status === 'SUCCESS') {
            await tx.payment.update({
              where: { id: paymentRow.id },
              data: { status: 'REFUNDED', updatedAt: now },
            });
            const orderRow = await tx.order.findUniqueOrThrow({ where: { id: orderId } });
            const nextOrderStatus = orderRow.status !== 'CANCELLED' ? 'REFUNDED' : orderRow.status;
            await tx.order.update({
              where: { id: orderId },
              data: {
                paymentStatus: 'REFUNDED',
                // Never overwrite CANCELLED status
                ...(orderRow.status !== 'CANCELLED' ? { status: 'REFUNDED' } : {}),
                updatedAt: now,
              },
            });
            await tx.orderEvent.create({
              data: {
                orderId,
                actorType: 'ADMIN',
                actorId: request.authUser!.id,
                eventType: 'REFUND_CONFIRMED',
                fromStatus: orderRow.status,
                toStatus: nextOrderStatus,
                metadata: {
                  refundId: updatedRefund.id,
                  providerRefundId: providerRefund.id,
                  amount: updatedRefund.amount,
                },
              },
            });
            await enqueueOrderNotification(tx, {
              orderId,
              userId: orderRow.userId,
              type: 'REFUND_CONFIRMED',
              dedupeKey: `refund_confirmed:${updatedRefund.id}`,
              payload: {
                orderNumber: orderRow.orderNumber,
                amount: updatedRefund.amount,
                currency: orderRow.currency,
                status: nextOrderStatus,
              },
            });
          }
        }

        return updatedRefund;
      });

      return reply.status(200).send({
        refund: serializeRefund(finalized),
        replayed: false,
      });
    }
  );

  /**
   * GET /api/v1/admin/reconciliations
   * Admin-only paginated listing of OPEN / RESOLVED payment reconciliations.
   */
  fastify.get(
    '/reconciliations',
    {
      preHandler: [requireRole('ADMIN')],
      schema: {
        response: {
          400: jsonSchema(ErrorResponseSchema),
          401: jsonSchema(ErrorResponseSchema),
          403: jsonSchema(ErrorResponseSchema),
        },
      },
    },
    async (request, reply) => {
      let query: z.infer<typeof PaymentReconciliationQuerySchema>;
      try {
        query = PaymentReconciliationQuerySchema.parse(request.query);
      } catch (e) {
        if (e instanceof ZodError) {
          return reply.status(400).send({
            error: {
              code: ErrorCode.VALIDATION_ERROR,
              message: 'Request validation failed',
              details: { validation: e.flatten() },
            },
            requestId: request.id,
          });
        }
        throw e;
      }

      const where: Prisma.PaymentReconciliationWhereInput = {};
      if (query.status) where.status = query.status;
      if (query.orderId) where.orderId = query.orderId;

      const [items, total] = await Promise.all([
        db.paymentReconciliation.findMany({
          where,
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        }),
        db.paymentReconciliation.count({ where }),
      ]);

      return reply.status(200).send({
        items: items.map((r) => ({
          id: r.id,
          orderId: r.orderId,
          paymentId: r.paymentId ?? undefined,
          providerOrderId: r.providerOrderId ?? undefined,
          providerPaymentId: r.providerPaymentId ?? undefined,
          amount: r.amount,
          reason: r.reason,
          status: r.status,
          resolution: r.resolution ?? undefined,
          resolvedAt: r.resolvedAt ? r.resolvedAt.toISOString() : undefined,
          createdAt: r.createdAt.toISOString(),
        })),
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.ceil(total / query.pageSize),
      });
    }
  );

  /**
   * PATCH /api/v1/admin/reconciliations/:id
   * Manually resolve an OPEN reconciliation with a required audit resolution note.
   */
  fastify.patch(
    '/reconciliations/:id',
    {
      preHandler: [requireRole('ADMIN')],
      schema: {
        params: {
          type: 'object',
          properties: { id: { type: 'string' } },
          required: ['id'],
        },
        response: {
          400: jsonSchema(ErrorResponseSchema),
          401: jsonSchema(ErrorResponseSchema),
          403: jsonSchema(ErrorResponseSchema),
          404: jsonSchema(ErrorResponseSchema),
          409: jsonSchema(ErrorResponseSchema),
        },
      },
    },
    async (request, reply) => {
      let id: string;
      let body: z.infer<typeof ResolveReconciliationInputSchema>;
      try {
        id = z.string().uuid().parse((request.params as { id: string }).id);
        body = ResolveReconciliationInputSchema.parse(request.body);
      } catch (e) {
        if (e instanceof ZodError) {
          return reply.status(400).send({
            error: {
              code: ErrorCode.VALIDATION_ERROR,
              message: 'Request validation failed',
              details: { validation: e.flatten() },
            },
            requestId: request.id,
          });
        }
        throw e;
      }

      const adminId = request.authUser!.id;

      const result = await runRefundTx(async (tx) => {
        // Unlocked discovery so we strictly follow global lock order: Order -> PaymentReconciliation
        const lookup = await tx.paymentReconciliation.findUnique({
          where: { id },
          select: { id: true, orderId: true },
        });
        if (!lookup) {
          return { kind: 'not_found' as const };
        }

        await tx.$queryRaw(
          Prisma.sql`SELECT "id" FROM "Order" WHERE "id" = ${lookup.orderId} FOR UPDATE`
        );
        const locked = await tx.$queryRaw<{ id: string }[]>(
          Prisma.sql`SELECT "id" FROM "PaymentReconciliation" WHERE "id" = ${id} FOR UPDATE`
        );
        if (locked.length === 0) {
          return { kind: 'not_found' as const };
        }

        const existing = await tx.paymentReconciliation.findUniqueOrThrow({ where: { id } });
        if (existing.status === 'RESOLVED') {
          return { kind: 'already_resolved' as const };
        }

        const now = new Date();
        const updated = await tx.paymentReconciliation.update({
          where: { id },
          data: {
            status: 'RESOLVED',
            resolution: body.resolution,
            resolvedAt: now,
          },
        });

        const order = await tx.order.findUniqueOrThrow({ where: { id: existing.orderId } });
        await tx.orderEvent.create({
          data: {
            orderId: existing.orderId,
            actorType: 'ADMIN',
            actorId: adminId,
            eventType: 'RECONCILIATION_RESOLVED',
            fromStatus: order.status,
            toStatus: order.status,
            reason: body.resolution,
            metadata: {
              reconciliationId: id,
              originalReason: existing.reason,
            },
          },
        });

        return { kind: 'ok' as const, reconciliation: updated };
      });

      if (result.kind === 'not_found') {
        return reply.status(404).send({
          error: { code: ErrorCode.NOT_FOUND, message: 'Reconciliation record not found' },
          requestId: request.id,
        });
      }

      if (result.kind === 'already_resolved') {
        return reply.status(409).send({
          error: {
            code: ErrorCode.CONFLICT,
            message: 'Reconciliation record is already resolved',
          },
          requestId: request.id,
        });
      }

      const r = result.reconciliation;
      return reply.status(200).send({
        reconciliation: {
          id: r.id,
          orderId: r.orderId,
          paymentId: r.paymentId ?? undefined,
          providerOrderId: r.providerOrderId ?? undefined,
          providerPaymentId: r.providerPaymentId ?? undefined,
          amount: r.amount,
          reason: r.reason,
          status: r.status,
          resolution: r.resolution ?? undefined,
          resolvedAt: r.resolvedAt ? r.resolvedAt.toISOString() : undefined,
          createdAt: r.createdAt.toISOString(),
        },
      });
    }
  );

  /**
   * POST /api/v1/admin/refunds/:refundId/restock
   * Explicitly and idempotently restocks consumed inventory for a confirmed (SUCCESS) refund.
   * Never restocks unpaid/cancelled orders whose stock was never decremented.
   */
  fastify.post(
    '/refunds/:refundId/restock',
    {
      preHandler: [requireRole('ADMIN')],
      schema: {
        params: {
          type: 'object',
          properties: { refundId: { type: 'string' } },
          required: ['refundId'],
        },
        response: {
          400: jsonSchema(ErrorResponseSchema),
          401: jsonSchema(ErrorResponseSchema),
          403: jsonSchema(ErrorResponseSchema),
          404: jsonSchema(ErrorResponseSchema),
          409: jsonSchema(ErrorResponseSchema),
        },
      },
    },
    async (request, reply) => {
      let refundId: string;
      let note: string | undefined;
      try {
        refundId = z.string().uuid().parse((request.params as { refundId: string }).refundId);
        if (request.body !== undefined && request.body !== null) {
          note = AdminRestockRefundInputSchema.parse(request.body).note;
        }
      } catch (e) {
        if (e instanceof ZodError) {
          return reply.status(400).send({
            error: {
              code: ErrorCode.VALIDATION_ERROR,
              message: 'Request validation failed',
              details: { validation: e.flatten() },
            },
            requestId: request.id,
          });
        }
        throw e;
      }

      const adminId = request.authUser!.id;
      const result = await runRefundTx(async (tx) => {
        // Unlocked discovery for global lock order:
        // ProductVariant (asc) -> Order -> Payment -> Refund -> InventoryReservation
        const lookup = await tx.refund.findUnique({
          where: { id: refundId },
          include: { payment: { select: { id: true, orderId: true } } },
        });
        if (!lookup) {
          return { kind: 'not_found' as const };
        }

        const orderId = lookup.payment.orderId;
        const consumedRows = await tx.inventoryReservation.findMany({
          where: { orderId, status: 'CONSUMED' },
          select: { variantId: true, quantity: true },
        });
        const variantIds = [...new Set(consumedRows.map((r) => r.variantId))].sort();

        if (variantIds.length > 0) {
          await tx.$queryRaw(
            Prisma.sql`SELECT "id", "stock" FROM "ProductVariant" WHERE "id" IN (${Prisma.join(variantIds)}) ORDER BY "id" ASC FOR UPDATE`
          );
        }
        await tx.$queryRaw(
          Prisma.sql`SELECT "id" FROM "Order" WHERE "id" = ${orderId} FOR UPDATE`
        );
        await tx.$queryRaw(
          Prisma.sql`SELECT "id" FROM "Payment" WHERE "id" = ${lookup.payment.id} FOR UPDATE`
        );
        await tx.$queryRaw(
          Prisma.sql`SELECT "id" FROM "Refund" WHERE "id" = ${refundId} FOR UPDATE`
        );

        const refund = await tx.refund.findUniqueOrThrow({ where: { id: refundId } });
        if (refund.status !== 'SUCCESS') {
          return { kind: 'not_confirmed' as const, status: refund.status };
        }

        // Idempotency check: if already restocked for this refundId, replay cleanly
        const existingAdjustments = await tx.inventoryAdjustment.findMany({
          where: { refundId },
          orderBy: [{ variantId: 'asc' }],
        });
        if (existingAdjustments.length > 0) {
          return {
            kind: 'ok' as const,
            replayed: true,
            adjustments: existingAdjustments,
          };
        }

        if (consumedRows.length === 0) {
          return { kind: 'nothing_to_restock' as const };
        }

        const qtyByVariant = new Map<string, number>();
        for (const row of consumedRows) {
          qtyByVariant.set(row.variantId, (qtyByVariant.get(row.variantId) ?? 0) + row.quantity);
        }

        const adjustments = [];
        for (const vid of variantIds) {
          const qty = qtyByVariant.get(vid)!;
          const variant = await tx.productVariant.findUniqueOrThrow({ where: { id: vid } });
          const updated = await tx.productVariant.update({
            where: { id: vid },
            data: { stock: { increment: qty } },
          });
          const adj = await tx.inventoryAdjustment.create({
            data: {
              variantId: vid,
              actorId: adminId,
              delta: qty,
              previousStock: variant.stock,
              newStock: updated.stock,
              reason: 'RESTOCK_REFUND',
              note: note ?? `Restocked from confirmed refund ${refundId}`,
              refundId,
            },
          });
          adjustments.push(adj);
        }

        const orderRow = await tx.order.findUniqueOrThrow({ where: { id: orderId } });
        await tx.orderEvent.create({
          data: {
            orderId,
            actorType: 'ADMIN',
            actorId: adminId,
            eventType: 'REFUND_RESTOCKED',
            fromStatus: orderRow.status,
            toStatus: orderRow.status,
            reason: note ?? `Restocked from confirmed refund ${refundId}`,
            metadata: {
              refundId,
              variantsRestocked: adjustments.map((a) => ({
                variantId: a.variantId,
                delta: a.delta,
                newStock: a.newStock,
              })),
            },
          },
        });

        return { kind: 'ok' as const, replayed: false, adjustments };
      });

      if (result.kind === 'not_found') {
        return reply.status(404).send({
          error: { code: ErrorCode.NOT_FOUND, message: 'Refund not found' },
          requestId: request.id,
        });
      }

      if (result.kind === 'not_confirmed') {
        return reply.status(409).send({
          error: {
            code: ErrorCode.CONFLICT,
            message: `Only confirmed (SUCCESS) refunds can be restocked (current: ${result.status})`,
          },
          requestId: request.id,
        });
      }

      if (result.kind === 'nothing_to_restock') {
        return reply.status(409).send({
          error: {
            code: ErrorCode.CONFLICT,
            message: 'No consumed inventory reservations found for this refund order',
          },
          requestId: request.id,
        });
      }

      return reply.status(200).send({
        replayed: result.replayed,
        adjustments: result.adjustments.map((a) => ({
          id: a.id,
          variantId: a.variantId,
          actorId: a.actorId,
          delta: a.delta,
          previousStock: a.previousStock,
          newStock: a.newStock,
          reason: a.reason,
          note: a.note,
          refundId: a.refundId,
          createdAt: a.createdAt.toISOString(),
        })),
      });
    }
  );
};

export default adminRefundRoutes;
