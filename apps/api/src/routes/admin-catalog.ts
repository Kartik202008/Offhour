import { FastifyPluginAsync } from 'fastify';
import { Prisma } from '@prisma/client';
import { z, ZodError } from 'zod';
import {
  AdminCategoryCreateSchema,
  AdminCategoryUpdateSchema,
  AdminProductCreateSchema,
  AdminProductImageCreateSchema,
  AdminProductImageReorderSchema,
  AdminProductImageUpdateSchema,
  AdminProductQuerySchema,
  AdminProductUpdateSchema,
  AdminStockAdjustmentInputSchema,
  AdminVariantCreateSchema,
  AdminVariantUpdateSchema,
  ErrorCode,
  ErrorResponseSchema,
  jsonSchema,
} from '@offhour/shared';
import { db } from '../lib/db.js';
import { requireRole } from '../lib/guards.js';

const UuidParamSchema = z.object({ id: z.string().uuid() });
const ProductIdParamSchema = z.object({ productId: z.string().uuid() });
const ProductImageParamSchema = z.object({
  productId: z.string().uuid(),
  imageId: z.string().uuid(),
});
const VariantIdParamSchema = z.object({ variantId: z.string().uuid() });

function serializeProductImage(img: {
  id: string;
  url: string;
  alt: string | null;
  position: number;
  productId: string | null;
  variantId: string | null;
  createdAt: Date;
}) {
  return {
    id: img.id,
    url: img.url,
    alt: img.alt,
    position: img.position,
    productId: img.productId,
    variantId: img.variantId,
    createdAt: img.createdAt.toISOString(),
  };
}

const AdjustmentListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

function isUniqueError(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
}

function sendValidationError(
  reply: { status: (code: number) => { send: (body: unknown) => unknown } },
  requestId: string,
  err: ZodError
) {
  return reply.status(400).send({
    error: {
      code: ErrorCode.VALIDATION_ERROR,
      message: 'Request validation failed',
      details: { validation: err.flatten() },
    },
    requestId,
  });
}

function serializeVariant(v: {
  id: string;
  sku: string;
  size: string;
  color: string;
  stock: number;
  priceAdj: number;
  isActive: boolean;
  productId: string;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: v.id,
    sku: v.sku,
    size: v.size,
    color: v.color,
    stock: v.stock,
    priceAdj: v.priceAdj,
    isActive: v.isActive,
    productId: v.productId,
    createdAt: v.createdAt.toISOString(),
    updatedAt: v.updatedAt.toISOString(),
  };
}

function serializeProduct(p: {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  price: number;
  mrpPrice: number | null;
  currency: string;
  categoryId: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: p.id,
    slug: p.slug,
    name: p.name,
    description: p.description,
    price: p.price,
    mrpPrice: p.mrpPrice,
    currency: p.currency,
    categoryId: p.categoryId,
    isActive: p.isActive,
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
  };
}

export const adminCatalogRoutes: FastifyPluginAsync = async (fastify) => {
  // ==================== CATEGORIES ====================

  fastify.get(
    '/categories',
    {
      preHandler: [requireRole('ADMIN')],
      schema: {
        response: {
          401: jsonSchema(ErrorResponseSchema),
          403: jsonSchema(ErrorResponseSchema),
        },
      },
    },
    async (_request, reply) => {
      const categories = await db.category.findMany({
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        include: { _count: { select: { products: true } } },
      });
      return reply.send({
        items: categories.map((c) => ({
          id: c.id,
          slug: c.slug,
          name: c.name,
          productCount: c._count.products,
        })),
      });
    }
  );

  fastify.post(
    '/categories',
    {
      preHandler: [requireRole('ADMIN')],
      schema: {
        response: {
          400: jsonSchema(ErrorResponseSchema),
          401: jsonSchema(ErrorResponseSchema),
          403: jsonSchema(ErrorResponseSchema),
          409: jsonSchema(ErrorResponseSchema),
        },
      },
    },
    async (request, reply) => {
      let input: z.infer<typeof AdminCategoryCreateSchema>;
      try {
        input = AdminCategoryCreateSchema.parse(request.body);
      } catch (e) {
        if (e instanceof ZodError) return sendValidationError(reply, request.id, e);
        throw e;
      }

      try {
        const category = await db.category.create({ data: input });
        return reply.status(201).send({ category });
      } catch (err) {
        if (isUniqueError(err)) {
          return reply.status(409).send({
            error: { code: ErrorCode.CONFLICT, message: 'Category slug already exists' },
            requestId: request.id,
          });
        }
        throw err;
      }
    }
  );

  fastify.patch(
    '/categories/:id',
    {
      preHandler: [requireRole('ADMIN')],
      schema: {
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
      let id: string;
      let input: z.infer<typeof AdminCategoryUpdateSchema>;
      try {
        id = UuidParamSchema.parse(request.params).id;
        input = AdminCategoryUpdateSchema.parse(request.body);
      } catch (e) {
        if (e instanceof ZodError) return sendValidationError(reply, request.id, e);
        throw e;
      }

      const existing = await db.category.findUnique({ where: { id } });
      if (!existing) {
        return reply.status(404).send({
          error: { code: ErrorCode.NOT_FOUND, message: 'Category not found' },
          requestId: request.id,
        });
      }

      try {
        const category = await db.category.update({ where: { id }, data: input });
        return reply.send({ category });
      } catch (err) {
        if (isUniqueError(err)) {
          return reply.status(409).send({
            error: { code: ErrorCode.CONFLICT, message: 'Category slug already exists' },
            requestId: request.id,
          });
        }
        throw err;
      }
    }
  );

  fastify.delete(
    '/categories/:id',
    {
      preHandler: [requireRole('ADMIN')],
      schema: {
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
      let id: string;
      try {
        id = UuidParamSchema.parse(request.params).id;
      } catch (e) {
        if (e instanceof ZodError) return sendValidationError(reply, request.id, e);
        throw e;
      }

      const existing = await db.category.findUnique({
        where: { id },
        include: { _count: { select: { products: true } } },
      });
      if (!existing) {
        return reply.status(404).send({
          error: { code: ErrorCode.NOT_FOUND, message: 'Category not found' },
          requestId: request.id,
        });
      }
      if (existing._count.products > 0) {
        return reply.status(409).send({
          error: {
            code: ErrorCode.CONFLICT,
            message: 'Cannot delete category with existing products',
          },
          requestId: request.id,
        });
      }

      await db.category.delete({ where: { id } });
      return reply.status(204).send();
    }
  );

  // ==================== PRODUCTS ====================

  fastify.get(
    '/products',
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
      let query: z.infer<typeof AdminProductQuerySchema>;
      try {
        query = AdminProductQuerySchema.parse(request.query);
      } catch (e) {
        if (e instanceof ZodError) return sendValidationError(reply, request.id, e);
        throw e;
      }

      const where: Prisma.ProductWhereInput = {};
      if (query.categoryId) where.categoryId = query.categoryId;
      if (query.isActive !== undefined) where.isActive = query.isActive;
      if (query.search) {
        where.OR = [
          { name: { contains: query.search, mode: 'insensitive' } },
          { slug: { contains: query.search, mode: 'insensitive' } },
          { variants: { some: { sku: { contains: query.search, mode: 'insensitive' } } } },
        ];
      }

      const [items, total] = await Promise.all([
        db.product.findMany({
          where,
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          include: {
            category: { select: { id: true, slug: true, name: true } },
            _count: { select: { variants: true } },
          },
        }),
        db.product.count({ where }),
      ]);

      return reply.send({
        items: items.map((p) => ({
          ...serializeProduct(p),
          category: p.category,
          variantCount: p._count.variants,
        })),
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.ceil(total / query.pageSize),
      });
    }
  );

  fastify.get(
    '/products/:id',
    {
      preHandler: [requireRole('ADMIN')],
      schema: {
        response: {
          400: jsonSchema(ErrorResponseSchema),
          401: jsonSchema(ErrorResponseSchema),
          403: jsonSchema(ErrorResponseSchema),
          404: jsonSchema(ErrorResponseSchema),
        },
      },
    },
    async (request, reply) => {
      let id: string;
      try {
        id = UuidParamSchema.parse(request.params).id;
      } catch (e) {
        if (e instanceof ZodError) return sendValidationError(reply, request.id, e);
        throw e;
      }

      const now = new Date();
      const product = await db.product.findUnique({
        where: { id },
        include: {
          category: { select: { id: true, slug: true, name: true } },
          variants: { orderBy: [{ color: 'asc' }, { size: 'asc' }, { sku: 'asc' }] },
          images: { orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] },
        },
      });
      if (!product) {
        return reply.status(404).send({
          error: { code: ErrorCode.NOT_FOUND, message: 'Product not found' },
          requestId: request.id,
        });
      }

      const variantIds = product.variants.map((v) => v.id);
      const activeRes =
        variantIds.length > 0
          ? await db.inventoryReservation.groupBy({
              by: ['variantId'],
              where: { variantId: { in: variantIds }, status: 'ACTIVE', expiresAt: { gt: now } },
              _sum: { quantity: true },
            })
          : [];
      const reservedMap = new Map(activeRes.map((r) => [r.variantId, r._sum.quantity ?? 0]));

      return reply.send({
        product: {
          ...serializeProduct(product),
          category: product.category,
          variants: product.variants.map((v) => {
            const activeReserved = reservedMap.get(v.id) ?? 0;
            return {
              ...serializeVariant(v),
              activeReserved,
              availableStock: Math.max(0, v.stock - activeReserved),
            };
          }),
          images: product.images.map((img) => ({
            id: img.id,
            url: img.url,
            alt: img.alt,
            position: img.position,
            productId: img.productId,
            variantId: img.variantId,
            createdAt: img.createdAt.toISOString(),
          })),
        },
      });
    }
  );

  fastify.post(
    '/products',
    {
      preHandler: [requireRole('ADMIN')],
      schema: {
        response: {
          400: jsonSchema(ErrorResponseSchema),
          401: jsonSchema(ErrorResponseSchema),
          403: jsonSchema(ErrorResponseSchema),
          409: jsonSchema(ErrorResponseSchema),
        },
      },
    },
    async (request, reply) => {
      let input: z.infer<typeof AdminProductCreateSchema>;
      try {
        input = AdminProductCreateSchema.parse(request.body);
      } catch (e) {
        if (e instanceof ZodError) return sendValidationError(reply, request.id, e);
        throw e;
      }

      const category = await db.category.findUnique({ where: { id: input.categoryId } });
      if (!category) {
        return reply.status(400).send({
          error: { code: ErrorCode.VALIDATION_ERROR, message: 'Referenced category does not exist' },
          requestId: request.id,
        });
      }

      if (input.mrpPrice !== undefined && input.mrpPrice !== null && input.mrpPrice < input.price) {
        return reply.status(400).send({
          error: {
            code: ErrorCode.VALIDATION_ERROR,
            message: 'MRP must be greater than or equal to the selling price',
          },
          requestId: request.id,
        });
      }

      try {
        const product = await db.product.create({
          data: {
            slug: input.slug,
            name: input.name,
            description: input.description ?? null,
            price: input.price,
            mrpPrice: input.mrpPrice ?? null,
            currency: input.currency.toUpperCase(),
            categoryId: input.categoryId,
            isActive: input.isActive,
          },
        });
        return reply.status(201).send({ product: serializeProduct(product) });
      } catch (err) {
        if (isUniqueError(err)) {
          return reply.status(409).send({
            error: { code: ErrorCode.CONFLICT, message: 'Product slug already exists' },
            requestId: request.id,
          });
        }
        throw err;
      }
    }
  );

  fastify.patch(
    '/products/:id',
    {
      preHandler: [requireRole('ADMIN')],
      schema: {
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
      let id: string;
      let input: z.infer<typeof AdminProductUpdateSchema>;
      try {
        id = UuidParamSchema.parse(request.params).id;
        input = AdminProductUpdateSchema.parse(request.body);
      } catch (e) {
        if (e instanceof ZodError) return sendValidationError(reply, request.id, e);
        throw e;
      }

      const existing = await db.product.findUnique({ where: { id } });
      if (!existing) {
        return reply.status(404).send({
          error: { code: ErrorCode.NOT_FOUND, message: 'Product not found' },
          requestId: request.id,
        });
      }

      if (input.categoryId) {
        const category = await db.category.findUnique({ where: { id: input.categoryId } });
        if (!category) {
          return reply.status(400).send({
            error: {
              code: ErrorCode.VALIDATION_ERROR,
              message: 'Referenced category does not exist',
            },
            requestId: request.id,
          });
        }
      }

      const effectivePrice = input.price ?? existing.price;
      const effectiveMrp = input.mrpPrice !== undefined ? input.mrpPrice : existing.mrpPrice;
      if (effectiveMrp !== null && effectiveMrp !== undefined && effectiveMrp < effectivePrice) {
        return reply.status(400).send({
          error: {
            code: ErrorCode.VALIDATION_ERROR,
            message: 'MRP must be greater than or equal to the selling price',
          },
          requestId: request.id,
        });
      }

      try {
        const product = await db.product.update({
          where: { id },
          data: {
            ...input,
            ...(input.currency ? { currency: input.currency.toUpperCase() } : {}),
          },
        });
        return reply.send({ product: serializeProduct(product) });
      } catch (err) {
        if (isUniqueError(err)) {
          return reply.status(409).send({
            error: { code: ErrorCode.CONFLICT, message: 'Product slug already exists' },
            requestId: request.id,
          });
        }
        throw err;
      }
    }
  );

  // Soft-deactivate product to preserve historical orders
  fastify.delete(
    '/products/:id',
    {
      preHandler: [requireRole('ADMIN')],
      schema: {
        response: {
          400: jsonSchema(ErrorResponseSchema),
          401: jsonSchema(ErrorResponseSchema),
          403: jsonSchema(ErrorResponseSchema),
          404: jsonSchema(ErrorResponseSchema),
        },
      },
    },
    async (request, reply) => {
      let id: string;
      try {
        id = UuidParamSchema.parse(request.params).id;
      } catch (e) {
        if (e instanceof ZodError) return sendValidationError(reply, request.id, e);
        throw e;
      }

      const existing = await db.product.findUnique({ where: { id } });
      if (!existing) {
        return reply.status(404).send({
          error: { code: ErrorCode.NOT_FOUND, message: 'Product not found' },
          requestId: request.id,
        });
      }

      const product = await db.product.update({
        where: { id },
        data: { isActive: false },
      });
      return reply.send({ product: serializeProduct(product) });
    }
  );

  // ==================== VARIANTS ====================

  fastify.post(
    '/products/:productId/variants',
    {
      preHandler: [requireRole('ADMIN')],
      schema: {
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
      let productId: string;
      let input: z.infer<typeof AdminVariantCreateSchema>;
      try {
        productId = ProductIdParamSchema.parse(request.params).productId;
        input = AdminVariantCreateSchema.parse(request.body);
      } catch (e) {
        if (e instanceof ZodError) return sendValidationError(reply, request.id, e);
        throw e;
      }

      const product = await db.product.findUnique({ where: { id: productId } });
      if (!product) {
        return reply.status(404).send({
          error: { code: ErrorCode.NOT_FOUND, message: 'Product not found' },
          requestId: request.id,
        });
      }

      const adminId = request.authUser!.id;
      try {
        const variant = await db.$transaction(async (tx) => {
          const created = await tx.productVariant.create({
            data: {
              productId,
              sku: input.sku,
              size: input.size,
              color: input.color,
              stock: input.stock,
              priceAdj: input.priceAdj,
              isActive: input.isActive,
            },
          });
          if (input.stock > 0) {
            await tx.inventoryAdjustment.create({
              data: {
                variantId: created.id,
                actorId: adminId,
                delta: input.stock,
                previousStock: 0,
                newStock: input.stock,
                reason: 'INITIAL_STOCK',
                note: 'Initial variant stock on creation',
              },
            });
          }
          return created;
        });
        return reply.status(201).send({ variant: serializeVariant(variant) });
      } catch (err) {
        if (isUniqueError(err)) {
          return reply.status(409).send({
            error: { code: ErrorCode.CONFLICT, message: 'Variant SKU already exists' },
            requestId: request.id,
          });
        }
        throw err;
      }
    }
  );

  fastify.patch(
    '/variants/:variantId',
    {
      preHandler: [requireRole('ADMIN')],
      schema: {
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
      let variantId: string;
      let input: z.infer<typeof AdminVariantUpdateSchema>;
      try {
        variantId = VariantIdParamSchema.parse(request.params).variantId;
        input = AdminVariantUpdateSchema.parse(request.body);
      } catch (e) {
        if (e instanceof ZodError) return sendValidationError(reply, request.id, e);
        throw e;
      }

      const existing = await db.productVariant.findUnique({ where: { id: variantId } });
      if (!existing) {
        return reply.status(404).send({
          error: { code: ErrorCode.NOT_FOUND, message: 'Variant not found' },
          requestId: request.id,
        });
      }

      try {
        const variant = await db.productVariant.update({
          where: { id: variantId },
          data: input,
        });
        return reply.send({ variant: serializeVariant(variant) });
      } catch (err) {
        if (isUniqueError(err)) {
          return reply.status(409).send({
            error: { code: ErrorCode.CONFLICT, message: 'Variant SKU already exists' },
            requestId: request.id,
          });
        }
        throw err;
      }
    }
  );

  // Soft-deactivate variant to preserve historical orders/reservations
  fastify.delete(
    '/variants/:variantId',
    {
      preHandler: [requireRole('ADMIN')],
      schema: {
        response: {
          400: jsonSchema(ErrorResponseSchema),
          401: jsonSchema(ErrorResponseSchema),
          403: jsonSchema(ErrorResponseSchema),
          404: jsonSchema(ErrorResponseSchema),
        },
      },
    },
    async (request, reply) => {
      let variantId: string;
      try {
        variantId = VariantIdParamSchema.parse(request.params).variantId;
      } catch (e) {
        if (e instanceof ZodError) return sendValidationError(reply, request.id, e);
        throw e;
      }

      const existing = await db.productVariant.findUnique({ where: { id: variantId } });
      if (!existing) {
        return reply.status(404).send({
          error: { code: ErrorCode.NOT_FOUND, message: 'Variant not found' },
          requestId: request.id,
        });
      }

      const variant = await db.productVariant.update({
        where: { id: variantId },
        data: { isActive: false },
      });
      return reply.send({ variant: serializeVariant(variant) });
    }
  );

  // ==================== ATOMIC STOCK ADJUSTMENTS ====================

  fastify.post(
    '/variants/:variantId/adjust-stock',
    {
      preHandler: [requireRole('ADMIN')],
      schema: {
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
      let variantId: string;
      let input: z.infer<typeof AdminStockAdjustmentInputSchema>;
      try {
        variantId = VariantIdParamSchema.parse(request.params).variantId;
        input = AdminStockAdjustmentInputSchema.parse(request.body);
      } catch (e) {
        if (e instanceof ZodError) return sendValidationError(reply, request.id, e);
        throw e;
      }

      const adminId = request.authUser!.id;
      const result = await db.$transaction(
        async (tx) => {
          const now = new Date();
          // Global lock order: ProductVariant -> InventoryReservation
          const locked = await tx.$queryRaw<{ id: string; stock: number }[]>(
            Prisma.sql`SELECT "id", "stock" FROM "ProductVariant" WHERE "id" = ${variantId} FOR UPDATE`
          );
          if (locked.length === 0) {
            return { kind: 'not_found' as const };
          }

          const previousStock = locked[0].stock;
          const newStock = previousStock + input.delta;

          if (newStock < 0) {
            return { kind: 'negative_stock' as const, previousStock, requestedStock: newStock };
          }

          // Lock active unexpired reservations before checking floor
          await tx.$queryRaw(
            Prisma.sql`SELECT "id" FROM "InventoryReservation" WHERE "variantId" = ${variantId} AND "status" = 'ACTIVE' AND "expiresAt" > ${now} ORDER BY "id" ASC FOR UPDATE`
          );
          const reservedAgg = await tx.inventoryReservation.aggregate({
            where: {
              variantId,
              status: 'ACTIVE',
              expiresAt: { gt: now },
            },
            _sum: { quantity: true },
          });
          const activeReserved = reservedAgg._sum.quantity ?? 0;

          if (newStock < activeReserved) {
            return {
              kind: 'below_reserved' as const,
              previousStock,
              activeReserved,
              requestedStock: newStock,
            };
          }

          const updatedVariant = await tx.productVariant.update({
            where: { id: variantId },
            data: { stock: newStock },
          });

          const adjustment = await tx.inventoryAdjustment.create({
            data: {
              variantId,
              actorId: adminId,
              delta: input.delta,
              previousStock,
              newStock,
              reason: input.reason,
              note: input.note ?? null,
            },
          });

          return { kind: 'ok' as const, variant: updatedVariant, adjustment, activeReserved };
        },
        {
          isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
          maxWait: 5000,
          timeout: 15000,
        }
      );

      if (result.kind === 'not_found') {
        return reply.status(404).send({
          error: { code: ErrorCode.NOT_FOUND, message: 'Variant not found' },
          requestId: request.id,
        });
      }

      if (result.kind === 'negative_stock') {
        return reply.status(409).send({
          error: {
            code: ErrorCode.CONFLICT,
            message: 'Stock cannot be adjusted below zero',
            details: {
              currentStock: result.previousStock,
              requestedStock: result.requestedStock,
            },
          },
          requestId: request.id,
        });
      }

      if (result.kind === 'below_reserved') {
        return reply.status(409).send({
          error: {
            code: ErrorCode.CONFLICT,
            message: 'Stock cannot fall below active, unexpired reservations',
            details: {
              currentStock: result.previousStock,
              activeReserved: result.activeReserved,
              requestedStock: result.requestedStock,
            },
          },
          requestId: request.id,
        });
      }

      return reply.send({
        variant: serializeVariant(result.variant),
        activeReserved: result.activeReserved,
        availableStock: Math.max(0, result.variant.stock - result.activeReserved),
        adjustment: {
          id: result.adjustment.id,
          variantId: result.adjustment.variantId,
          actorId: result.adjustment.actorId,
          delta: result.adjustment.delta,
          previousStock: result.adjustment.previousStock,
          newStock: result.adjustment.newStock,
          reason: result.adjustment.reason,
          note: result.adjustment.note,
          refundId: result.adjustment.refundId,
          createdAt: result.adjustment.createdAt.toISOString(),
        },
      });
    }
  );

  fastify.get(
    '/variants/:variantId/adjustments',
    {
      preHandler: [requireRole('ADMIN')],
      schema: {
        response: {
          400: jsonSchema(ErrorResponseSchema),
          401: jsonSchema(ErrorResponseSchema),
          403: jsonSchema(ErrorResponseSchema),
          404: jsonSchema(ErrorResponseSchema),
        },
      },
    },
    async (request, reply) => {
      let variantId: string;
      let query: z.infer<typeof AdjustmentListQuerySchema>;
      try {
        variantId = VariantIdParamSchema.parse(request.params).variantId;
        query = AdjustmentListQuerySchema.parse(request.query);
      } catch (e) {
        if (e instanceof ZodError) return sendValidationError(reply, request.id, e);
        throw e;
      }

      const exists = await db.productVariant.findUnique({
        where: { id: variantId },
        select: { id: true },
      });
      if (!exists) {
        return reply.status(404).send({
          error: { code: ErrorCode.NOT_FOUND, message: 'Variant not found' },
          requestId: request.id,
        });
      }

      const [items, total] = await Promise.all([
        db.inventoryAdjustment.findMany({
          where: { variantId },
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        }),
        db.inventoryAdjustment.count({ where: { variantId } }),
      ]);

      return reply.send({
        items: items.map((a) => ({
          id: a.id,
          variantId: a.variantId,
          actorId: a.actorId,
          delta: a.delta,
          previousStock: a.previousStock,
          newStock: a.newStock,
          reason: a.reason,
          note: a.note,
          refundId: a.refundId,
          createdAt: a.createdAt.toISOString(),
        })),
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.ceil(total / query.pageSize),
      });
    }
  );

  /* ---------- Product Images (ADMIN only, safe URLs, primary-image invariants) ---------- */

  fastify.post(
    '/products/:productId/images',
    {
      preHandler: [requireRole('ADMIN')],
      schema: {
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
      let productId: string;
      let input;
      try {
        productId = ProductIdParamSchema.parse(request.params).productId;
        input = AdminProductImageCreateSchema.parse(request.body);
      } catch (e) {
        if (e instanceof ZodError) return sendValidationError(reply, request.id, e);
        throw e;
      }

      const product = await db.product.findUnique({ where: { id: productId }, select: { id: true } });
      if (!product) {
        return reply.status(404).send({
          error: { code: ErrorCode.NOT_FOUND, message: 'Product not found' },
          requestId: request.id,
        });
      }

      const duplicate = await db.productImage.findFirst({
        where: { productId, variantId: null, url: input.url },
        select: { id: true },
      });
      if (duplicate) {
        return reply.status(409).send({
          error: { code: ErrorCode.CONFLICT, message: 'This image URL is already attached to the product' },
          requestId: request.id,
        });
      }

      const agg = await db.productImage.aggregate({
        where: { productId, variantId: null },
        _max: { position: true },
      });
      const nextPosition = (agg._max.position ?? -1) + 1;

      const created = await db.productImage.create({
        data: {
          productId,
          url: input.url,
          alt: input.alt ?? null,
          position: nextPosition,
        },
      });

      return reply.status(201).send({ image: serializeProductImage(created) });
    }
  );

  fastify.patch(
    '/products/:productId/images/:imageId',
    {
      preHandler: [requireRole('ADMIN')],
      schema: {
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
      let productId: string;
      let imageId: string;
      let input;
      try {
        const params = ProductImageParamSchema.parse(request.params);
        productId = params.productId;
        imageId = params.imageId;
        input = AdminProductImageUpdateSchema.parse(request.body);
      } catch (e) {
        if (e instanceof ZodError) return sendValidationError(reply, request.id, e);
        throw e;
      }

      const existing = await db.productImage.findFirst({
        where: { id: imageId, productId, variantId: null },
        select: { id: true, url: true },
      });
      if (!existing) {
        return reply.status(404).send({
          error: { code: ErrorCode.NOT_FOUND, message: 'Product image not found' },
          requestId: request.id,
        });
      }

      if (input.url !== undefined && input.url !== existing.url) {
        const duplicate = await db.productImage.findFirst({
          where: { productId, variantId: null, url: input.url, id: { not: imageId } },
          select: { id: true },
        });
        if (duplicate) {
          return reply.status(409).send({
            error: { code: ErrorCode.CONFLICT, message: 'Another image on this product already uses this URL' },
            requestId: request.id,
          });
        }
      }

      const updated = await db.productImage.update({
        where: { id: imageId },
        data: {
          ...(input.url !== undefined ? { url: input.url } : {}),
          ...(input.alt !== undefined ? { alt: input.alt } : {}),
        },
      });

      return reply.send({ image: serializeProductImage(updated) });
    }
  );

  fastify.post(
    '/products/:productId/images/reorder',
    {
      preHandler: [requireRole('ADMIN')],
      schema: {
        response: {
          400: jsonSchema(ErrorResponseSchema),
          401: jsonSchema(ErrorResponseSchema),
          403: jsonSchema(ErrorResponseSchema),
          404: jsonSchema(ErrorResponseSchema),
        },
      },
    },
    async (request, reply) => {
      let productId: string;
      let imageIds: string[];
      try {
        productId = ProductIdParamSchema.parse(request.params).productId;
        imageIds = AdminProductImageReorderSchema.parse(request.body).imageIds;
      } catch (e) {
        if (e instanceof ZodError) return sendValidationError(reply, request.id, e);
        throw e;
      }

      const existing = await db.productImage.findMany({
        where: { productId, variantId: null },
        select: { id: true },
      });
      if (existing.length === 0) {
        const product = await db.product.findUnique({ where: { id: productId }, select: { id: true } });
        return reply.status(product ? 400 : 404).send({
          error: {
            code: product ? ErrorCode.VALIDATION_ERROR : ErrorCode.NOT_FOUND,
            message: product ? 'Product has no images to reorder' : 'Product not found',
          },
          requestId: request.id,
        });
      }

      const existingSet = new Set(existing.map((i) => i.id));
      if (existing.length !== imageIds.length || imageIds.some((id) => !existingSet.has(id))) {
        return reply.status(400).send({
          error: {
            code: ErrorCode.VALIDATION_ERROR,
            message: 'imageIds must match the exact set of images attached to this product',
          },
          requestId: request.id,
        });
      }

      const images = await db.$transaction(async (tx) => {
        for (let idx = 0; idx < imageIds.length; idx++) {
          await tx.productImage.update({
            where: { id: imageIds[idx]! },
            data: { position: idx },
          });
        }
        return tx.productImage.findMany({
          where: { productId, variantId: null },
          orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
        });
      });

      return reply.send({ images: images.map(serializeProductImage) });
    }
  );

  fastify.delete(
    '/products/:productId/images/:imageId',
    {
      preHandler: [requireRole('ADMIN')],
      schema: {
        response: {
          400: jsonSchema(ErrorResponseSchema),
          401: jsonSchema(ErrorResponseSchema),
          403: jsonSchema(ErrorResponseSchema),
          404: jsonSchema(ErrorResponseSchema),
        },
      },
    },
    async (request, reply) => {
      let productId: string;
      let imageId: string;
      try {
        const params = ProductImageParamSchema.parse(request.params);
        productId = params.productId;
        imageId = params.imageId;
      } catch (e) {
        if (e instanceof ZodError) return sendValidationError(reply, request.id, e);
        throw e;
      }

      const existing = await db.productImage.findFirst({
        where: { id: imageId, productId, variantId: null },
        select: { id: true },
      });
      if (!existing) {
        return reply.status(404).send({
          error: { code: ErrorCode.NOT_FOUND, message: 'Product image not found' },
          requestId: request.id,
        });
      }

      const remaining = await db.$transaction(async (tx) => {
        await tx.productImage.delete({ where: { id: imageId } });
        const rest = await tx.productImage.findMany({
          where: { productId, variantId: null },
          orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
        });
        for (let idx = 0; idx < rest.length; idx++) {
          if (rest[idx]!.position !== idx) {
            await tx.productImage.update({
              where: { id: rest[idx]!.id },
              data: { position: idx },
            });
          }
        }
        return tx.productImage.findMany({
          where: { productId, variantId: null },
          orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
        });
      });

      return reply.send({ deleted: true, images: remaining.map(serializeProductImage) });
    }
  );
};

export default adminCatalogRoutes;
