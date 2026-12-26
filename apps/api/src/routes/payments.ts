import { FastifyPluginAsync } from 'fastify';
import { Prisma } from '@prisma/client';
import { z, ZodError } from 'zod';
import { ErrorCode, ErrorResponseSchema, jsonSchema } from '@offhour/shared';
import { db } from '../lib/db.js';
import { requireAuth } from '../lib/guards.js';
import { getEnv } from '../lib/env.js';
import { HttpRazorpayClient, RazorpayApiError, type RazorpayClient } from '../lib/razorpay.js';

const MAX_TX_RETRIES = 4;

const OrderIdParamsSchema = z.object({
  orderId: z.string().uuid(),
});

const VerifyPaymentBodySchema = z.object({
  razorpayOrderId: z.string().min(1),
  razorpayPaymentId: z.string().min(1),
  razorpaySignature: z.string().min(1),
});

function isRetryablePaymentConflict(err: unknown): boolean {
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2034') return true;
    const metaCode = typeof err.meta?.code === 'string' ? err.meta.code : '';
    if (metaCode === '40P01' || metaCode === '40001') return true;
  }
  const msg = err instanceof Error ? err.message : '';
  return /\b(40P01|40001|deadlock detected)\b/i.test(msg);
}

/**
 * Global lock order matching Phase 3A.3 / 3A.4:
 *   Order (asc id) -> Payment (asc id)
 */
async function runPaymentTx<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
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
      if (isRetryablePaymentConflict(err) && attempt < MAX_TX_RETRIES) {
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

function serializePayment(payment: {
  id: string;
  orderId: string;
  provider: string;
  providerOrderId: string | null;
  providerPaymentId: string | null;
  amount: number;
  currency: string;
  status: string;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: payment.id,
    orderId: payment.orderId,
    provider: payment.provider,
    providerOrderId: payment.providerOrderId ?? undefined,
    providerPaymentId: payment.providerPaymentId ?? undefined,
    amount: payment.amount,
    currency: payment.currency,
    status: payment.status,
    createdAt: payment.createdAt.toISOString(),
    updatedAt: payment.updatedAt.toISOString(),
  };
}

export interface PaymentRoutesOptions {
  razorpayClient?: RazorpayClient;
}

export const paymentRoutes: FastifyPluginAsync<PaymentRoutesOptions> = async (fastify, options) => {
  const getClient = (): RazorpayClient | null =>
    options.razorpayClient ?? resolveDefaultRazorpayClient();

  /**
   * POST /api/v1/orders/:orderId/payment
   * Creates or idempotently returns the active Razorpay TEST MODE payment attempt for an order.
   * Multiple attempts per order are supported when previous attempts have FAILED;
   * each new attempt gets its own Razorpay Order ID.
   * Zero HTTP calls occur inside database transactions.
   */
  fastify.post(
    '/orders/:orderId/payment',
    {
      preHandler: [requireAuth],
      schema: {
        params: {
          type: 'object',
          properties: { orderId: { type: 'string' } },
          required: ['orderId'],
        },
        response: {
          400: jsonSchema(ErrorResponseSchema),
          401: jsonSchema(ErrorResponseSchema),
          404: jsonSchema(ErrorResponseSchema),
          409: jsonSchema(ErrorResponseSchema),
          502: jsonSchema(ErrorResponseSchema),
          503: jsonSchema(ErrorResponseSchema),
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
      try {
        orderId = OrderIdParamsSchema.parse(request.params).orderId;
      } catch (e) {
        if (e instanceof ZodError) {
          return reply.status(400).send({
            error: {
              code: ErrorCode.VALIDATION_ERROR,
              message: 'Invalid order ID',
              details: { validation: e.flatten() },
            },
            requestId: request.id,
          });
        }
        throw e;
      }

      const userId = request.authUser!.id;
      const now = new Date();

      // Step 1 (Tx 1 — DB only): Lock Order -> Payment rows, validate state, reuse or create attempt
      const prep = await runPaymentTx(async (tx) => {
        const lockedOrders = await tx.$queryRaw<{ id: string }[]>(
          Prisma.sql`SELECT "id" FROM "Order" WHERE "id" = ${orderId} FOR UPDATE`
        );
        if (lockedOrders.length === 0) {
          return { kind: 'not_found' as const };
        }

        const order = await tx.order.findUnique({ where: { id: orderId } });
        if (!order || order.userId !== userId) {
          return { kind: 'not_found' as const };
        }

        if (order.totalAmount <= 0) {
          return { kind: 'invalid_amount' as const };
        }

        if (
          order.status === 'PAYMENT_CONFIRMED' ||
          order.status === 'FULFILLED' ||
          order.status === 'REFUNDED' ||
          order.status === 'CANCELLED'
        ) {
          return { kind: 'order_not_payable' as const, status: order.status };
        }

        // Lock all existing Payment rows for this order (ascending id)
        await tx.$queryRaw(
          Prisma.sql`SELECT "id" FROM "Payment" WHERE "orderId" = ${orderId} ORDER BY "id" ASC FOR UPDATE`
        );

        const existingPayments = await tx.payment.findMany({
          where: { orderId },
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        });

        const hasSuccess = existingPayments.some((p) => p.status === 'SUCCESS');
        if (hasSuccess) {
          return { kind: 'already_paid' as const };
        }

        // Reuse existing PENDING attempt idempotently if it already has a Razorpay order ID
        const activePendingWithOrderId = existingPayments.find(
          (p) => p.status === 'PENDING' && p.providerOrderId
        );
        if (activePendingWithOrderId) {
          return {
            kind: 'existing_ready' as const,
            order,
            payment: activePendingWithOrderId,
          };
        }

        // Ensure order still holds at least one ACTIVE, unexpired reservation before creating a new attempt
        const activeReservationCount = await tx.inventoryReservation.count({
          where: {
            orderId,
            status: 'ACTIVE',
            expiresAt: { gt: now },
          },
        });
        if (activeReservationCount === 0) {
          return { kind: 'reservations_expired' as const };
        }

        // Reuse an in-progress PENDING attempt without providerOrderId if one exists; otherwise create new retry attempt
        const pendingWithoutOrderId = existingPayments.find(
          (p) => p.status === 'PENDING' && !p.providerOrderId
        );
        if (pendingWithoutOrderId) {
          return {
            kind: 'needs_provider_order' as const,
            order,
            payment: pendingWithoutOrderId,
            isRetry: existingPayments.some((p) => p.status === 'FAILED'),
          };
        }

        const createdPayment = await tx.payment.create({
          data: {
            orderId,
            provider: 'razorpay',
            amount: order.totalAmount,
            currency: order.currency,
            status: 'PENDING',
          },
        });

        return {
          kind: 'needs_provider_order' as const,
          order,
          payment: createdPayment,
          isRetry: existingPayments.some((p) => p.status === 'FAILED'),
        };
      });

      if (prep.kind === 'not_found') {
        return reply.status(404).send({
          error: { code: ErrorCode.NOT_FOUND, message: 'Order not found' },
          requestId: request.id,
        });
      }

      if (prep.kind === 'invalid_amount') {
        return reply.status(400).send({
          error: {
            code: ErrorCode.VALIDATION_ERROR,
            message: 'Order total must be greater than zero to initialize payment',
          },
          requestId: request.id,
        });
      }

      if (prep.kind === 'order_not_payable' || prep.kind === 'already_paid') {
        return reply.status(409).send({
          error: {
            code: ErrorCode.CONFLICT,
            message:
              prep.kind === 'already_paid'
                ? 'Order has already been paid'
                : `Order in status ${prep.status} cannot accept payment`,
          },
          requestId: request.id,
        });
      }

      if (prep.kind === 'reservations_expired') {
        return reply.status(409).send({
          error: {
            code: ErrorCode.CONFLICT,
            message: 'Inventory reservations for this order have expired',
          },
          requestId: request.id,
        });
      }

      if (prep.kind === 'existing_ready') {
        return reply.status(200).send({
          payment: serializePayment(prep.payment),
          razorpayOrder: {
            id: prep.payment.providerOrderId!,
            amount: prep.payment.amount,
            currency: prep.payment.currency,
          },
          isRetry: false,
        });
      }

      // Step 2 (External HTTP — outside DB transaction)
      let razorpayOrder: Awaited<ReturnType<RazorpayClient['createOrder']>>;
      try {
        razorpayOrder = await client.createOrder({
          amount: prep.payment.amount,
          currency: 'INR',
          receipt: prep.order.orderNumber,
          notes: {
            orderId: prep.order.id,
            paymentId: prep.payment.id,
            userId,
          },
        });
      } catch (err) {
        // Compensate: mark this attempt FAILED and Order RAZORPAY_FAILED (no lock held during HTTP)
        await runPaymentTx(async (tx) => {
          await tx.$queryRaw(
            Prisma.sql`SELECT "id" FROM "Order" WHERE "id" = ${orderId} FOR UPDATE`
          );
          await tx.$queryRaw(
            Prisma.sql`SELECT "id" FROM "Payment" WHERE "id" = ${prep.payment.id} FOR UPDATE`
          );
          const current = await tx.payment.findUnique({ where: { id: prep.payment.id } });
          if (current && current.status === 'PENDING' && !current.providerOrderId) {
            await tx.payment.update({
              where: { id: prep.payment.id },
              data: { status: 'FAILED' },
            });
          }
          const orderRow = await tx.order.findUnique({ where: { id: orderId } });
          if (orderRow && (orderRow.status === 'PENDING' || orderRow.status === 'PAYMENT_PENDING')) {
            await tx.order.update({
              where: { id: orderId },
              data: { status: 'RAZORPAY_FAILED' },
            });
          }
        });

        const message =
          err instanceof RazorpayApiError
            ? err.message
            : 'Unable to initialize payment with provider';
        return reply.status(502).send({
          error: {
            code: ErrorCode.INTERNAL,
            message,
          },
          requestId: request.id,
        });
      }

      // Step 3 (Tx 2 — DB only): Persist providerOrderId cleanly (safe under concurrent initialization)
      const finalized = await runPaymentTx(async (tx) => {
        await tx.$queryRaw(
          Prisma.sql`SELECT "id" FROM "Order" WHERE "id" = ${orderId} FOR UPDATE`
        );
        await tx.$queryRaw(
          Prisma.sql`SELECT "id" FROM "Payment" WHERE "orderId" = ${orderId} ORDER BY "id" ASC FOR UPDATE`
        );

        const existingReady = await tx.payment.findFirst({
          where: {
            orderId,
            status: 'PENDING',
            providerOrderId: { not: null },
          },
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        });

        if (existingReady && existingReady.id !== prep.payment.id) {
          // Concurrent caller won the race and already attached a Razorpay Order ID
          await tx.payment.update({
            where: { id: prep.payment.id },
            data: { status: 'FAILED' },
          });
          return existingReady;
        }

        const currentPayment = await tx.payment.findUnique({ where: { id: prep.payment.id } });
        if (currentPayment?.providerOrderId) {
          // Concurrent caller already attached a providerOrderId to this exact attempt — never overwrite it
          return currentPayment;
        }

        const updatedPayment = await tx.payment.update({
          where: { id: prep.payment.id },
          data: {
            providerOrderId: razorpayOrder.id,
          },
        });

        const orderRow = await tx.order.findUnique({ where: { id: orderId } });
        if (orderRow && (orderRow.status === 'PENDING' || orderRow.status === 'RAZORPAY_FAILED')) {
          await tx.order.update({
            where: { id: orderId },
            data: { status: 'PAYMENT_PENDING' },
          });
        }

        return updatedPayment;
      });

      return reply.status(200).send({
        payment: serializePayment(finalized),
        razorpayOrder: {
          id: finalized.providerOrderId!,
          amount: finalized.amount,
          currency: finalized.currency,
        },
        isRetry: prep.isRetry,
      });
    }
  );

  /**
   * POST /api/v1/payments/verify
   * Verifies Razorpay checkout HMAC-SHA256 signature strictly with RAZORPAY_KEY_SECRET.
   * Records providerPaymentId + providerSignature while keeping payment PENDING
   * (final capture & inventory consumption happen strictly in Stage 3A.4.3).
   */
  fastify.post(
    '/payments/verify',
    {
      preHandler: [requireAuth],
      schema: {
        body: {
          type: 'object',
          properties: {
            razorpayOrderId: { type: 'string' },
            razorpayPaymentId: { type: 'string' },
            razorpaySignature: { type: 'string' },
          },
          required: ['razorpayOrderId', 'razorpayPaymentId', 'razorpaySignature'],
        },
        response: {
          400: jsonSchema(ErrorResponseSchema),
          401: jsonSchema(ErrorResponseSchema),
          404: jsonSchema(ErrorResponseSchema),
          409: jsonSchema(ErrorResponseSchema),
          503: jsonSchema(ErrorResponseSchema),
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

      let body: z.infer<typeof VerifyPaymentBodySchema>;
      try {
        body = VerifyPaymentBodySchema.parse(request.body);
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

      const valid = client.verifyCheckoutSignature({
        razorpayOrderId: body.razorpayOrderId,
        razorpayPaymentId: body.razorpayPaymentId,
        signature: body.razorpaySignature,
      });
      if (!valid) {
        return reply.status(401).send({
          error: {
            code: ErrorCode.UNAUTHORIZED,
            message: 'Invalid payment signature',
          },
          requestId: request.id,
        });
      }

      const userId = request.authUser!.id;

      const result = await runPaymentTx(async (tx) => {
        const paymentLookup = await tx.payment.findUnique({
          where: { providerOrderId: body.razorpayOrderId },
          select: { id: true, orderId: true },
        });
        if (!paymentLookup) {
          return { kind: 'not_found' as const };
        }

        // Global lock order: Order -> Payment
        await tx.$queryRaw(
          Prisma.sql`SELECT "id" FROM "Order" WHERE "id" = ${paymentLookup.orderId} FOR UPDATE`
        );
        await tx.$queryRaw(
          Prisma.sql`SELECT "id" FROM "Payment" WHERE "id" = ${paymentLookup.id} FOR UPDATE`
        );

        const order = await tx.order.findUnique({ where: { id: paymentLookup.orderId } });
        const payment = await tx.payment.findUnique({ where: { id: paymentLookup.id } });
        if (!order || !payment || order.userId !== userId) {
          return { kind: 'not_found' as const };
        }

        if (payment.amount !== order.totalAmount || payment.currency !== order.currency) {
          return { kind: 'amount_mismatch' as const };
        }

        if (
          payment.providerPaymentId &&
          payment.providerPaymentId !== body.razorpayPaymentId
        ) {
          return { kind: 'payment_id_conflict' as const };
        }

        // Idempotent replay: same payment ID already recorded
        if (payment.providerPaymentId === body.razorpayPaymentId && payment.providerSignature) {
          return { kind: 'ok' as const, payment };
        }

        const updated = await tx.payment.update({
          where: { id: payment.id },
          data: {
            providerPaymentId: body.razorpayPaymentId,
            providerSignature: body.razorpaySignature,
          },
        });

        return { kind: 'ok' as const, payment: updated };
      });

      if (result.kind === 'not_found') {
        return reply.status(404).send({
          error: { code: ErrorCode.NOT_FOUND, message: 'Payment order not found' },
          requestId: request.id,
        });
      }

      if (result.kind === 'amount_mismatch') {
        return reply.status(409).send({
          error: {
            code: ErrorCode.CONFLICT,
            message: 'Payment amount or currency does not match order total',
          },
          requestId: request.id,
        });
      }

      if (result.kind === 'payment_id_conflict') {
        return reply.status(409).send({
          error: {
            code: ErrorCode.CONFLICT,
            message: 'A different payment ID is already associated with this payment order',
          },
          requestId: request.id,
        });
      }

      return reply.status(200).send({
        payment: serializePayment(result.payment),
        verified: true,
      });
    }
  );
};

export default paymentRoutes;
