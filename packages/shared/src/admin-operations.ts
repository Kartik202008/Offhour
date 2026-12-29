import { z } from 'zod';

export const AdminContactQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(200).optional(),
});
export type AdminContactQuery = z.infer<typeof AdminContactQuerySchema>;

export const AdminContactMessageSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  email: z.string(),
  subject: z.string(),
  message: z.string(),
  createdAt: z.string().datetime(),
});
export type AdminContactMessage = z.infer<typeof AdminContactMessageSchema>;

export const AdminContactMessagesListResponseSchema = z.object({
  items: z.array(AdminContactMessageSchema),
  page: z.number().int(),
  pageSize: z.number().int(),
  total: z.number().int(),
  totalPages: z.number().int(),
});
export type AdminContactMessagesListResponse = z.infer<typeof AdminContactMessagesListResponseSchema>;

export const AdminNewsletterQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(200).optional(),
});
export type AdminNewsletterQuery = z.infer<typeof AdminNewsletterQuerySchema>;

export const AdminNewsletterSubscriberSchema = z.object({
  id: z.string().uuid(),
  email: z.string(),
  status: z.enum(['SUBSCRIBED']),
  createdAt: z.string().datetime(),
});
export type AdminNewsletterSubscriber = z.infer<typeof AdminNewsletterSubscriberSchema>;

export const AdminNewsletterListResponseSchema = z.object({
  items: z.array(AdminNewsletterSubscriberSchema),
  page: z.number().int(),
  pageSize: z.number().int(),
  total: z.number().int(),
  totalPages: z.number().int(),
});
export type AdminNewsletterListResponse = z.infer<typeof AdminNewsletterListResponseSchema>;

export const AdminNotificationStatusSchema = z.enum(['PENDING', 'SENT', 'FAILED']);
export const AdminNotificationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  status: AdminNotificationStatusSchema.optional(),
});
export type AdminNotificationQuery = z.infer<typeof AdminNotificationQuerySchema>;

export const AdminNotificationOutboxItemSchema = z.object({
  id: z.string().uuid(),
  type: z.string(),
  channel: z.enum(['EMAIL', 'SMS']),
  recipient: z.string(),
  status: AdminNotificationStatusSchema,
  retryCount: z.number().int(),
  maxRetries: z.number().int(),
  lastError: z.string().nullable(),
  orderId: z.string().nullable(),
  nextAttemptAt: z.string().datetime(),
  sentAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
});
export type AdminNotificationOutboxItem = z.infer<typeof AdminNotificationOutboxItemSchema>;

export const AdminNotificationsListResponseSchema = z.object({
  items: z.array(AdminNotificationOutboxItemSchema),
  summary: z.object({
    pending: z.number().int().nonnegative(),
    sent: z.number().int().nonnegative(),
    failed: z.number().int().nonnegative(),
    providerConfigured: z.boolean(),
  }),
  page: z.number().int(),
  pageSize: z.number().int(),
  total: z.number().int(),
  totalPages: z.number().int(),
});
export type AdminNotificationsListResponse = z.infer<typeof AdminNotificationsListResponseSchema>;
