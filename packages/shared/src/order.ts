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
  totalAmount: z.number().int().nonnegative().describe('Minor units (paise)'),
  currency: z.string().default('INR'),
  addressSnapshot: z.record(z.string(), z.unknown()),
  idempotencyKey: z.string().optional(),
  requestFingerprint: z.string().optional(),
  razorpayReceipt: z.string().optional(),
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
