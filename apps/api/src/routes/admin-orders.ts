import { FastifyPluginAsync } from 'fastify';
import { Prisma } from '@prisma/client';
import { z, ZodError } from 'zod';
import {
  ErrorCode,
  ErrorResponseSchema,
  FulfillOrderInputSchema,
  OrderStatusSchema,
  jsonSchema,
} from '@offhour/shared';
import { db } from '../lib/db.js';
import { requireRole } from '../lib/guards.js';
import { enqueueOrderNotification } from '../lib/notifications.js';

const OrderIdParamsSchema = z.object({
  orderId: z.string().uuid(),
});

const AdminOrderQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  status: OrderStatusSchema.optional(),
  paymentStatus: z.enum(['PENDING', 'SUCCESS', 'FAILED', 'REFUNDED']).optional(),
  orderNumber: z.string().trim().min(1).optional(),
  userId: z.string().uuid().optional(),
  createdFrom: z.string().datetime().optional(),
  createdTo: z.string().datetime().optional(),
});

function serializeOrderRow(order: {
  id: string;
  userId: string;
  orderNumber: string;
  status: string;
  paymentStatus: string;
  paymentMethod?: string;
  subtotalAmount?: number | null;
  discountAmount?: number;
  appliedVoucherCode?: string | null;
  totalAmount: number;
  currency: string;
  addressSnapshot: unknown;
  idempotencyKey: string | null;
  requestFingerprint: string | null;
  razorpayReceipt: string | null;
  carrier: string | null;
  trackingNumber: string | null;
  trackingUrl: string | null;
  shippedAt: Date | null;
  deliveredAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: order.id,
    userId: order.userId,
    orderNumber: order.orderNumber,
    status: order.status,
    paymentStatus: order.paymentStatus,
    paymentMethod: order.paymentMethod ?? 'ONLINE',
    subtotalAmount: order.subtotalAmount ?? order.totalAmount,
    discountAmount: order.discountAmount ?? 0,
    appliedVoucherCode: order.appliedVoucherCode ?? null,
    totalAmount: order.totalAmount,
    currency: order.currency,
    addressSnapshot: order.addressSnapshot,
    idempotencyKey: order.idempotencyKey ?? undefined,
    requestFingerprint: order.requestFingerprint ?? undefined,
    razorpayReceipt: order.razorpayReceipt ?? undefined,
    carrier: order.carrier ?? null,
    trackingNumber: order.trackingNumber ?? null,
    trackingUrl: order.trackingUrl ?? null,
    shippedAt: order.shippedAt ? order.shippedAt.toISOString() : null,
    deliveredAt: order.deliveredAt ? order.deliveredAt.toISOString() : null,
    createdAt: order.createdAt.toISOString(),
    updatedAt: order.updatedAt.toISOString(),
  };
}

export const adminOrderRoutes: FastifyPluginAsync = async (fastify) => {
  /**
   * GET /api/v1/admin/orders
   * Paginated, filterable order list for administrators.
   */
  fastify.get(
    '/orders',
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
      let query: z.infer<typeof AdminOrderQuerySchema>;
      try {
        query = AdminOrderQuerySchema.parse(request.query);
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

      const where: Prisma.OrderWhereInput = {};
      if (query.status) where.status = query.status;
      if (query.paymentStatus) where.paymentStatus = query.paymentStatus;
      if (query.orderNumber) where.orderNumber = query.orderNumber;
      if (query.userId) where.userId = query.userId;
      if (query.createdFrom || query.createdTo) {
        where.createdAt = {
          ...(query.createdFrom ? { gte: new Date(query.createdFrom) } : {}),
          ...(query.createdTo ? { lte: new Date(query.createdTo) } : {}),
        };
      }

      const [items, total] = await Promise.all([
        db.order.findMany({
          where,
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          include: {
            user: { select: { id: true, email: true, name: true } },
            _count: { select: { items: true, payments: true, reconciliations: true } },
          },
        }),
        db.order.count({ where }),
      ]);

      return reply.status(200).send({
        items: items.map((o) => ({
          ...serializeOrderRow(o),
          customer: o.user,
          counts: o._count,
        })),
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.ceil(total / query.pageSize),
      });
    }
  );

  /**
   * GET /api/v1/admin/orders/:orderId
   * Full operational order view including items, payments, refunds, reservations,
   * reconciliations, and append-only OrderEvent audit trail.
   */
  fastify.get(
    '/orders/:orderId',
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
        },
      },
    },
    async (request, reply) => {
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

      const order = await db.order.findUnique({
        where: { id: orderId },
        include: {
          user: { select: { id: true, email: true, name: true } },
          items: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
          payments: {
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
            include: {
              refunds: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
            },
          },
          reservations: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
          reconciliations: { orderBy: [{ createdAt: 'desc' }, { id: 'asc' }] },
          events: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
        },
      });

      if (!order) {
        return reply.status(404).send({
          error: { code: ErrorCode.NOT_FOUND, message: 'Order not found' },
          requestId: request.id,
        });
      }

      return reply.status(200).send({
        order: serializeOrderRow(order),
        customer: order.user,
        items: order.items.map((item) => ({
          id: item.id,
          orderId: item.orderId,
          productId: item.productId,
          variantId: item.variantId,
          sku: item.sku,
          name: item.name,
          quantity: item.quantity,
          unitPrice: item.unitPrice,
          totalPrice: item.totalPrice,
          createdAt: item.createdAt.toISOString(),
        })),
        payments: order.payments.map((p) => ({
          id: p.id,
          orderId: p.orderId,
          provider: p.provider,
          providerOrderId: p.providerOrderId ?? undefined,
          providerPaymentId: p.providerPaymentId ?? undefined,
          amount: p.amount,
          currency: p.currency,
          status: p.status,
          createdAt: p.createdAt.toISOString(),
          updatedAt: p.updatedAt.toISOString(),
          refunds: p.refunds.map((r) => ({
            id: r.id,
            paymentId: r.paymentId,
            providerRefundId: r.providerRefundId ?? undefined,
            idempotencyKey: r.idempotencyKey,
            amount: r.amount,
            reason: r.reason ?? undefined,
            status: r.status,
            error: r.error ?? undefined,
            createdAt: r.createdAt.toISOString(),
            updatedAt: r.updatedAt.toISOString(),
          })),
        })),
        reservations: order.reservations.map((r) => ({
          id: r.id,
          variantId: r.variantId,
          orderId: r.orderId,
          quantity: r.quantity,
          status: r.status,
          expiresAt: r.expiresAt.toISOString(),
          createdAt: r.createdAt.toISOString(),
          updatedAt: r.updatedAt.toISOString(),
        })),
        reconciliations: order.reconciliations.map((r) => ({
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
        events: order.events.map((ev) => ({
          id: ev.id,
          orderId: ev.orderId,
          actorType: ev.actorType,
          actorId: ev.actorId,
          eventType: ev.eventType,
          fromStatus: ev.fromStatus,
          toStatus: ev.toStatus,
          reason: ev.reason,
          metadata: ev.metadata,
          createdAt: ev.createdAt.toISOString(),
        })),
      });
    }
  );

  /**
   * PATCH /api/v1/admin/orders/:orderId/fulfill
   * Transitions strictly PAYMENT_CONFIRMED -> FULFILLED with shipment tracking,
   * or updates tracking/deliveredAt on an already-FULFILLED order.
   */
  fastify.patch(
    '/orders/:orderId/fulfill',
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
        },
      },
    },
    async (request, reply) => {
      let orderId: string;
      let body: z.infer<typeof FulfillOrderInputSchema>;
      try {
        orderId = OrderIdParamsSchema.parse(request.params).orderId;
        body = FulfillOrderInputSchema.parse(request.body);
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

      const result = await db.$transaction(
        async (tx) => {
          const locked = await tx.$queryRaw<{ id: string }[]>(
            Prisma.sql`SELECT "id" FROM "Order" WHERE "id" = ${orderId} FOR UPDATE`
          );
          if (locked.length === 0) {
            return { kind: 'not_found' as const };
          }

          const order = await tx.order.findUniqueOrThrow({ where: { id: orderId } });
          const canFulfillCod = order.paymentMethod === 'COD' && order.status === 'PENDING';
          if (
            order.status !== 'PAYMENT_CONFIRMED' &&
            order.status !== 'FULFILLED' &&
            !canFulfillCod
          ) {
            return { kind: 'invalid_status' as const, status: order.status };
          }

          const now = new Date();
          const shippedAt = body.shippedAt
            ? new Date(body.shippedAt)
            : order.shippedAt ?? now;
          const deliveredAt = body.deliveredAt
            ? new Date(body.deliveredAt)
            : order.deliveredAt ?? null;

          if (deliveredAt && deliveredAt.getTime() < shippedAt.getTime()) {
            return { kind: 'invalid_dates' as const };
          }

          const updated = await tx.order.update({
            where: { id: orderId },
            data: {
              status: 'FULFILLED',
              carrier: body.carrier,
              trackingNumber: body.trackingNumber,
              trackingUrl: body.trackingUrl ?? order.trackingUrl ?? null,
              shippedAt,
              deliveredAt,
              updatedAt: now,
            },
          });

          const eventType =
            order.status === 'FULFILLED' ? 'SHIPMENT_UPDATED' : 'ORDER_FULFILLED';
          await tx.orderEvent.create({
            data: {
              orderId,
              actorType: 'ADMIN',
              actorId: adminId,
              eventType,
              fromStatus: order.status,
              toStatus: 'FULFILLED',
              metadata: {
                carrier: body.carrier,
                trackingNumber: body.trackingNumber,
                ...(body.trackingUrl ? { trackingUrl: body.trackingUrl } : {}),
                ...(body.deliveredAt ? { deliveredAt: body.deliveredAt } : {}),
              },
            },
          });
          await enqueueOrderNotification(tx, {
            orderId,
            userId: order.userId,
            type: eventType,
            dedupeKey:
              eventType === 'ORDER_FULFILLED'
                ? `order_fulfilled:${orderId}`
                : `shipment_updated:${orderId}:${body.trackingNumber}:${body.deliveredAt ?? ''}`,
            payload: {
              orderNumber: order.orderNumber,
              status: 'FULFILLED',
              carrier: body.carrier,
              trackingNumber: body.trackingNumber,
              ...(body.trackingUrl ? { trackingUrl: body.trackingUrl } : {}),
              ...(body.deliveredAt ? { deliveredAt: body.deliveredAt } : {}),
            },
          });

          return { kind: 'ok' as const, order: updated };
        },
        {
          isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
          maxWait: 5000,
          timeout: 15000,
        }
      );

      if (result.kind === 'not_found') {
        return reply.status(404).send({
          error: { code: ErrorCode.NOT_FOUND, message: 'Order not found' },
          requestId: request.id,
        });
      }

      if (result.kind === 'invalid_dates') {
        return reply.status(400).send({
          error: {
            code: ErrorCode.VALIDATION_ERROR,
            message: 'deliveredAt cannot be earlier than shippedAt',
          },
          requestId: request.id,
        });
      }

      if (result.kind === 'invalid_status') {
        return reply.status(409).send({
          error: {
            code: ErrorCode.CONFLICT,
            message: `Order in status ${result.status} cannot be fulfilled`,
          },
          requestId: request.id,
        });
      }

      return reply.status(200).send({
        order: serializeOrderRow(result.order),
      });
    }
  );
};

export default adminOrderRoutes;
