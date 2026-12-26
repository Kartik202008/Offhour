import { z } from 'zod';

export const WebhookEventStatusSchema = z.enum(['PENDING', 'PROCESSED', 'FAILED', 'SKIPPED']);

export type WebhookEventStatus = z.infer<typeof WebhookEventStatusSchema>;

export const WebhookEventSchema = z.object({
  id: z.string().uuid(),
  provider: z.string().default('razorpay'),
  eventId: z.string(),
  eventType: z.string(),
  amount: z.number().int().nonnegative().optional(),
  currency: z.string().optional(),
  eventTime: z.string().datetime().optional(),
  providerOrderId: z.string().optional(),
  providerPaymentId: z.string().optional(),
  linkedOrderId: z.string().uuid().optional(),
  payloadHash: z.string(),
  status: WebhookEventStatusSchema,
  retryCount: z.number().int().nonnegative(),
  maxRetries: z.number().int().nonnegative(),
  error: z.string().optional(),
  processedAt: z.string().datetime().optional(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export type WebhookEvent = z.infer<typeof WebhookEventSchema>;

export const WebhookEventResponseSchema = z.object({
  event: WebhookEventSchema,
});

export type WebhookEventResponse = z.infer<typeof WebhookEventResponseSchema>;

export const WebhookEventsResponseSchema = z.object({
  items: z.array(WebhookEventSchema),
  page: z.number().int(),
  pageSize: z.number().int(),
  total: z.number().int(),
  totalPages: z.number().int(),
});

export type WebhookEventsResponse = z.infer<typeof WebhookEventsResponseSchema>;

export const WebhookEventQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  status: WebhookEventStatusSchema.optional(),
  eventType: z.string().optional(),
});

export type WebhookEventQuery = z.infer<typeof WebhookEventQuerySchema>;
