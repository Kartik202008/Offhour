import { FastifyPluginAsync } from 'fastify';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import {
  AdminCustomerDetailResponseSchema,
  AdminCustomerQuerySchema,
  AdminCustomersListResponseSchema,
  ErrorCode,
  ErrorResponseSchema,
  jsonSchema,
} from '@offhour/shared';
import { db } from '../lib/db.js';
import { requireRole } from '../lib/guards.js';

const UuidParamSchema = z.object({ id: z.string().uuid() });

const PAID_ORDER_STATUSES = ['PAYMENT_CONFIRMED', 'FULFILLED'] as const;

export const adminCustomerRoutes: FastifyPluginAsync = async (fastify) => {
  /**
   * GET /api/v1/admin/customers
   * Strictly read-only, ADMIN-only paginated customer directory with search.
   * Never selects or returns passwordHash, tokens, sessions, or account secrets.
   */
  fastify.get(
    '/customers',
    {
      preHandler: [requireRole('ADMIN')],
      schema: {
        response: {
          200: jsonSchema(AdminCustomersListResponseSchema),
          400: jsonSchema(ErrorResponseSchema),
          401: jsonSchema(ErrorResponseSchema),
          403: jsonSchema(ErrorResponseSchema),
        },
      },
    },
    async (request, reply) => {
      const parsed = AdminCustomerQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        return reply.status(400).send({
          error: {
            code: ErrorCode.VALIDATION_ERROR,
            message: 'Invalid query parameters',
            details: { validation: parsed.error.flatten() },
          },
          requestId: request.id,
        });
      }

      const { page, pageSize, search, verified } = parsed.data;
      const where: Prisma.UserWhereInput = {};

      if (verified === 'true') where.emailVerified = true;
      else if (verified === 'false') where.emailVerified = false;

      if (search && search.length > 0) {
        where.OR = [
          { email: { contains: search, mode: 'insensitive' } },
          { name: { contains: search, mode: 'insensitive' } },
        ];
      }

      const [total, users] = await Promise.all([
        db.user.count({ where }),
        db.user.findMany({
          where,
          select: {
            id: true,
            email: true,
            name: true,
            role: true,
            emailVerified: true,
            createdAt: true,
            updatedAt: true,
            accounts: {
              select: { providerId: true },
            },
            _count: {
              select: { orders: true },
            },
          },
          orderBy: { createdAt: 'desc' },
          skip: (page - 1) * pageSize,
          take: pageSize,
        }),
      ]);

      const userIds = users.map((u) => u.id);
      const spendByUser = new Map<string, number>();

      if (userIds.length > 0) {
        const totals = await db.order.groupBy({
          by: ['userId'],
          where: {
            userId: { in: userIds },
            status: { in: [...PAID_ORDER_STATUSES] },
          },
          _sum: { totalAmount: true },
        });
        for (const row of totals) {
          spendByUser.set(row.userId, row._sum.totalAmount ?? 0);
        }
      }

      const items = users.map((u) => ({
        id: u.id,
        email: u.email,
        name: u.name,
        role: u.role,
        emailVerified: u.emailVerified,
        authProviders: Array.from(new Set(u.accounts.map((a) => a.providerId))).sort(),
        orderCount: u._count.orders,
        totalSpent: spendByUser.get(u.id) ?? 0,
        createdAt: u.createdAt.toISOString(),
        updatedAt: u.updatedAt.toISOString(),
      }));

      return reply.send({
        items,
        page,
        pageSize,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / pageSize),
      });
    }
  );

  /**
   * GET /api/v1/admin/customers/:id
   * Strictly read-only, ADMIN-only customer detail view with order history.
   * No mutation endpoints exist here — customer role escalation is impossible.
   */
  fastify.get(
    '/customers/:id',
    {
      preHandler: [requireRole('ADMIN')],
      schema: {
        response: {
          200: jsonSchema(AdminCustomerDetailResponseSchema),
          400: jsonSchema(ErrorResponseSchema),
          401: jsonSchema(ErrorResponseSchema),
          403: jsonSchema(ErrorResponseSchema),
          404: jsonSchema(ErrorResponseSchema),
        },
      },
    },
    async (request, reply) => {
      const paramParsed = UuidParamSchema.safeParse(request.params);
      if (!paramParsed.success) {
        return reply.status(400).send({
          error: {
            code: ErrorCode.VALIDATION_ERROR,
            message: 'Invalid customer ID',
          },
          requestId: request.id,
        });
      }

      const userId = paramParsed.data.id;
      const [user, spendAgg, orders] = await Promise.all([
        db.user.findUnique({
          where: { id: userId },
          select: {
            id: true,
            email: true,
            name: true,
            role: true,
            emailVerified: true,
            createdAt: true,
            updatedAt: true,
            accounts: {
              select: { providerId: true },
            },
            _count: {
              select: {
                orders: true,
                addresses: true,
                wishlistItems: true,
              },
            },
          },
        }),
        db.order.aggregate({
          where: {
            userId,
            status: { in: [...PAID_ORDER_STATUSES] },
          },
          _sum: { totalAmount: true },
        }),
        db.order.findMany({
          where: { userId },
          select: {
            id: true,
            orderNumber: true,
            status: true,
            paymentStatus: true,
            paymentMethod: true,
            totalAmount: true,
            currency: true,
            createdAt: true,
            _count: { select: { items: true } },
          },
          orderBy: { createdAt: 'desc' },
          take: 50,
        }),
      ]);

      if (!user) {
        return reply.status(404).send({
          error: {
            code: ErrorCode.NOT_FOUND,
            message: 'Customer not found',
          },
          requestId: request.id,
        });
      }

      return reply.send({
        customer: {
          id: user.id,
          email: user.email,
          name: user.name,
          role: user.role,
          emailVerified: user.emailVerified,
          authProviders: Array.from(new Set(user.accounts.map((a) => a.providerId))).sort(),
          orderCount: user._count.orders,
          totalSpent: spendAgg._sum.totalAmount ?? 0,
          addressCount: user._count.addresses,
          wishlistCount: user._count.wishlistItems,
          createdAt: user.createdAt.toISOString(),
          updatedAt: user.updatedAt.toISOString(),
        },
        orders: orders.map((o) => ({
          id: o.id,
          orderNumber: o.orderNumber,
          status: o.status,
          paymentStatus: o.paymentStatus,
          paymentMethod: o.paymentMethod,
          totalAmount: o.totalAmount,
          currency: o.currency,
          itemCount: o._count.items,
          createdAt: o.createdAt.toISOString(),
        })),
      });
    }
  );
};

export default adminCustomerRoutes;
