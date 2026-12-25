import { FastifyPluginAsync } from 'fastify';
import { Prisma } from '@prisma/client';
import { z, ZodError } from 'zod';
import {
  AddWishlistItemSchema,
  ErrorCode,
  ErrorResponseSchema,
  WishlistItemResponseSchema,
  WishlistResponseSchema,
  jsonSchema,
} from '@offhour/shared';
import { db } from '../lib/db.js';
import { requireAuth } from '../lib/guards.js';

const ProductIdParamsSchema = z.object({
  productId: z.string().uuid(),
});

const wishlistInclude = {
  product: {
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
      images: {
        orderBy: [{ position: 'asc' as const }, { createdAt: 'asc' as const }],
        take: 1,
      },
      variants: {
        select: { stock: true },
      },
    },
  },
} satisfies Prisma.WishlistItemInclude;

type WishlistRowWithProduct = Prisma.WishlistItemGetPayload<{
  include: typeof wishlistInclude;
}>;

function formatWishlistItem(row: WishlistRowWithProduct) {
  const firstImg = row.product.images[0] ?? null;
  const inStock = row.product.variants.some((v) => v.stock > 0);

  return {
    id: row.id,
    productId: row.productId,
    createdAt: row.createdAt.toISOString(),
    product: {
      id: row.product.id,
      slug: row.product.slug,
      name: row.product.name,
      price: row.product.price,
      currency: row.product.currency,
      categoryId: row.product.categoryId,
      isActive: row.product.isActive,
      createdAt: row.product.createdAt.toISOString(),
      updatedAt: row.product.updatedAt.toISOString(),
      primaryImage: firstImg
        ? {
            id: firstImg.id,
            url: firstImg.url,
            alt: firstImg.alt,
            position: firstImg.position,
            productId: firstImg.productId,
            variantId: firstImg.variantId,
            createdAt: firstImg.createdAt.toISOString(),
          }
        : null,
      inStock,
    },
  };
}

const wishlistRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.get(
    '/',
    {
      preHandler: [requireAuth],
      schema: {
        response: {
          200: jsonSchema(WishlistResponseSchema),
          401: jsonSchema(ErrorResponseSchema),
        },
      },
    },
    async (request, reply) => {
      const rows = await db.wishlistItem.findMany({
        where: {
          userId: request.authUser!.id,
          product: { isActive: true },
        },
        include: wishlistInclude,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      });

      return reply.send({ items: rows.map(formatWishlistItem) });
    }
  );

  fastify.post(
    '/',
    {
      preHandler: [requireAuth],
      schema: {
        response: {
          200: jsonSchema(WishlistItemResponseSchema),
          201: jsonSchema(WishlistItemResponseSchema),
          400: jsonSchema(ErrorResponseSchema),
          401: jsonSchema(ErrorResponseSchema),
          404: jsonSchema(ErrorResponseSchema),
        },
      },
    },
    async (request, reply) => {
      let input: z.infer<typeof AddWishlistItemSchema>;
      try {
        input = AddWishlistItemSchema.parse(request.body);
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

      const userId = request.authUser!.id;
      const { productId } = input;

      try {
        const result = await db.$transaction(async (tx) => {
          const product = await tx.product.findFirst({
            where: { id: productId, isActive: true },
            select: { id: true },
          });
          if (!product) {
            return { kind: 'not_found' as const };
          }

          const existing = await tx.wishlistItem.findUnique({
            where: { userId_productId: { userId, productId } },
            include: wishlistInclude,
          });
          if (existing) {
            return { kind: 'existing' as const, item: existing };
          }

          const created = await tx.wishlistItem.create({
            data: { userId, productId },
            include: wishlistInclude,
          });
          return { kind: 'created' as const, item: created };
        });

        if (result.kind === 'not_found') {
          return reply.status(404).send({
            error: { code: ErrorCode.NOT_FOUND, message: 'Product not found' },
            requestId: request.id,
          });
        }

        const status = result.kind === 'created' ? 201 : 200;
        return reply.status(status).send({ item: formatWishlistItem(result.item) });
      } catch (err) {
        // Handle concurrent duplicate insert cleanly and return idempotent 200
        if (
          err instanceof Prisma.PrismaClientKnownRequestError &&
          err.code === 'P2002'
        ) {
          const raced = await db.wishlistItem.findUnique({
            where: { userId_productId: { userId, productId } },
            include: wishlistInclude,
          });
          if (raced) {
            return reply.status(200).send({ item: formatWishlistItem(raced) });
          }
        }
        throw err;
      }
    }
  );

  fastify.delete(
    '/:productId',
    {
      preHandler: [requireAuth],
      schema: {
        params: {
          type: 'object',
          properties: { productId: { type: 'string' } },
          required: ['productId'],
        },
        response: {
          204: { type: 'null' },
          400: jsonSchema(ErrorResponseSchema),
          401: jsonSchema(ErrorResponseSchema),
          404: jsonSchema(ErrorResponseSchema),
        },
      },
    },
    async (request, reply) => {
      let productId: string;
      try {
        productId = ProductIdParamsSchema.parse(request.params).productId;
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

      const userId = request.authUser!.id;
      const existing = await db.wishlistItem.findUnique({
        where: { userId_productId: { userId, productId } },
        select: { id: true },
      });

      if (!existing) {
        return reply.status(404).send({
          error: { code: ErrorCode.NOT_FOUND, message: 'Wishlist item not found' },
          requestId: request.id,
        });
      }

      await db.wishlistItem.delete({ where: { id: existing.id } });
      return reply.status(204).send();
    }
  );
};

export { wishlistRoutes };
export default wishlistRoutes;
