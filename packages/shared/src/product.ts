import { z } from 'zod';
import { PaginatedResponseSchema } from './pagination';
import { jsonSchema } from './jsonSchema';

export const VariantSchema = z.object({
  id: z.string().uuid(),
  sku: z.string(),
  size: z.string(),
  color: z.string(),
  stock: z.number().int(),
  priceAdj: z.number().int().describe('Adjustment over base price in minor units'),
  productId: z.string().uuid(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export type Variant = z.infer<typeof VariantSchema>;

export const ImageSchema = z.object({
  id: z.string().uuid(),
  url: z.string(),
  alt: z.string().nullable(),
  position: z.number().int(),
  productId: z.string().uuid().nullable(),
  variantId: z.string().uuid().nullable(),
  createdAt: z.string().datetime(),
});

export type Image = z.infer<typeof ImageSchema>;

export const ProductBaseSchema = z.object({
  id: z.string().uuid(),
  slug: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  price: z.number().int().describe('Minor units (paise)'),
  currency: z.string().default('INR'),
  categoryId: z.string().uuid(),
  isActive: z.boolean(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export type Product = z.infer<typeof ProductBaseSchema>;

export const ProductDetailSchema = ProductBaseSchema.extend({
  variants: z.array(VariantSchema),
  images: z.array(ImageSchema),
});

export type ProductDetail = z.infer<typeof ProductDetailSchema>;

export const ProductListItemSchema = ProductBaseSchema.omit({
  description: true,
});

export type ProductListItem = z.infer<typeof ProductListItemSchema>;

export const ProductQuerySchema = z.object({
  categoryId: z.string().uuid().optional(),
  search: z.string().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  sort: z.enum(['name', 'price', 'createdAt']).optional(),
  order: z.enum(['asc', 'desc']).default('desc'),
});

export type ProductQuery = z.infer<typeof ProductQuerySchema>;

export const ProductResponseSchema = z.object({
  product: ProductDetailSchema,
});

export type ProductResponse = z.infer<typeof ProductResponseSchema>;

export const ProductsResponseSchema = PaginatedResponseSchema(ProductListItemSchema);

export type ProductsResponse = z.infer<typeof ProductsResponseSchema>;

export { jsonSchema };

