import { FastifyPluginAsync } from 'fastify';
import { Prisma } from '@prisma/client';
import { z, ZodError } from 'zod';
import crypto from 'crypto';
import {
  CancelOrderInputSchema,
  OrdersResponseSchema,
  ErrorCode,
  ErrorResponseSchema,
  jsonSchema,
} from '@offhour/shared';
import { db } from '../lib/db.js';
import { requireAuth } from '../lib/guards.js';
import { enqueueOrderNotification } from '../lib/notifications.js';
import {
  isOrderEligibleForRewardVoucher,
  isVoucherSourceOrderEligible,
  restoreRedeemedVoucherForOrder,
  revokeUnusedIssuedVoucherForOrder,
} from '../lib/vouchers.js';

const MAX_TX_RETRIES = 4;
const RESERVATION_TTL_MINUTES = 15;
const COD_RESERVATION_TTL_DAYS = 30;
const MAX_QUANTITY_PER_ITEM = 10;

interface AddressSnapshot {
  recipientName: string;
  phone: string;
  line1: string;
  line2: string | null;
  city: string;
  state: string;
  postalCode: string;
  country: string;
}

/**
 * Retry strictly on transient PostgreSQL concurrency errors:
 * - Prisma P2034 (write conflict / serialization failure)
 * - PostgreSQL 40P01 (deadlock detected)
 * - PostgreSQL 40001 (serialization failure)
 * - Prisma P2002 strictly on orderNumber or [userId, idempotencyKey] race
 */
function isRetryableOrderConflict(err: unknown): boolean {
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2034') return true;
    const metaCode = typeof err.meta?.code === 'string' ? err.meta.code : '';
    if (metaCode === '40P01' || metaCode === '40001') return true;
    if (err.code === 'P2002') {
      const target = Array.isArray(err.meta?.target)
        ? err.meta.target.join(',')
        : String(err.meta?.target ?? '');
      if (target.includes('orderNumber') || target.includes('idempotencyKey')) {
        return true;
      }
    }
  }
  const msg = err instanceof Error ? err.message : '';
  return /\b(40P01|40001|deadlock detected)\b/i.test(msg);
}

/**
 * Run a transaction using ReadCommitted + explicit SELECT ... FOR UPDATE row locks.
 * ReadCommitted ensures waiters immediately observe committed rows (e.g., an Order
 * and InventoryReservation just created by a concurrent request) after lock release,
 * while global lock ordering prevents deadlocks:
 *   1. Cart row (checkout only)
 *   2. ProductVariant rows (ascending id)
 *   3. Order rows (ascending id)
 *   4. InventoryReservation rows (ascending id)
 */
async function runOrderTx<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  let attempt = 0;
  for (;;) {
    try {
      return await db.$transaction(fn, {
        isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
        maxWait: 5000,
        timeout: 15000,
      });
    } catch (err) {
      attempt += 1;
      if (isRetryableOrderConflict(err) && attempt < MAX_TX_RETRIES) {
        await new Promise((r) => setTimeout(r, 15 * attempt + Math.floor(Math.random() * 25)));
        continue;
      }
      throw err;
    }
  }
}

function generateOrderNumber(): string {
  const now = new Date();
  const dateStr = now.toISOString().slice(0, 10).replace(/-/g, '');
  const random = crypto.randomInt(0, 1_000_000).toString().padStart(6, '0');
  return `OH-${dateStr}-${random}`;
}

function toAddressSnapshot(addr: {
  recipientName: string;
  phone: string;
  line1: string;
  line2: string | null;
  city: string;
  state: string;
  postalCode: string;
  country: string;
}): AddressSnapshot {
  return {
    recipientName: addr.recipientName,
    phone: addr.phone,
    line1: addr.line1,
    line2: addr.line2 ?? null,
    city: addr.city,
    state: addr.state,
    postalCode: addr.postalCode,
    country: addr.country,
  };
}

function addressesMatch(a: AddressSnapshot, raw: unknown): boolean {
  if (!raw || typeof raw !== 'object') return false;
  const b = raw as Partial<AddressSnapshot>;
  return (
    a.recipientName === b.recipientName &&
    a.phone === b.phone &&
    a.line1 === b.line1 &&
    (a.line2 ?? null) === (b.line2 ?? null) &&
    a.city === b.city &&
    a.state === b.state &&
    a.postalCode === b.postalCode &&
    a.country === b.country
  );
}

function computeRequestFingerprint(params: {
  items: { variantId: string; quantity: number }[];
  addressId: string;
  paymentMethod?: string;
  voucherCode?: string;
}): string {
  const sortedItems = params.items
    .map((i) => ({ variantId: i.variantId, quantity: i.quantity }))
    .sort((a, b) => a.variantId.localeCompare(b.variantId));
  const payload = JSON.stringify({
    items: sortedItems,
    addressId: params.addressId,
    ...(params.paymentMethod && params.paymentMethod !== 'ONLINE'
      ? { paymentMethod: params.paymentMethod }
      : {}),
    ...(params.voucherCode ? { voucherCode: params.voucherCode.toUpperCase() } : {}),
  });
  return crypto.createHash('sha256').update(payload).digest('hex');
}

function serializeOrder(order: {
  id: string;
  userId: string;
  orderNumber: string;
  status: string;
  paymentStatus: string;
  paymentMethod?: string;
  subtotalAmount?: number | null;
  discountAmount?: number;
  appliedVoucherCode?: string | null;
  totalAmount: number;
  currency: string;
  addressSnapshot: unknown;
  idempotencyKey: string | null;
  requestFingerprint: string | null;
  razorpayReceipt: string | null;
  carrier?: string | null;
  trackingNumber?: string | null;
  trackingUrl?: string | null;
  shippedAt?: Date | null;
  deliveredAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: order.id,
    userId: order.userId,
    orderNumber: order.orderNumber,
    status: order.status,
    paymentStatus: order.paymentStatus,
    paymentMethod: order.paymentMethod ?? 'ONLINE',
    subtotalAmount: order.subtotalAmount ?? order.totalAmount,
    discountAmount: order.discountAmount ?? 0,
    appliedVoucherCode: order.appliedVoucherCode ?? null,
    totalAmount: order.totalAmount,
    currency: order.currency,
    addressSnapshot: order.addressSnapshot,
    idempotencyKey: order.idempotencyKey,
    requestFingerprint: order.requestFingerprint,
    razorpayReceipt: order.razorpayReceipt,
    carrier: order.carrier ?? null,
    trackingNumber: order.trackingNumber ?? null,
    trackingUrl: order.trackingUrl ?? null,
    shippedAt: order.shippedAt ? order.shippedAt.toISOString() : null,
    deliveredAt: order.deliveredAt ? order.deliveredAt.toISOString() : null,
    createdAt: order.createdAt.toISOString(),
    updatedAt: order.updatedAt.toISOString(),
  };
}

function serializeOrderItem(item: {
  id: string;
  orderId: string;
  productId: string;
  variantId: string;
  sku: string;
  name: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
  createdAt: Date;
}) {
  return {
    id: item.id,
    orderId: item.orderId,
    productId: item.productId,
    variantId: item.variantId,
    sku: item.sku,
    name: item.name,
    quantity: item.quantity,
    unitPrice: item.unitPrice,
    totalPrice: item.totalPrice,
    createdAt: item.createdAt.toISOString(),
  };
}

const CheckoutInputSchema = z.object({
  idempotencyKey: z.string().min(1),
  addressId: z.string().uuid(),
  paymentMethod: z.enum(['ONLINE', 'COD']).default('ONLINE'),
  voucherCode: z.string().trim().min(1).max(64).optional(),
});

function serializeIssuedVoucher(v: {
  id: string;
  code: string;
  amount: number;
  currency: string;
  isUsed: boolean;
  expiresAt: Date;
  createdAt: Date;
}) {
  return {
    id: v.id,
    code: v.code,
    amount: v.amount,
    currency: v.currency,
    isUsed: v.isUsed,
    expiresAt: v.expiresAt.toISOString(),
    createdAt: v.createdAt.toISOString(),
  };
}

const orderRoutes: FastifyPluginAsync = async (fastify) => {
  // POST /api/v1/orders - Checkout
  fastify.post(
    '/',
    {
      preHandler: [requireAuth],
      schema: {
        body: {
          type: 'object',
          properties: {
            idempotencyKey: { type: 'string' },
            addressId: { type: 'string' },
            paymentMethod: { type: 'string', enum: ['ONLINE', 'COD'] },
            voucherCode: { type: 'string' },
          },
          required: ['idempotencyKey', 'addressId'],
        },
        response: {
          400: jsonSchema(ErrorResponseSchema),
          401: jsonSchema(ErrorResponseSchema),
          404: jsonSchema(ErrorResponseSchema),
          409: jsonSchema(ErrorResponseSchema),
        },
      },
    },
    async (request, reply) => {
      let input: z.infer<typeof CheckoutInputSchema>;
      try {
        input = CheckoutInputSchema.parse(request.body);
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
      const { idempotencyKey, addressId, paymentMethod } = input;
      const normalizedVoucherCode = input.voucherCode?.trim().toUpperCase();

      const result = await runOrderTx(async (tx) => {
        const now = new Date();

        // Lock position 1: Cart row for this user (serializes concurrent checkouts)
        const lockedCarts = await tx.$queryRaw<{ id: string }[]>(
          Prisma.sql`SELECT "id" FROM "Cart" WHERE "userId" = ${userId} FOR UPDATE`
        );
        const cartId = lockedCarts[0]?.id ?? null;

        // Read shipping address owned by user
        const address = await tx.address.findUnique({
          where: { id: addressId, userId },
        });

        // Read existing order for this (userId, idempotencyKey)
        const existingOrder = await tx.order.findFirst({
          where: { userId, idempotencyKey },
        });

        // If cart doesn't exist, check idempotency replay before returning empty_cart
        if (!cartId) {
          if (existingOrder) {
            if (!address || !addressesMatch(toAddressSnapshot(address), existingOrder.addressSnapshot)) {
              return { kind: 'idempotent_conflict' as const, reason: 'address' as const };
            }
            return { kind: 'idempotent_replay' as const, order: existingOrder };
          }
          return { kind: 'empty_cart' as const };
        }

        const cartItems = await tx.cartItem.findMany({
          where: { cartId },
          orderBy: [{ variantId: 'asc' }, { id: 'asc' }],
        });

        // If cart is empty (e.g., already consumed by winner of a concurrent checkout)
        if (cartItems.length === 0) {
          if (existingOrder) {
            if (!address || !addressesMatch(toAddressSnapshot(address), existingOrder.addressSnapshot)) {
              return { kind: 'idempotent_conflict' as const, reason: 'address' as const };
            }
            return { kind: 'idempotent_replay' as const, order: existingOrder };
          }
          return { kind: 'empty_cart' as const };
        }

        // Compute request fingerprint from current cart contents + addressId + paymentMethod + voucherCode
        const fingerprint = computeRequestFingerprint({
          items: cartItems.map((item) => ({ variantId: item.variantId, quantity: item.quantity })),
          addressId,
          paymentMethod,
          voucherCode: normalizedVoucherCode,
        });

        // Check idempotency against existing order when cart is non-empty
        if (existingOrder) {
          if (!address || !addressesMatch(toAddressSnapshot(address), existingOrder.addressSnapshot)) {
            return { kind: 'idempotent_conflict' as const, reason: 'address' as const };
          }
          if (
            existingOrder.requestFingerprint &&
            existingOrder.requestFingerprint !== fingerprint
          ) {
            return { kind: 'idempotent_conflict' as const, reason: 'payload' as const };
          }
          return { kind: 'idempotent_replay' as const, order: existingOrder };
        }

        // Address must exist before reserving stock
        if (!address) {
          return { kind: 'address_not_found' as const };
        }

        // Validate per-item quantity limit before locking inventory
        for (const item of cartItems) {
          if (item.quantity <= 0) {
            return { kind: 'invalid_quantity' as const, variantId: item.variantId };
          }
          if (item.quantity > MAX_QUANTITY_PER_ITEM) {
            return {
              kind: 'quantity_exceeds_max' as const,
              variantId: item.variantId,
              max: MAX_QUANTITY_PER_ITEM,
            };
          }
        }

        // Lock position 2: ProductVariant rows in ascending ID order (prevents deadlocks)
        const variantIds = [...new Set(cartItems.map((ci) => ci.variantId))].sort();
        await tx.$queryRaw(
          Prisma.sql`SELECT "id", "stock" FROM "ProductVariant" WHERE "id" IN (${Prisma.join(variantIds)}) ORDER BY "id" ASC FOR UPDATE`
        );

        // Re-fetch variants + product after acquiring lock
        const variants = await tx.productVariant.findMany({
          where: { id: { in: variantIds } },
          include: { product: true },
        });
        const variantMap = new Map(variants.map((v) => [v.id, v]));

        // Lock position 4 (no Order row locked on create): active, UNEXPIRED reservations
        await tx.$queryRaw(
          Prisma.sql`SELECT "id" FROM "InventoryReservation" WHERE "variantId" IN (${Prisma.join(variantIds)}) AND "status" = 'ACTIVE' AND "expiresAt" > ${now} ORDER BY "id" ASC FOR UPDATE`
        );

        // Sum strictly active, unexpired reservations per variant
        const activeReservations = await tx.inventoryReservation.findMany({
          where: {
            variantId: { in: variantIds },
            status: 'ACTIVE',
            expiresAt: { gt: now },
          },
          select: {
            variantId: true,
            quantity: true,
          },
        });

        const reservedByVariant = new Map<string, number>();
        for (const res of activeReservations) {
          reservedByVariant.set(
            res.variantId,
            (reservedByVariant.get(res.variantId) ?? 0) + res.quantity
          );
        }

        // Validate active product, variant existence, and available stock AFTER locking
        for (const item of cartItems) {
          const variant = variantMap.get(item.variantId);
          if (!variant) {
            return { kind: 'variant_not_found' as const, variantId: item.variantId };
          }
          if (!variant.product.isActive || !variant.isActive) {
            return { kind: 'inactive_product' as const, variantId: item.variantId };
          }
          const reservedQuantity = reservedByVariant.get(item.variantId) ?? 0;
          const availableStock = variant.stock - reservedQuantity;
          if (item.quantity > availableStock) {
            return {
              kind: 'insufficient_stock' as const,
              variantId: item.variantId,
              available: Math.max(0, availableStock),
            };
          }
        }

        // Compute subtotal strictly from server-side prices (product.price + variant.priceAdj; never decrement physical stock!)
        let subtotalAmount = 0;
        for (const item of cartItems) {
          const variant = variantMap.get(item.variantId)!;
          const unitPrice = Math.max(0, variant.product.price + variant.priceAdj);
          subtotalAmount += unitPrice * item.quantity;
        }

        // Validate and lock optional voucher atomically inside checkout transaction
        let discountAmount = 0;
        let redeemedVoucherId: string | null = null;
        if (normalizedVoucherCode) {
          const vLookup = await tx.voucher.findFirst({
            where: { code: normalizedVoucherCode, userId },
            select: { id: true },
          });
          if (!vLookup) {
            return { kind: 'voucher_invalid' as const, reason: 'not_found' as const };
          }
          await tx.$queryRaw(
            Prisma.sql`SELECT "id" FROM "Voucher" WHERE "id" = ${vLookup.id} FOR UPDATE`
          );
          const vRow = await tx.voucher.findUniqueOrThrow({ where: { id: vLookup.id } });
          if (vRow.isUsed) {
            return { kind: 'voucher_invalid' as const, reason: 'used' as const };
          }
          if (vRow.expiresAt.getTime() <= now.getTime()) {
            return { kind: 'voucher_invalid' as const, reason: 'expired' as const };
          }
          const sourceEligible = await isVoucherSourceOrderEligible(tx, vRow.sourceOrderId);
          if (!sourceEligible) {
            return { kind: 'voucher_invalid' as const, reason: 'ineligible' as const };
          }
          discountAmount = Math.min(vRow.amount, subtotalAmount);
          redeemedVoucherId = vRow.id;
        }

        const totalAmount = Math.max(0, subtotalAmount - discountAmount);
        const isZeroTotalVoucherOrder = redeemedVoucherId !== null && totalAmount === 0;

        // Zero-total voucher-paid orders consume physical stock atomically — verify stock before decrementing
        if (isZeroTotalVoucherOrder) {
          for (const item of cartItems) {
            const variant = variantMap.get(item.variantId)!;
            if (variant.stock < item.quantity) {
              return {
                kind: 'insufficient_stock' as const,
                variantId: item.variantId,
                available: Math.max(0, variant.stock),
              };
            }
          }
        }

        // Generate unique order number
        let orderNumber = '';
        let orderNumberAttempts = 0;
        while (orderNumberAttempts < 5) {
          const candidate = generateOrderNumber();
          const existing = await tx.order.findUnique({ where: { orderNumber: candidate } });
          if (!existing) {
            orderNumber = candidate;
            break;
          }
          orderNumberAttempts += 1;
        }
        if (!orderNumber) {
          return { kind: 'order_number_conflict' as const };
        }

        const addressSnapshot = toAddressSnapshot(address);

        // Create order with persisted requestFingerprint, paymentMethod & voucher snapshot.
        // Zero-total orders fully covered by a valid voucher are immediately PAYMENT_CONFIRMED.
        const order = await tx.order.create({
          data: {
            userId,
            orderNumber,
            status: isZeroTotalVoucherOrder ? 'PAYMENT_CONFIRMED' : 'PENDING',
            paymentStatus: isZeroTotalVoucherOrder ? 'SUCCESS' : 'PENDING',
            paymentMethod,
            subtotalAmount,
            discountAmount,
            appliedVoucherCode: redeemedVoucherId ? normalizedVoucherCode ?? null : null,
            totalAmount,
            currency: 'INR',
            addressSnapshot: addressSnapshot as unknown as Prisma.InputJsonValue,
            idempotencyKey,
            requestFingerprint: fingerprint,
          },
        });

        // Mark redeemed voucher used atomically
        if (redeemedVoucherId) {
          await tx.voucher.update({
            where: { id: redeemedVoucherId },
            data: { isUsed: true, usedAt: now, usedOrderId: order.id },
          });
        }

        // Reward vouchers are NEVER issued before payment capture (ONLINE) or fulfillment (COD),
        // and never issued on zero-total voucher-paid orders.

        // Create immutable order item snapshots
        const orderItems = await Promise.all(
          cartItems.map((item) => {
            const variant = variantMap.get(item.variantId)!;
            const unitPrice = Math.max(0, variant.product.price + variant.priceAdj);
            return tx.orderItem.create({
              data: {
                orderId: order.id,
                productId: variant.productId,
                variantId: item.variantId,
                sku: variant.sku,
                name: variant.product.name,
                quantity: item.quantity,
                unitPrice,
                totalPrice: unitPrice * item.quantity,
              },
            });
          })
        );

        // Append-only OrderEvent audit record
        await tx.orderEvent.create({
          data: {
            orderId: order.id,
            actorType: 'CUSTOMER',
            actorId: userId,
            eventType: isZeroTotalVoucherOrder ? 'ORDER_PAID_WITH_VOUCHER' : 'ORDER_CREATED',
            fromStatus: null,
            toStatus: isZeroTotalVoucherOrder ? 'PAYMENT_CONFIRMED' : 'PENDING',
            metadata: {
              totalAmount,
              itemCount: cartItems.length,
              ...(isZeroTotalVoucherOrder
                ? { paidByVoucher: true, appliedVoucherCode: normalizedVoucherCode }
                : {}),
            },
          },
        });
        await enqueueOrderNotification(tx, {
          orderId: order.id,
          userId,
          type: isZeroTotalVoucherOrder ? 'PAYMENT_CONFIRMED' : 'ORDER_CREATED',
          dedupeKey: isZeroTotalVoucherOrder
            ? `payment_confirmed:${order.id}`
            : `order_created:${order.id}`,
          payload: {
            orderNumber: order.orderNumber,
            status: isZeroTotalVoucherOrder ? 'PAYMENT_CONFIRMED' : 'PENDING',
            paymentMethod,
            subtotalAmount,
            discountAmount,
            totalAmount,
            currency: order.currency,
          },
        });

        if (isZeroTotalVoucherOrder) {
          // Atomically decrement physical stock in ascending variantId order & record CONSUMED reservations
          const qtyByVariant = new Map<string, number>();
          for (const item of cartItems) {
            qtyByVariant.set(item.variantId, (qtyByVariant.get(item.variantId) ?? 0) + item.quantity);
          }
          for (const vid of [...qtyByVariant.keys()].sort()) {
            const qty = qtyByVariant.get(vid)!;
            await tx.productVariant.update({
              where: { id: vid },
              data: { stock: { decrement: qty } },
            });
          }
          await Promise.all(
            cartItems.map((item) =>
              tx.inventoryReservation.create({
                data: {
                  variantId: item.variantId,
                  orderId: order.id,
                  quantity: item.quantity,
                  status: 'CONSUMED',
                  expiresAt: now,
                },
              })
            )
          );
        } else {
          // ONLINE orders hold a 15-min ACTIVE reservation; COD orders hold stock until admin fulfills/cancels.
          const expiresAt =
            paymentMethod === 'COD'
              ? new Date(now.getTime() + COD_RESERVATION_TTL_DAYS * 24 * 60 * 60 * 1000)
              : new Date(now.getTime() + RESERVATION_TTL_MINUTES * 60 * 1000);
          await Promise.all(
            cartItems.map((item) =>
              tx.inventoryReservation.create({
                data: {
                  variantId: item.variantId,
                  orderId: order.id,
                  quantity: item.quantity,
                  status: 'ACTIVE',
                  expiresAt,
                },
              })
            )
          );
        }

        // Clear cart items while keeping the Cart row intact so concurrent checkouts lock cleanly
        await tx.cartItem.deleteMany({ where: { cartId } });

        return { kind: 'ok' as const, order, orderItems };
      });

      if (result.kind === 'voucher_invalid') {
        const status = result.reason === 'not_found' ? 404 : 409;
        const message =
          result.reason === 'not_found'
            ? 'Voucher not found for this account'
            : result.reason === 'used'
            ? 'This voucher has already been used'
            : result.reason === 'ineligible'
            ? 'This voucher is not active because its qualifying order is not completed'
            : 'This voucher has expired';
        return reply.status(status).send({
          error: {
            code: result.reason === 'not_found' ? ErrorCode.NOT_FOUND : ErrorCode.CONFLICT,
            message,
          },
          requestId: request.id,
        });
      }

      if (result.kind === 'empty_cart') {
        return reply.status(400).send({
          error: { code: ErrorCode.VALIDATION_ERROR, message: 'Cart is empty' },
          requestId: request.id,
        });
      }

      if (result.kind === 'idempotent_conflict') {
        return reply.status(409).send({
          error: {
            code: ErrorCode.CONFLICT,
            message:
              result.reason === 'address'
                ? 'Same idempotency key used with different address'
                : 'Same idempotency key used with different checkout payload',
          },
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

      if (result.kind === 'invalid_quantity') {
        return reply.status(400).send({
          error: {
            code: ErrorCode.VALIDATION_ERROR,
            message: 'Quantity must be at least 1',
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

      if (result.kind === 'quantity_exceeds_max') {
        return reply.status(400).send({
          error: {
            code: ErrorCode.VALIDATION_ERROR,
            message: `Quantity exceeds maximum of ${result.max} per item`,
          },
          requestId: request.id,
        });
      }

      if (result.kind === 'order_number_conflict') {
        return reply.status(500).send({
          error: { code: ErrorCode.INTERNAL, message: 'Unable to generate order number' },
          requestId: request.id,
        });
      }

      if (result.kind === 'address_not_found') {
        return reply.status(404).send({
          error: { code: ErrorCode.NOT_FOUND, message: 'Shipping address not found' },
          requestId: request.id,
        });
      }

      if (result.kind === 'idempotent_replay') {
        const order = result.order;
        const [items, issuedVoucher] = await Promise.all([
          db.orderItem.findMany({
            where: { orderId: order.id },
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          }),
          db.voucher.findUnique({ where: { sourceOrderId: order.id } }),
        ]);
        const visibleVoucher =
          issuedVoucher &&
          (issuedVoucher.isUsed ||
            (issuedVoucher.expiresAt.getTime() > 0 && isOrderEligibleForRewardVoucher(order)))
            ? issuedVoucher
            : null;
        return reply.send({
          order: serializeOrder(order),
          items: items.map(serializeOrderItem),
          ...(visibleVoucher ? { issuedVoucher: serializeIssuedVoucher(visibleVoucher) } : {}),
        });
      }

      return reply.send({
        order: serializeOrder(result.order),
        items: result.orderItems.map(serializeOrderItem),
      });
    }
  );

  // GET /api/v1/orders - List orders (paginated, owner only)
  fastify.get(
    '/',
    {
      preHandler: [requireAuth],
      schema: {
        querystring: {
          type: 'object',
          properties: {
            page: { type: 'string' },
            pageSize: { type: 'string' },
            status: { type: 'string' },
            paymentStatus: { type: 'string' },
          },
        },
        response: {
          200: jsonSchema(OrdersResponseSchema),
          401: jsonSchema(ErrorResponseSchema),
        },
      },
    },
    async (request, reply) => {
      const userId = request.authUser!.id;

      let page = 1;
      let pageSize = 20;
      let status: string | undefined;
      let paymentStatus: string | undefined;

      try {
        const parsed = z
          .object({
            page: z.coerce.number().int().min(1).default(1),
            pageSize: z.coerce.number().int().min(1).max(100).default(20),
            status: z.string().optional(),
            paymentStatus: z.string().optional(),
          })
          .parse(request.query);
        page = parsed.page;
        pageSize = parsed.pageSize;
        status = parsed.status;
        paymentStatus = parsed.paymentStatus;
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

      const where: Record<string, unknown> = { userId };
      if (status) where.status = status;
      if (paymentStatus) where.paymentStatus = paymentStatus;

      const [items, total] = await Promise.all([
        db.order.findMany({
          where,
          skip: (page - 1) * pageSize,
          take: pageSize,
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          include: {
            items: {
              include: {
                variant: true,
              },
            },
          },
        }),
        db.order.count({ where }),
      ]);

      const totalPages = Math.ceil(total / pageSize);

      return reply.send({
        items,
        page,
        pageSize,
        total,
        totalPages,
      });
    }
  );

  // GET /api/v1/orders/:orderId - Order detail
  fastify.get(
    '/:orderId',
    {
      preHandler: [requireAuth],
      schema: {
        params: {
          type: 'object',
          properties: { orderId: { type: 'string' } },
          required: ['orderId'],
        },
        response: {
          401: jsonSchema(ErrorResponseSchema),
          404: jsonSchema(ErrorResponseSchema),
        },
      },
    },
    async (request, reply) => {
      let orderId: string;
      try {
        orderId = z.string().uuid().parse((request.params as { orderId: string }).orderId);
      } catch (e) {
        if (e instanceof ZodError) {
          return reply.status(400).send({
            error: { code: ErrorCode.VALIDATION_ERROR, message: 'Invalid order ID' },
            requestId: request.id,
          });
        }
        throw e;
      }

      const userId = request.authUser!.id;

      const order = await db.order.findFirst({
        where: { id: orderId, userId },
        include: {
          items: {
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          },
        },
      });

      if (!order) {
        return reply.status(404).send({
          error: { code: ErrorCode.NOT_FOUND, message: 'Order not found' },
          requestId: request.id,
        });
      }

      const issuedVoucher = await db.voucher.findUnique({
        where: { sourceOrderId: order.id },
      });
      const visibleVoucher =
        issuedVoucher &&
        (issuedVoucher.isUsed ||
          (issuedVoucher.expiresAt.getTime() > 0 && isOrderEligibleForRewardVoucher(order)))
          ? issuedVoucher
          : null;

      return reply.send({
        order: serializeOrder(order),
        items: order.items.map(serializeOrderItem),
        ...(visibleVoucher ? { issuedVoucher: serializeIssuedVoucher(visibleVoucher) } : {}),
      });
    }
  );

  // POST /api/v1/orders/:orderId/cancel - Customer order cancellation (owner only)
  fastify.post(
    '/:orderId/cancel',
    {
      preHandler: [requireAuth],
      schema: {
        params: {
          type: 'object',
          properties: { orderId: { type: 'string' } },
          required: ['orderId'],
        },
        response: {
          400: jsonSchema(ErrorResponseSchema),
          401: jsonSchema(ErrorResponseSchema),
          404: jsonSchema(ErrorResponseSchema),
          409: jsonSchema(ErrorResponseSchema),
        },
      },
    },
    async (request, reply) => {
      let orderId: string;
      let reason: string | undefined;
      try {
        orderId = z.string().uuid().parse((request.params as { orderId: string }).orderId);
        if (request.body !== undefined && request.body !== null) {
          reason = CancelOrderInputSchema.parse(request.body).reason;
        }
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

      const result = await runOrderTx(async (tx) => {
        const now = new Date();

        // Discover variants for global lock ordering:
        // ProductVariant (asc id) -> Order -> Payment (asc id) -> InventoryReservation (asc id)
        const orderLookup = await tx.order.findFirst({
          where: { id: orderId, userId },
          select: { id: true },
        });
        if (!orderLookup) {
          return { kind: 'not_found' as const };
        }

        const resVariants = await tx.inventoryReservation.findMany({
          where: { orderId },
          select: { variantId: true },
        });
        const variantIds = [...new Set(resVariants.map((r) => r.variantId))].sort();

        if (variantIds.length > 0) {
          await tx.$queryRaw(
            Prisma.sql`SELECT "id" FROM "ProductVariant" WHERE "id" IN (${Prisma.join(variantIds)}) ORDER BY "id" ASC FOR UPDATE`
          );
        }

        await tx.$queryRaw(
          Prisma.sql`SELECT "id" FROM "Order" WHERE "id" = ${orderId} FOR UPDATE`
        );

        await tx.$queryRaw(
          Prisma.sql`SELECT "id" FROM "Payment" WHERE "orderId" = ${orderId} ORDER BY "id" ASC FOR UPDATE`
        );

        await tx.$queryRaw(
          Prisma.sql`SELECT "id" FROM "InventoryReservation" WHERE "orderId" = ${orderId} ORDER BY "id" ASC FOR UPDATE`
        );

        const order = await tx.order.findUniqueOrThrow({ where: { id: orderId } });
        if (order.userId !== userId) {
          return { kind: 'not_found' as const };
        }

        // Idempotent if already CANCELLED
        if (order.status === 'CANCELLED') {
          return { kind: 'ok' as const, order, releasedCount: 0 };
        }

        if (
          order.status !== 'PENDING' &&
          order.status !== 'RAZORPAY_FAILED' &&
          order.status !== 'PAYMENT_PENDING'
        ) {
          return { kind: 'cannot_cancel' as const, status: order.status };
        }

        const payments = await tx.payment.findMany({
          where: { orderId },
          select: { status: true },
        });
        if (payments.some((p) => p.status === 'SUCCESS' || p.status === 'REFUNDED')) {
          return { kind: 'already_paid' as const };
        }

        const released = await tx.inventoryReservation.updateMany({
          where: { orderId, status: 'ACTIVE' },
          data: { status: 'RELEASED', updatedAt: now },
        });

        await revokeUnusedIssuedVoucherForOrder(tx, orderId);
        await restoreRedeemedVoucherForOrder(tx, orderId, now);

        const updatedOrder = await tx.order.update({
          where: { id: orderId },
          data: { status: 'CANCELLED', updatedAt: now },
        });

        await tx.orderEvent.create({
          data: {
            orderId,
            actorType: 'CUSTOMER',
            actorId: userId,
            eventType: 'ORDER_CANCELLED',
            fromStatus: order.status,
            toStatus: 'CANCELLED',
            reason: reason ?? null,
            metadata: { releasedReservations: released.count },
          },
        });
        await enqueueOrderNotification(tx, {
          orderId,
          userId,
          type: 'ORDER_CANCELLED',
          dedupeKey: `order_cancelled:${orderId}`,
          payload: {
            orderNumber: order.orderNumber,
            status: 'CANCELLED',
            reason: reason ?? null,
          },
        });

        return { kind: 'ok' as const, order: updatedOrder, releasedCount: released.count };
      });

      if (result.kind === 'not_found') {
        return reply.status(404).send({
          error: { code: ErrorCode.NOT_FOUND, message: 'Order not found' },
          requestId: request.id,
        });
      }

      if (result.kind === 'cannot_cancel' || result.kind === 'already_paid') {
        return reply.status(409).send({
          error: {
            code: ErrorCode.CONFLICT,
            message:
              result.kind === 'already_paid'
                ? 'Paid orders cannot be cancelled directly'
                : `Order in status ${result.status} cannot be cancelled`,
          },
          requestId: request.id,
        });
      }

      const items = await db.orderItem.findMany({
        where: { orderId },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });

      return reply.status(200).send({
        order: serializeOrder(result.order),
        items: items.map(serializeOrderItem),
        releasedReservations: result.releasedCount,
      });
    }
  );
};

export { orderRoutes };
export default orderRoutes;

async function runExpireReservationsInTx(
  client: Prisma.TransactionClient
): Promise<{ expiredCount: number; cancelledOrderCount: number }> {
  const now = new Date();

  // Step 1: Discover candidate expired ACTIVE reservations (exclude COD orders — they await fulfillment)
  const candidates = await client.inventoryReservation.findMany({
    where: {
      status: 'ACTIVE',
      expiresAt: { lte: now },
      order: {
        paymentMethod: { not: 'COD' },
      },
    },
    select: {
      id: true,
      orderId: true,
      variantId: true,
    },
  });

  if (candidates.length === 0) {
    return { expiredCount: 0, cancelledOrderCount: 0 };
  }

  // Global lock order:
  //   1. ProductVariant rows (ascending id)
  //   2. Order rows (ascending id)
  //   3. InventoryReservation rows (ascending id)
  const variantIds = [...new Set(candidates.map((r) => r.variantId))].sort();
  await client.$queryRaw(
    Prisma.sql`SELECT "id" FROM "ProductVariant" WHERE "id" IN (${Prisma.join(variantIds)}) ORDER BY "id" ASC FOR UPDATE`
  );

  const affectedOrderIds = [...new Set(candidates.map((r) => r.orderId))].sort();
  await client.$queryRaw(
    Prisma.sql`SELECT "id" FROM "Order" WHERE "id" IN (${Prisma.join(affectedOrderIds)}) ORDER BY "id" ASC FOR UPDATE`
  );

  const candidateIds = candidates.map((r) => r.id).sort();
  await client.$queryRaw(
    Prisma.sql`SELECT "id" FROM "InventoryReservation" WHERE "id" IN (${Prisma.join(candidateIds)}) AND "status" = 'ACTIVE' ORDER BY "id" ASC FOR UPDATE`
  );

  // Re-check status, expiry, and paymentMethod strictly after acquiring locks
  const stillExpired = await client.inventoryReservation.findMany({
    where: {
      id: { in: candidateIds },
      status: 'ACTIVE',
      expiresAt: { lte: now },
      order: {
        paymentMethod: { not: 'COD' },
      },
    },
    select: {
      id: true,
      orderId: true,
    },
  });

  if (stillExpired.length === 0) {
    return { expiredCount: 0, cancelledOrderCount: 0 };
  }

  // Atomically release expired reservations
  await client.inventoryReservation.updateMany({
    where: {
      id: { in: stillExpired.map((r) => r.id) },
      status: 'ACTIVE',
    },
    data: {
      status: 'RELEASED',
      updatedAt: now,
    },
  });

  // Cancel PENDING orders with zero remaining ACTIVE and zero CONSUMED reservations
  let cancelledOrderCount = 0;
  const orderIdsToCheck = [...new Set(stillExpired.map((r) => r.orderId))].sort();

  for (const orderId of orderIdsToCheck) {
    const order = await client.order.findUnique({ where: { id: orderId } });
    if (!order) continue;

    const [activeCount, consumedCount] = await Promise.all([
      client.inventoryReservation.count({ where: { orderId, status: 'ACTIVE' } }),
      client.inventoryReservation.count({ where: { orderId, status: 'CONSUMED' } }),
    ]);

    if (
      activeCount === 0 &&
      consumedCount === 0 &&
      order.paymentMethod !== 'COD' &&
      order.paymentStatus !== 'SUCCESS' &&
      order.paymentStatus !== 'REFUNDED' &&
      (order.status === 'PENDING' ||
        order.status === 'PAYMENT_PENDING' ||
        order.status === 'RAZORPAY_FAILED')
    ) {
      await revokeUnusedIssuedVoucherForOrder(client, orderId);
      await restoreRedeemedVoucherForOrder(client, orderId, now);
      await client.order.update({
        where: { id: orderId },
        data: { status: 'CANCELLED', updatedAt: now },
      });
      await client.orderEvent.create({
        data: {
          orderId,
          actorType: 'SYSTEM',
          eventType: 'ORDER_EXPIRED',
          fromStatus: order.status,
          toStatus: 'CANCELLED',
          reason: 'Inventory reservation expired',
        },
      });
      await enqueueOrderNotification(client, {
        orderId,
        userId: order.userId,
        type: 'ORDER_EXPIRED',
        dedupeKey: `order_expired:${orderId}`,
        payload: {
          orderNumber: order.orderNumber,
          status: 'CANCELLED',
          reason: 'Inventory reservation expired',
        },
      });
      cancelledOrderCount += 1;
    }
  }

  return { expiredCount: stillExpired.length, cancelledOrderCount };
}

/**
 * Reserve inventory expiration service.
 * Always executes inside a single PostgreSQL transaction using the global lock order:
 *   ProductVariant (asc id) -> Order (asc id) -> InventoryReservation (asc id)
 * Safe for concurrent execution and racing against checkout.
 */
export async function expireReservations(
  tx?: Prisma.TransactionClient
): Promise<{ expiredCount: number; cancelledOrderCount: number }> {
  if (tx) {
    return runExpireReservationsInTx(tx);
  }
  return runOrderTx((innerTx) => runExpireReservationsInTx(innerTx));
}
