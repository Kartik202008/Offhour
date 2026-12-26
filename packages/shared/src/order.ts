import { z } from 'zod';

export const OrderStatusSchema = z.enum(['PENDING', 'RAZORPAY_FAILED', 'PAYMENT_PENDING', 'PAYMENT_CONFIRMED', 'CANCELLED', 'FULFILLED', 'REFUNDED']);

export type OrderStatus = z.infer<typeof OrderStatusSchema>;

export const OrderItemSchema = z.object({
  id: z.string().uuid(),
  orderId: z.string().uuid(),
  productId: z.string().uuid(),
  variantId: z.string().uuid(),
  sku: z.string(),
  name: z.string(),
  quantity: z.number().int().min(1),
  unitPrice: z.number().int().nonnegative().describe('Minor units (paise)'),
  totalPrice: z.number().int().nonnegative().describe('Minor units (paise)'),
  createdAt: z.string().datetime(),
});

export type OrderItem = z.infer<typeof OrderItemSchema>;

export const OrderSchema = z.object({
  id: z.string().uuid(),
  userId: z.string().uuid(),
  orderNumber: z.string(),
  status: OrderStatusSchema,
  paymentStatus: z.enum(['PENDING', 'SUCCESS', 'FAILED', 'REFUNDED']),
  paymentMethod: z.enum(['ONLINE', 'COD']).default('ONLINE').optional(),
  subtotalAmount: z.number().int().nonnegative().nullable().optional(),
  discountAmount: z.number().int().nonnegative().default(0).optional(),
  appliedVoucherCode: z.string().nullable().optional(),
  totalAmount: z.number().int().nonnegative().describe('Minor units (paise)'),
  currency: z.string().default('INR'),
  addressSnapshot: z.record(z.string(), z.unknown()),
  idempotencyKey: z.string().optional(),
  requestFingerprint: z.string().optional(),
  razorpayReceipt: z.string().optional(),
  carrier: z.string().nullable().optional(),
  trackingNumber: z.string().nullable().optional(),
  trackingUrl: z.string().nullable().optional(),
  shippedAt: z.string().datetime().nullable().optional(),
  deliveredAt: z.string().datetime().nullable().optional(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export type Order = z.infer<typeof OrderSchema>;

export const OrderQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(['PENDING', 'RAZORPAY_FAILED', 'PAYMENT_PENDING', 'PAYMENT_CONFIRMED', 'CANCELLED', 'FULFILLED', 'REFUNDED']).optional(),
  paymentStatus: z.enum(['PENDING', 'SUCCESS', 'FAILED', 'REFUNDED']).optional(),
});

export type OrderQuery = z.infer<typeof OrderQuerySchema>;

export const OrderResponseSchema = z.object({
  order: OrderSchema,
  items: z.array(OrderItemSchema),
});

export type OrderResponse = z.infer<typeof OrderResponseSchema>;

export const OrdersResponseSchema = z.object({
  items: z.array(OrderSchema),
  page: z.number().int(),
  pageSize: z.number().int(),
  total: z.number().int(),
  totalPages: z.number().int(),
});

export type OrdersResponse = z.infer<typeof OrdersResponseSchema>;

export const OrderCreateInputSchema = z.object({
  idempotencyKey: z.string().optional(),
  addressId: z.string().uuid(),
});

export type OrderCreateInput = z.infer<typeof OrderCreateInputSchema>;

export const OrderEventActorTypeSchema = z.enum(['CUSTOMER', 'ADMIN', 'SYSTEM', 'WEBHOOK']);
export type OrderEventActorType = z.infer<typeof OrderEventActorTypeSchema>;

export const OrderEventSchema = z.object({
  id: z.string().uuid(),
  orderId: z.string().uuid(),
  actorType: OrderEventActorTypeSchema,
  actorId: z.string().nullable().optional(),
  eventType: z.string(),
  fromStatus: OrderStatusSchema.nullable().optional(),
  toStatus: OrderStatusSchema,
  reason: z.string().nullable().optional(),
  metadata: z.record(z.string(), z.unknown()).nullable().optional(),
  createdAt: z.string().datetime(),
});
export type OrderEvent = z.infer<typeof OrderEventSchema>;

export const CancelOrderInputSchema = z.object({
  reason: z.string().trim().max(500).optional(),
});
export type CancelOrderInput = z.infer<typeof CancelOrderInputSchema>;

export const FulfillOrderInputSchema = z.object({
  carrier: z.string().trim().min(1).max(120),
  trackingNumber: z.string().trim().min(1).max(120),
  trackingUrl: z
    .string()
    .trim()
    .url()
    .refine((u) => /^https?:\/\//i.test(u), 'trackingUrl must use http or https')
    .optional(),
  shippedAt: z.string().datetime().optional(),
  deliveredAt: z.string().datetime().optional(),
});
export type FulfillOrderInput = z.infer<typeof FulfillOrderInputSchema>;
