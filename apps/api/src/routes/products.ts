import { FastifyPluginAsync } from 'fastify';
import { z, ZodError } from 'zod';
import {
  ProductQuerySchema,
  ProductsResponseSchema,
  ProductResponseSchema,
  jsonSchema,
} from '@offhour/shared';
import { db } from '../lib/db.js';

const ErrorResponseSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.any().optional(),
  }),
  requestId: z.string(),
});

const productRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.get(
    '/',
    {
      schema: {
        querystring: {
          type: 'object',
          properties: {
            categoryId: { type: 'string' },
            search: { type: 'string' },
            page: { type: 'string' },
            pageSize: { type: 'string' },
            sort: { type: 'string' },
            order: { type: 'string' },
          },
        },
        response: {
          200: jsonSchema(ProductsResponseSchema),
          400: jsonSchema(ErrorResponseSchema),
        },
      },
    },
    async (request, reply) => {
      let query: z.infer<typeof ProductQuerySchema>;
      try {
        query = ProductQuerySchema.parse(request.query);
      } catch (e) {
        if (e instanceof ZodError) {
          return reply.status(400).send({
            error: {
              code: 'VALIDATION_ERROR',
              message: 'Request validation failed',
              details: { validation: e.flatten() },
            },
            requestId: request.id,
          });
        }
        throw e;
      }

      const where: Record<string, unknown> = { isActive: true };
      if (query.categoryId) where.categoryId = query.categoryId;
      if (query.search) {
        where.OR = [
          { name: { contains: query.search, mode: 'insensitive' } },
          { description: { contains: query.search, mode: 'insensitive' } },
        ];
      }

      const orderBy: Record<string, string> = {};
      if (query.sort) orderBy[query.sort] = query.order;

      const skip = (query.page - 1) * query.pageSize;
      const [items, total] = await Promise.all([
        db.product.findMany({
          where,
          skip,
          take: query.pageSize,
          orderBy: Object.keys(orderBy).length ? orderBy : { createdAt: 'desc' },
          select: {
            id: true,
            slug: true,
            name: true,
            price: true,
            currency: true,
            categoryId: true,
            isActive: true,
            createdAt: true,
            updatedAt: true,
          },
        }),
        db.product.count({ where }),
      ]);

      const totalPages = Math.ceil(total / query.pageSize);
      return reply.send({
        items,
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages,
      });
    }
  );

  fastify.get(
    '/:slug',
    {
      schema: {
        params: {
          type: 'object',
          properties: { slug: { type: 'string' } },
          required: ['slug'],
        },
        response: {
          200: jsonSchema(ProductResponseSchema),
          404: jsonSchema(ErrorResponseSchema),
        },
      },
    },
    async (request, reply) => {
      const { slug } = request.params as { slug: string };

      const product = await db.product.findUnique({
        where: { slug },
        include: { variants: true, images: { orderBy: { position: 'asc' } } },
      });

      if (!product) {
        return reply.status(404).send({
          error: { code: 'NOT_FOUND', message: 'Product not found' },
          requestId: request.id,
        });
      }

      return reply.send({ product });
    }
  );
};

export { productRoutes };
export default productRoutes;
