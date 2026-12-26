import { z } from 'zod';

export const RefundStatusSchema = z.enum(['PENDING', 'SUCCESS', 'FAILED']);

export type RefundStatus = z.infer<typeof RefundStatusSchema>;

export const RefundSchema = z.object({
  id: z.string().uuid(),
  paymentId: z.string().uuid(),
  providerRefundId: z.string().optional(),
  idempotencyKey: z.string(),
  requestFingerprint: z.string(),
  amount: z.number().int().nonnegative().describe('Minor units (paise)'),
  reason: z.string().optional(),
  status: RefundStatusSchema,
  retryCount: z.number().int().nonnegative(),
  maxRetries: z.number().int().nonnegative(),
  error: z.string().optional(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export type Refund = z.infer<typeof RefundSchema>;

export const RefundResponseSchema = z.object({
  refund: RefundSchema,
});

export type RefundResponse = z.infer<typeof RefundResponseSchema>;

export const RefundsResponseSchema = z.object({
  items: z.array(RefundSchema),
  page: z.number().int(),
  pageSize: z.number().int(),
  total: z.number().int(),
  totalPages: z.number().int(),
});

export type RefundsResponse = z.infer<typeof RefundsResponseSchema>;

export const AddRefundInputSchema = z.object({
  idempotencyKey: z.string().min(1).max(255),
  amount: z.number().int().nonnegative().describe('Minor units (paise)'),
  reason: z.string().optional(),
});

export type AddRefundInput = z.infer<typeof AddRefundInputSchema>;

export const RefundQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  status: RefundStatusSchema.optional(),
});

export type RefundQuery = z.infer<typeof RefundQuerySchema>;
