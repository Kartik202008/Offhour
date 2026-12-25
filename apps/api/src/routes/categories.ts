import { FastifyPluginAsync } from 'fastify';
import { z, ZodError } from 'zod';
import { CategoryQuerySchema, PaginatedResponseSchema, jsonSchema } from '@offhour/shared';
import { db } from '../lib/db.js';

const ErrorResponseSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.any().optional(),
  }),
  requestId: z.string(),
});

const CategoryItemSchema = z.object({
  id: z.string(),
  slug: z.string(),
  name: z.string(),
});

const categoryRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.get(
    '/',
    {
      schema: {
        querystring: {
          type: 'object',
          properties: {
            page: { type: 'string' },
            pageSize: { type: 'string' },
          },
        },
        response: {
          200: jsonSchema(PaginatedResponseSchema(CategoryItemSchema)),
          400: jsonSchema(ErrorResponseSchema),
        },
      },
    },
    async (request, reply) => {
      let query: z.infer<typeof CategoryQuerySchema>;
      try {
        query = CategoryQuerySchema.parse(request.query);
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

      const skip = (query.page - 1) * query.pageSize;
      const [items, total] = await Promise.all([
        db.category.findMany({
          skip,
          take: query.pageSize,
          orderBy: { name: 'asc' },
        }),
        db.category.count(),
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
};

export { categoryRoutes };
export default categoryRoutes;
