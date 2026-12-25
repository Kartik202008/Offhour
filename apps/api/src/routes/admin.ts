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
      ] = await Promise.all([
        db.user.count(),
        db.user.count({ where: { role: 'CUSTOMER' } }),
        db.user.count({ where: { role: 'ADMIN' } }),
        db.category.count(),
        db.product.count(),
        db.product.count({ where: { isActive: true } }),
        db.productVariant.count(),
        db.productVariant.count({ where: { stock: { lte: 0 } } }),
      ]);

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
        generatedAt: new Date().toISOString(),
      });
    }
  );
};

export { adminRoutes };
export default adminRoutes;
