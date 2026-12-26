import { FastifyPluginAsync } from 'fastify';
import { Prisma } from '@prisma/client';
import { z, ZodError } from 'zod';
import {
  ErrorCode,
  ErrorResponseSchema,
  ProductQuerySchema,
  ProductsResponseSchema,
  ProductResponseSchema,
  RelatedProductsQuerySchema,
  RelatedProductsResponseSchema,
  jsonSchema,
} from '@offhour/shared';
import { db } from '../lib/db.js';

const productRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.get(
    '/',
    {
      schema: {
        querystring: {
          type: 'object',
          properties: {
            categoryId: { type: 'string' },
            categorySlug: { type: 'string' },
            search: { type: 'string' },
            minPrice: { type: 'string' },
            maxPrice: { type: 'string' },
            size: { type: 'string' },
            color: { type: 'string' },
            inStock: { type: 'string' },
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

      const andClauses: Prisma.ProductWhereInput[] = [{ isActive: true }];

      if (query.categoryId) {
        andClauses.push({ categoryId: query.categoryId });
      }

      if (query.categorySlug) {
        andClauses.push({ category: { slug: query.categorySlug } });
      }

      if (query.search) {
        andClauses.push({
          OR: [
            { name: { contains: query.search, mode: 'insensitive' } },
            { description: { contains: query.search, mode: 'insensitive' } },
            {
              variants: {
                some: { sku: { contains: query.search, mode: 'insensitive' } },
              },
            },
          ],
        });
      }

      if (query.minPrice !== undefined || query.maxPrice !== undefined) {
        const priceFilter: Prisma.IntFilter = {};
        if (query.minPrice !== undefined) priceFilter.gte = query.minPrice;
        if (query.maxPrice !== undefined) priceFilter.lte = query.maxPrice;
        andClauses.push({ price: priceFilter });
      }

      const variantMatch: Prisma.ProductVariantWhereInput = {};
      if (query.size) {
        variantMatch.size = { equals: query.size, mode: 'insensitive' };
      }
      if (query.color) {
        variantMatch.color = { equals: query.color, mode: 'insensitive' };
      }

      if (query.inStock === true) {
        variantMatch.isActive = true;
        variantMatch.stock = { gt: 0 };
        andClauses.push({ variants: { some: variantMatch } });
      } else if (query.inStock === false) {
        if (Object.keys(variantMatch).length > 0) {
          variantMatch.isActive = true;
          andClauses.push({ variants: { some: variantMatch } });
        }
        andClauses.push({
          NOT: { variants: { some: { isActive: true, stock: { gt: 0 } } } },
        });
      } else if (Object.keys(variantMatch).length > 0) {
        variantMatch.isActive = true;
        andClauses.push({ variants: { some: variantMatch } });
      }

      const where: Prisma.ProductWhereInput = { AND: andClauses };

      const orderBy: Prisma.ProductOrderByWithRelationInput[] = query.sort
        ? [{ [query.sort]: query.order }, { id: 'asc' }]
        : [{ createdAt: 'desc' }, { id: 'asc' }];

      const skip = (query.page - 1) * query.pageSize;
      const [items, total] = await Promise.all([
        db.product.findMany({
          where,
          skip,
          take: query.pageSize,
          orderBy,
          select: {
            id: true,
            slug: true,
            name: true,
            price: true,
            mrpPrice: true,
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

      const product = await db.product.findFirst({
        where: { slug, isActive: true },
        include: {
          category: { select: { id: true, slug: true, name: true } },
          variants: {
            where: { isActive: true },
            orderBy: [{ color: 'asc' }, { size: 'asc' }, { sku: 'asc' }],
          },
          images: {
            orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
          },
        },
      });

      if (!product) {
        return reply.status(404).send({
          error: { code: ErrorCode.NOT_FOUND, message: 'Product not found' },
          requestId: request.id,
        });
      }

      const totalStock = product.variants.reduce((sum, v) => sum + v.stock, 0);
      const inStock = totalStock > 0;

      return reply.send({
        product: {
          ...product,
          totalStock,
          inStock,
        },
      });
    }
  );

  fastify.get(
    '/:slug/related',
    {
      schema: {
        params: {
          type: 'object',
          properties: { slug: { type: 'string' } },
          required: ['slug'],
        },
        querystring: {
          type: 'object',
          properties: {
            limit: { type: 'string' },
          },
        },
        response: {
          200: jsonSchema(RelatedProductsResponseSchema),
          400: jsonSchema(ErrorResponseSchema),
          404: jsonSchema(ErrorResponseSchema),
        },
      },
    },
    async (request, reply) => {
      const { slug } = request.params as { slug: string };

      let query: z.infer<typeof RelatedProductsQuerySchema>;
      try {
        query = RelatedProductsQuerySchema.parse(request.query);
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

      const source = await db.product.findFirst({
        where: { slug, isActive: true },
        select: { id: true, categoryId: true },
      });

      if (!source) {
        return reply.status(404).send({
          error: { code: ErrorCode.NOT_FOUND, message: 'Product not found' },
          requestId: request.id,
        });
      }

      const items = await db.product.findMany({
        where: {
          isActive: true,
          categoryId: source.categoryId,
          id: { not: source.id },
        },
        take: query.limit,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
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
      });

      return reply.send({ items });
    }
  );
};

export { productRoutes };
export default productRoutes;
