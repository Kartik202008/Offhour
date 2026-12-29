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
        const normalizedSearch = query.search.replace(/\s+/g, ' ').trim();
        if (normalizedSearch.length > 0) {
          andClauses.push({
            OR: [
              { name: { contains: normalizedSearch, mode: 'insensitive' } },
              { description: { contains: normalizedSearch, mode: 'insensitive' } },
              { category: { name: { contains: normalizedSearch, mode: 'insensitive' } } },
              { category: { slug: { contains: normalizedSearch, mode: 'insensitive' } } },
              {
                variants: {
                  some: {
                    isActive: true,
                    sku: { contains: normalizedSearch, mode: 'insensitive' },
                  },
                },
              },
            ],
          });
        }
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

  /**
   * GET /api/v1/products/search
   * Lightweight, validated global search endpoint for storefront autocomplete & search page.
   * Registered before /:slug so "search" is never matched as a product slug.
   */
  const SearchQuerySchema = z.object({
    q: z
      .string()
      .transform((v) => v.replace(/\s+/g, ' ').trim())
      .refine((v) => v.length >= 1 && v.length <= 120, 'Search query must be between 1 and 120 characters'),
    categorySlug: z.string().trim().max(120).optional(),
    sort: z.enum(['price', 'name', 'createdAt']).optional(),
    order: z.enum(['asc', 'desc']).default('asc'),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(50).default(12),
  });

  fastify.get(
    '/search',
    {
      schema: {
        response: {
          400: jsonSchema(ErrorResponseSchema),
        },
      },
    },
    async (request, reply) => {
      const parsed = SearchQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        return reply.status(400).send({
          error: {
            code: ErrorCode.VALIDATION_ERROR,
            message: 'Invalid search query',
            details: { validation: parsed.error.flatten() },
          },
          requestId: request.id,
        });
      }

      const { q, categorySlug, sort, order, page, pageSize } = parsed.data;
      const where: Prisma.ProductWhereInput = {
        AND: [
          { isActive: true },
          ...(categorySlug ? [{ category: { slug: categorySlug } }] : []),
          {
            OR: [
              { name: { contains: q, mode: 'insensitive' } },
              { description: { contains: q, mode: 'insensitive' } },
              { category: { name: { contains: q, mode: 'insensitive' } } },
              { category: { slug: { contains: q, mode: 'insensitive' } } },
              {
                variants: {
                  some: {
                    isActive: true,
                    sku: { contains: q, mode: 'insensitive' },
                  },
                },
              },
            ],
          },
        ],
      };

      const orderBy: Prisma.ProductOrderByWithRelationInput[] = sort
        ? [{ [sort]: order }, { id: 'asc' }]
        : [{ createdAt: 'desc' }, { id: 'asc' }];

      const [items, total] = await Promise.all([
        db.product.findMany({
          where,
          skip: (page - 1) * pageSize,
          take: pageSize,
          orderBy,
          select: {
            id: true,
            slug: true,
            name: true,
            price: true,
            mrpPrice: true,
            currency: true,
            category: { select: { slug: true, name: true } },
            images: {
              where: { variantId: null },
              orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
              take: 1,
              select: { url: true, alt: true },
            },
          },
        }),
        db.product.count({ where }),
      ]);

      return reply
        .header('cache-control', 'public, max-age=30, stale-while-revalidate=60')
        .send({
          query: q,
          items: items.map((p) => ({
            id: p.id,
            slug: p.slug,
            name: p.name,
            price: p.price,
            mrpPrice: p.mrpPrice,
            currency: p.currency,
            category: p.category,
            primaryImage: p.images[0] ?? null,
          })),
          page,
          pageSize,
          total,
          totalPages: total === 0 ? 0 : Math.ceil(total / pageSize),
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
