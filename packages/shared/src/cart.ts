import { z } from 'zod';

export const CartSchema = z.object({
  id: z.string().uuid(),
  userId: z.string().uuid(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export type Cart = z.infer<typeof CartSchema>;

export const CartItemSchema = z.object({
  id: z.string().uuid(),
  cartId: z.string().uuid(),
  variantId: z.string().uuid(),
  quantity: z.number().int().min(1).max(10),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export type CartItem = z.infer<typeof CartItemSchema>;

export const CartItemInputSchema = z.object({
  variantId: z.string().uuid(),
  quantity: z.number().int().min(1).max(10).default(1),
});

export type CartItemInput = z.infer<typeof CartItemInputSchema>;

export const CartResponseSchema = z.object({
  cart: CartSchema,
  items: z.array(CartItemSchema),
});

export type CartResponse = z.infer<typeof CartResponseSchema>;

export const CartQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export type CartQuery = z.infer<typeof CartQuerySchema>;

export const CartsResponseSchema = z.object({
  items: z.array(CartSchema),
  page: z.number().int(),
  pageSize: z.number().int(),
  total: z.number().int(),
  totalPages: z.number().int(),
});

export type CartsResponse = z.infer<typeof CartsResponseSchema>;
