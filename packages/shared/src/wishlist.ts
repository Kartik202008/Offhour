import { z } from 'zod';
import { ImageSchema, ProductListItemSchema } from './product';

export const WishlistProductSchema = ProductListItemSchema.extend({
  primaryImage: ImageSchema.nullable(),
  inStock: z.boolean(),
});

export type WishlistProduct = z.infer<typeof WishlistProductSchema>;

export const WishlistItemSchema = z.object({
  id: z.string().uuid(),
  productId: z.string().uuid(),
  createdAt: z.string().datetime(),
  product: WishlistProductSchema,
});

export type WishlistItem = z.infer<typeof WishlistItemSchema>;

export const AddWishlistItemSchema = z
  .object({
    productId: z.string().uuid(),
  })
  .strict();

export type AddWishlistItemInput = z.infer<typeof AddWishlistItemSchema>;

export const WishlistItemResponseSchema = z.object({
  item: WishlistItemSchema,
});

export type WishlistItemResponse = z.infer<typeof WishlistItemResponseSchema>;

export const WishlistResponseSchema = z.object({
  items: z.array(WishlistItemSchema),
});

export type WishlistResponse = z.infer<typeof WishlistResponseSchema>;
