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
  generatedAt: z.string().datetime(),
});

export type AdminOverviewResponse = z.infer<typeof AdminOverviewResponseSchema>;
