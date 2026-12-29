import { z } from 'zod';

export const AdminCustomerQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(200).optional(),
  verified: z.enum(['true', 'false']).optional(),
});
export type AdminCustomerQuery = z.infer<typeof AdminCustomerQuerySchema>;

export const AdminCustomerListItemSchema = z.object({
  id: z.string().uuid(),
  email: z.string().email(),
  name: z.string().nullable(),
  role: z.enum(['CUSTOMER', 'ADMIN']),
  emailVerified: z.boolean(),
  authProviders: z.array(z.string()),
  orderCount: z.number().int().nonnegative(),
  totalSpent: z.number().int().nonnegative(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type AdminCustomerListItem = z.infer<typeof AdminCustomerListItemSchema>;

export const AdminCustomersListResponseSchema = z.object({
  items: z.array(AdminCustomerListItemSchema),
  page: z.number().int().min(1),
  pageSize: z.number().int().min(1),
  total: z.number().int().nonnegative(),
  totalPages: z.number().int().nonnegative(),
});
export type AdminCustomersListResponse = z.infer<typeof AdminCustomersListResponseSchema>;

export const AdminCustomerOrderSummarySchema = z.object({
  id: z.string().uuid(),
  orderNumber: z.string(),
  status: z.string(),
  paymentStatus: z.string(),
  paymentMethod: z.string(),
  totalAmount: z.number().int().nonnegative(),
  currency: z.string(),
  itemCount: z.number().int().nonnegative(),
  createdAt: z.string(),
});
export type AdminCustomerOrderSummary = z.infer<typeof AdminCustomerOrderSummarySchema>;

export const AdminCustomerDetailResponseSchema = z.object({
  customer: AdminCustomerListItemSchema.extend({
    addressCount: z.number().int().nonnegative(),
    wishlistCount: z.number().int().nonnegative(),
  }),
  orders: z.array(AdminCustomerOrderSummarySchema),
});
export type AdminCustomerDetailResponse = z.infer<typeof AdminCustomerDetailResponseSchema>;
