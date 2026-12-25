import { z } from 'zod';

export const CategorySchema = z.object({
  id: z.string().uuid(),
  slug: z.string(),
  name: z.string(),
});

export type Category = z.infer<typeof CategorySchema>;

export const CategoryQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export type CategoryQuery = z.infer<typeof CategoryQuerySchema>;
