import { z } from 'zod';

export const AdminOverviewResponseSchema = z.object({
  users: z.object({
    total: z.number().int().nonnegative(),
    customers: z.number().int().nonnegative(),
    admins: z.number().int().nonnegative(),
  }),
  catalog: z.object({
    categories: z.number().int().nonnegative(),
    productsTotal: z.number().int().nonnegative(),
    productsActive: z.number().int().nonnegative(),
    productsInactive: z.number().int().nonnegative(),
    variantsTotal: z.number().int().nonnegative(),
    outOfStockVariants: z.number().int().nonnegative(),
  }),
  orders: z
    .object({
      total: z.number().int().nonnegative(),
      byStatus: z.object({
        PENDING: z.number().int().nonnegative(),
        RAZORPAY_FAILED: z.number().int().nonnegative(),
        PAYMENT_PENDING: z.number().int().nonnegative(),
        PAYMENT_CONFIRMED: z.number().int().nonnegative(),
        CANCELLED: z.number().int().nonnegative(),
        FULFILLED: z.number().int().nonnegative(),
        REFUNDED: z.number().int().nonnegative(),
      }),
    })
    .optional(),
  reconciliations: z
    .object({
      open: z.number().int().nonnegative(),
      resolved: z.number().int().nonnegative(),
    })
    .optional(),
  refunds: z
    .object({
      confirmedCount: z.number().int().nonnegative(),
      confirmedTotalPaise: z.number().int().nonnegative(),
    })
    .optional(),
  generatedAt: z.string().datetime(),
});

export type AdminOverviewResponse = z.infer<typeof AdminOverviewResponseSchema>;
