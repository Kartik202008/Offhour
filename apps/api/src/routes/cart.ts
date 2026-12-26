import { FastifyPluginAsync } from 'fastify';
import { Prisma } from '@prisma/client';
import { z, ZodError } from 'zod';
import {
  CartSchema,
  CartItemSchema,
  CartItemInputSchema,
  jsonSchema,
  ErrorCode,
  ErrorResponseSchema,
} from '@offhour/shared';
import { db } from '../lib/db.js';
import { requireAuth } from '../lib/guards.js';

const MAX_QUANTITY_PER_ITEM = 10;

// Local response schema with variant details (Prisma types kept separate from shared contracts)
const CartItemWithVariantSchema = CartItemSchema.extend({
  variant: z.object({
    id: z.string().uuid(),
    sku: z.string(),
    size: z.string(),
    color: z.string(),
    stock: z.number().int(),
    priceAdj: z.number().int(),
    product: z.object({
      id: z.string().uuid(),
      name: z.string(),
      price: z.number().int(),
      currency: z.string(),
      isActive: z.boolean(),
    }),
  }),
});

type CartItemWithVariant = z.infer<typeof CartItemWithVariantSchema>;

const CartWithItemsSchema = z.object({
  cart: CartSchema,
  items: z.array(CartItemWithVariantSchema),
  totalAmount: z.number().int().nonnegative().describe('Total cart value in minor units (paise)'),
});

const ItemIdParamsSchema = z.object({
  itemId: z.string().uuid(),
});

const MAX_TX_RETRIES = 4;

function isRetryableCartConflict(err: unknown): boolean {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError)) return false;
  return err.code === 'P2034' || err.code === 'P2002';
}

async function runCartTx<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  let attempt = 0;
  for (;;) {
    try {
      return await db.$transaction(fn, {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      });
    } catch (err) {
      attempt += 1;
      if (isRetryableCartConflict(err) && attempt < MAX_TX_RETRIES) {
        await new Promise((r) => setTimeout(r, 15 * attempt + Math.floor(Math.random() * 20)));
        continue;
      }
      throw err;
    }
  }
}

async function getOrCreateCart(tx: Prisma.TransactionClient, userId: string) {
  let cart = await tx.cart.findUnique({ where: { userId } });
  if (cart) return cart;

  try {
    cart = await tx.cart.create({ data: { userId } });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      cart = await tx.cart.findUnique({ where: { userId } });
      if (cart) return cart;
    }
    throw err;
  }
  return cart;
}

function formatCartItemWithVariant(row: {
  id: string;
  cartId: string;
  variantId: string;
  quantity: number;
  createdAt: Date;
  updatedAt: Date;
  variant: {
    id: string;
    sku: string;
    size: string;
    color: string;
    stock: number;
    priceAdj: number;
    product: {
      id: string;
      name: string;
      price: number;
      currency: string;
      isActive: boolean;
    };
  };
}): CartItemWithVariant {
  return {
    id: row.id,
    cartId: row.cartId,
    variantId: row.variantId,
    quantity: row.quantity,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    variant: {
      id: row.variant.id,
      sku: row.variant.sku,
      size: row.variant.size,
      color: row.variant.color,
      stock: row.variant.stock,
      priceAdj: row.variant.priceAdj,
      product: {
        id: row.variant.product.id,
        name: row.variant.product.name,
        price: row.variant.product.price,
        currency: row.variant.product.currency,
        isActive: row.variant.product.isActive,
      },
    },
  };
}

const cartRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.get(
    '/',
    {
      preHandler: [requireAuth],
      schema: {
        response: {
          200: jsonSchema(CartWithItemsSchema),
          401: jsonSchema(ErrorResponseSchema),
        },
      },
    },
    async (request, reply) => {
      const userId = request.authUser!.id;

      const result = await runCartTx(async (tx) => {
        // Lock cart row (position 1)
        const cart = await getOrCreateCart(tx, userId);

        // Lock cart item rows (position 2)
        const items = await tx.cartItem.findMany({
          where: { cartId: cart.id },
          include: {
            variant: {
              include: {
                product: true,
              },
            },
          },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        });

        return { cart, items };
      });

      const itemsWithVariant = result.items.map(formatCartItemWithVariant);
      const totalAmount = itemsWithVariant.reduce(
        (sum, item) =>
          sum + Math.max(0, item.variant.product.price + item.variant.priceAdj) * item.quantity,
        0
      );

      return reply.send({
        cart: {
          id: result.cart.id,
          userId: result.cart.userId,
          createdAt: result.cart.createdAt.toISOString(),
          updatedAt: result.cart.updatedAt.toISOString(),
        },
        items: itemsWithVariant,
        totalAmount,
      });
    }
  );

  fastify.post(
    '/items',
    {
      preHandler: [requireAuth],
      schema: {
        body: {
          type: 'object',
          properties: {
            variantId: { type: 'string' },
            quantity: { type: 'integer' },
          },
          required: ['variantId'],
        },
        response: {
          200: jsonSchema(CartWithItemsSchema),
          400: jsonSchema(ErrorResponseSchema),
          401: jsonSchema(ErrorResponseSchema),
          404: jsonSchema(ErrorResponseSchema),
          409: jsonSchema(ErrorResponseSchema),
        },
      },
    },
    async (request, reply) => {
      let input: z.infer<typeof CartItemInputSchema>;
      try {
        input = CartItemInputSchema.parse(request.body);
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
      const { variantId, quantity } = input;

      const result = await runCartTx(async (tx) => {
        // Lock cart row (position 1)
        const cart = await getOrCreateCart(tx, userId);

        // Lock cart item rows for this cart (position 2)
        const existingItem = await tx.cartItem.findFirst({
          where: { cartId: cart.id, variantId },
        });

        // Lock product variant row (position 3)
        const variant = await tx.productVariant.findUnique({
          where: { id: variantId },
          include: { product: true },
        });

        if (!variant) {
          return { kind: 'not_found' as const };
        }

        if (!variant.product.isActive || !variant.isActive) {
          return { kind: 'inactive_product' as const };
        }

        const newQuantity = (existingItem?.quantity ?? 0) + quantity;
        if (newQuantity > MAX_QUANTITY_PER_ITEM) {
          return { kind: 'quantity_exceeds_max' as const, max: MAX_QUANTITY_PER_ITEM };
        }

        if (variant.stock < newQuantity) {
          return { kind: 'insufficient_stock' as const, available: variant.stock };
        }

        let cartItem;
        if (existingItem) {
          cartItem = await tx.cartItem.update({
            where: { id: existingItem.id },
            data: { quantity: newQuantity },
          });
        } else {
          cartItem = await tx.cartItem.create({
            data: { cartId: cart.id, variantId, quantity },
          });
        }

        return { kind: 'ok' as const, item: cartItem, cart };
      });

      if (result.kind === 'not_found') {
        return reply.status(404).send({
          error: { code: ErrorCode.NOT_FOUND, message: 'Product variant not found' },
          requestId: request.id,
        });
      }

      if (result.kind === 'inactive_product') {
        return reply.status(400).send({
          error: {
            code: ErrorCode.VALIDATION_ERROR,
            message: 'Product variant is not available',
          },
          requestId: request.id,
        });
      }

      if (result.kind === 'quantity_exceeds_max') {
        return reply.status(400).send({
          error: {
            code: ErrorCode.VALIDATION_ERROR,
            message: `Quantity exceeds maximum of ${result.max} per item`,
          },
          requestId: request.id,
        });
      }

      if (result.kind === 'insufficient_stock') {
        return reply.status(409).send({
          error: {
            code: ErrorCode.CONFLICT,
            message: 'Insufficient stock',
            details: { available: result.available },
          },
          requestId: request.id,
        });
      }

      // Re-fetch full cart with variant details for response
      const fullCart = await runCartTx(async (tx) => {
        const cart = await tx.cart.findUnique({
          where: { id: result.cart.id },
        });
        if (!cart) throw new Error('Cart not found after update');

        const items = await tx.cartItem.findMany({
          where: { cartId: cart.id },
          include: {
            variant: {
              include: {
                product: true,
              },
            },
          },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        });

        return { cart, items };
      });

      const itemsWithVariant = fullCart.items.map(formatCartItemWithVariant);
      const totalAmount = itemsWithVariant.reduce(
        (sum, item) =>
          sum + Math.max(0, item.variant.product.price + item.variant.priceAdj) * item.quantity,
        0
      );

      return reply.send({
        cart: {
          id: fullCart.cart.id,
          userId: fullCart.cart.userId,
          createdAt: fullCart.cart.createdAt.toISOString(),
          updatedAt: fullCart.cart.updatedAt.toISOString(),
        },
        items: itemsWithVariant,
        totalAmount,
      });
    }
  );

  fastify.patch(
    '/items/:itemId',
    {
      preHandler: [requireAuth],
      schema: {
        params: {
          type: 'object',
          properties: { itemId: { type: 'string' } },
          required: ['itemId'],
        },
        body: {
          type: 'object',
          properties: {
            quantity: { type: 'integer' },
          },
          required: ['quantity'],
        },
        response: {
          200: jsonSchema(CartWithItemsSchema),
          400: jsonSchema(ErrorResponseSchema),
          401: jsonSchema(ErrorResponseSchema),
          404: jsonSchema(ErrorResponseSchema),
          409: jsonSchema(ErrorResponseSchema),
        },
      },
    },
    async (request, reply) => {
      let itemId: string;
      let quantity: number;
      try {
        itemId = ItemIdParamsSchema.parse(request.params).itemId;
        const body = z.object({ quantity: z.number().int().min(1).max(MAX_QUANTITY_PER_ITEM) }).parse(request.body);
        quantity = body.quantity;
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

      const result = await runCartTx(async (tx) => {
        // Lock cart row (position 1)
        const cart = await tx.cart.findUnique({ where: { userId } });
        if (!cart) {
          return { kind: 'not_found' as const };
        }

        // Lock cart item row (position 2)
        const existingItem = await tx.cartItem.findFirst({
          where: { id: itemId, cartId: cart.id },
        });

        if (!existingItem) {
          return { kind: 'item_not_found' as const };
        }

        // Lock product variant row (position 3)
        const variant = await tx.productVariant.findUnique({
          where: { id: existingItem.variantId },
          include: { product: true },
        });

        if (!variant) {
          return { kind: 'variant_not_found' as const };
        }

        if (!variant.product.isActive || !variant.isActive) {
          return { kind: 'inactive_product' as const };
        }

        if (variant.stock < quantity) {
          return { kind: 'insufficient_stock' as const, available: variant.stock };
        }

        const updated = await tx.cartItem.update({
          where: { id: itemId },
          data: { quantity },
        });

        return { kind: 'ok' as const, item: updated, cart };
      });

      if (result.kind === 'not_found') {
        return reply.status(404).send({
          error: { code: ErrorCode.NOT_FOUND, message: 'Cart not found' },
          requestId: request.id,
        });
      }

      if (result.kind === 'item_not_found') {
        return reply.status(404).send({
          error: { code: ErrorCode.NOT_FOUND, message: 'Cart item not found' },
          requestId: request.id,
        });
      }

      if (result.kind === 'variant_not_found') {
        return reply.status(404).send({
          error: { code: ErrorCode.NOT_FOUND, message: 'Product variant not found' },
          requestId: request.id,
        });
      }

      if (result.kind === 'inactive_product') {
        return reply.status(400).send({
          error: {
            code: ErrorCode.VALIDATION_ERROR,
            message: 'Product variant is not available',
          },
          requestId: request.id,
        });
      }

      if (result.kind === 'insufficient_stock') {
        return reply.status(409).send({
          error: {
            code: ErrorCode.CONFLICT,
            message: 'Insufficient stock',
            details: { available: result.available },
          },
          requestId: request.id,
        });
      }

      const fullCart = await runCartTx(async (tx) => {
        const cart = await tx.cart.findUnique({
          where: { id: result.cart.id },
        });
        if (!cart) throw new Error('Cart not found after update');

        const items = await tx.cartItem.findMany({
          where: { cartId: cart.id },
          include: {
            variant: {
              include: {
                product: true,
              },
            },
          },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        });

        return { cart, items };
      });

      const itemsWithVariant = fullCart.items.map(formatCartItemWithVariant);
      const totalAmount = itemsWithVariant.reduce(
        (sum, item) =>
          sum + Math.max(0, item.variant.product.price + item.variant.priceAdj) * item.quantity,
        0
      );

      return reply.send({
        cart: {
          id: fullCart.cart.id,
          userId: fullCart.cart.userId,
          createdAt: fullCart.cart.createdAt.toISOString(),
          updatedAt: fullCart.cart.updatedAt.toISOString(),
        },
        items: itemsWithVariant,
        totalAmount,
      });
    }
  );

  fastify.delete(
    '/items/:itemId',
    {
      preHandler: [requireAuth],
      schema: {
        params: {
          type: 'object',
          properties: { itemId: { type: 'string' } },
          required: ['itemId'],
        },
        response: {
          204: { type: 'null' },
          401: jsonSchema(ErrorResponseSchema),
          404: jsonSchema(ErrorResponseSchema),
        },
      },
    },
    async (request, reply) => {
      let itemId: string;
      try {
        itemId = ItemIdParamsSchema.parse(request.params).itemId;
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

      const result = await runCartTx(async (tx) => {
        // Lock cart row (position 1)
        const cart = await tx.cart.findUnique({ where: { userId } });
        if (!cart) {
          return { kind: 'not_found' as const };
        }

        // Lock cart item row (position 2)
        const existingItem = await tx.cartItem.findFirst({
          where: { id: itemId, cartId: cart.id },
        });

        if (!existingItem) {
          return { kind: 'item_not_found' as const };
        }

        await tx.cartItem.delete({ where: { id: itemId } });

        return { kind: 'ok' as const };
      });

      if (result.kind === 'not_found') {
        return reply.status(404).send({
          error: { code: ErrorCode.NOT_FOUND, message: 'Cart not found' },
          requestId: request.id,
        });
      }

      if (result.kind === 'item_not_found') {
        return reply.status(404).send({
          error: { code: ErrorCode.NOT_FOUND, message: 'Cart item not found' },
          requestId: request.id,
        });
      }

      return reply.status(204).send();
    }
  );

  fastify.delete(
    '/',
    {
      preHandler: [requireAuth],
      schema: {
        response: {
          204: { type: 'null' },
          401: jsonSchema(ErrorResponseSchema),
          404: jsonSchema(ErrorResponseSchema),
        },
      },
    },
    async (request, reply) => {
      const userId = request.authUser!.id;

      const result = await runCartTx(async (tx) => {
        // Lock cart row (position 1)
        const cart = await tx.cart.findUnique({ where: { userId } });
        if (!cart) {
          return { kind: 'not_found' as const };
        }

        // Delete cart items (position 2 - cascades via FK)
        await tx.cartItem.deleteMany({ where: { cartId: cart.id } });

        // Delete cart
        await tx.cart.delete({ where: { id: cart.id } });

        return { kind: 'ok' as const };
      });

      if (result.kind === 'not_found') {
        return reply.status(404).send({
          error: { code: ErrorCode.NOT_FOUND, message: 'Cart not found' },
          requestId: request.id,
        });
      }

      return reply.status(204).send();
    }
  );
};

export { cartRoutes };
export default cartRoutes;
