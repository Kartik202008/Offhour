import { z } from 'zod';

export const PaymentStatusSchema = z.enum(['PENDING', 'SUCCESS', 'FAILED', 'REFUNDED']);

export type PaymentStatus = z.infer<typeof PaymentStatusSchema>;

export const PaymentSchema = z.object({
  id: z.string().uuid(),
  orderId: z.string().uuid(),
  provider: z.string().default('razorpay'),
  providerOrderId: z.string().optional(),
  providerPaymentId: z.string().optional(),
  providerSignature: z.string().optional(),
  amount: z.number().int().nonnegative().describe('Minor units (paise)'),
  currency: z.string().default('INR'),
  status: PaymentStatusSchema,
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export type Payment = z.infer<typeof PaymentSchema>;

export const PaymentResponseSchema = z.object({
  payment: PaymentSchema,
});

export type PaymentResponse = z.infer<typeof PaymentResponseSchema>;

export const PaymentsResponseSchema = z.object({
  items: z.array(PaymentSchema),
  page: z.number().int(),
  pageSize: z.number().int(),
  total: z.number().int(),
  totalPages: z.number().int(),
});

export type PaymentsResponse = z.infer<typeof PaymentsResponseSchema>;

export const PaymentQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  status: PaymentStatusSchema.optional(),
});

export type PaymentQuery = z.infer<typeof PaymentQuerySchema>;
