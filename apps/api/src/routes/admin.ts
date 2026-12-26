import { FastifyPluginAsync } from 'fastify';
import { AdminOverviewResponseSchema, ErrorResponseSchema, jsonSchema } from '@offhour/shared';
import { db } from '../lib/db.js';
import { requireRole } from '../lib/guards.js';

const adminRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.get(
    '/overview',
    {
      preHandler: [requireRole('ADMIN')],
      schema: {
        response: {
          200: jsonSchema(AdminOverviewResponseSchema),
          401: jsonSchema(ErrorResponseSchema),
          403: jsonSchema(ErrorResponseSchema),
        },
      },
    },
    async (_request, reply) => {
      const [
        usersTotal,
        customers,
        admins,
        categories,
        productsTotal,
        productsActive,
        variantsTotal,
        outOfStockVariants,
        orderStatusGroups,
        openReconciliations,
        resolvedReconciliations,
        confirmedRefundAgg,
      ] = await Promise.all([
        db.user.count(),
        db.user.count({ where: { role: 'CUSTOMER' } }),
        db.user.count({ where: { role: 'ADMIN' } }),
        db.category.count(),
        db.product.count(),
        db.product.count({ where: { isActive: true } }),
        db.productVariant.count(),
        db.productVariant.count({ where: { stock: { lte: 0 } } }),
        db.order.groupBy({ by: ['status'], _count: { _all: true } }),
        db.paymentReconciliation.count({ where: { status: 'OPEN' } }),
        db.paymentReconciliation.count({ where: { status: 'RESOLVED' } }),
        db.refund.aggregate({
          where: { status: 'SUCCESS' },
          _count: { _all: true },
          _sum: { amount: true },
        }),
      ]);

      const byStatus = {
        PENDING: 0,
        RAZORPAY_FAILED: 0,
        PAYMENT_PENDING: 0,
        PAYMENT_CONFIRMED: 0,
        CANCELLED: 0,
        FULFILLED: 0,
        REFUNDED: 0,
      };
      let ordersTotal = 0;
      for (const group of orderStatusGroups) {
        byStatus[group.status] = group._count._all;
        ordersTotal += group._count._all;
      }

      return reply.send({
        users: {
          total: usersTotal,
          customers,
          admins,
        },
        catalog: {
          categories,
          productsTotal,
          productsActive,
          productsInactive: Math.max(0, productsTotal - productsActive),
          variantsTotal,
          outOfStockVariants,
        },
        orders: {
          total: ordersTotal,
          byStatus,
        },
        reconciliations: {
          open: openReconciliations,
          resolved: resolvedReconciliations,
        },
        refunds: {
          confirmedCount: confirmedRefundAgg._count._all,
          confirmedTotalPaise: confirmedRefundAgg._sum.amount ?? 0,
        },
        generatedAt: new Date().toISOString(),
      });
    }
  );
};

export { adminRoutes };
export default adminRoutes;
