import { z } from 'zod';

export const ReconciliationStatusSchema = z.enum(['OPEN', 'RESOLVED']);

export type ReconciliationStatus = z.infer<typeof ReconciliationStatusSchema>;

export const PaymentReconciliationSchema = z.object({
  id: z.string().uuid(),
  orderId: z.string().uuid(),
  paymentId: z.string().uuid().optional(),
  providerOrderId: z.string().optional(),
  providerPaymentId: z.string().optional(),
  amount: z.number().int().nonnegative().describe('Minor units (paise)'),
  reason: z.string(),
  status: ReconciliationStatusSchema,
  resolution: z.string().optional(),
  resolvedAt: z.string().datetime().optional(),
  createdAt: z.string().datetime(),
});

export type PaymentReconciliation = z.infer<typeof PaymentReconciliationSchema>;

export const PaymentReconciliationResponseSchema = z.object({
  reconciliation: PaymentReconciliationSchema,
});

export type PaymentReconciliationResponse = z.infer<typeof PaymentReconciliationResponseSchema>;

export const PaymentReconciliationsResponseSchema = z.object({
  items: z.array(PaymentReconciliationSchema),
  page: z.number().int(),
  pageSize: z.number().int(),
  total: z.number().int(),
  totalPages: z.number().int(),
});

export type PaymentReconciliationsResponse = z.infer<typeof PaymentReconciliationsResponseSchema>;

export const PaymentReconciliationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  status: ReconciliationStatusSchema.optional(),
  orderId: z.string().uuid().optional(),
});

export type PaymentReconciliationQuery = z.infer<typeof PaymentReconciliationQuerySchema>;

export const ResolveReconciliationInputSchema = z.object({
  resolution: z.string().trim().min(1, 'Resolution note is required').max(1000),
});

export type ResolveReconciliationInput = z.infer<typeof ResolveReconciliationInputSchema>;
