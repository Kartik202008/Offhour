import { z } from 'zod';
import { CategorySchema } from './category';
import { PaginatedResponseSchema } from './pagination';
import { jsonSchema } from './jsonSchema';

export const VariantSchema = z.object({
  id: z.string().uuid(),
  sku: z.string(),
  size: z.string(),
  color: z.string(),
  stock: z.number().int(),
  priceAdj: z.number().int().describe('Adjustment over base price in minor units'),
  isActive: z.boolean().default(true).optional(),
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
  price: z.number().int().describe('Selling price in minor units (paise)'),
  mrpPrice: z.number().int().nonnegative().nullable().optional().describe('MRP in minor units (paise)'),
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
  category: CategorySchema.optional(),
  totalStock: z.number().int().nonnegative().optional(),
  inStock: z.boolean().optional(),
});

export type ProductDetail = z.infer<typeof ProductDetailSchema>;

export const RelatedProductsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(20).default(4),
});

export type RelatedProductsQuery = z.infer<typeof RelatedProductsQuerySchema>;

export const ProductListItemSchema = ProductBaseSchema.omit({
  description: true,
});

export type ProductListItem = z.infer<typeof ProductListItemSchema>;

export const RelatedProductsResponseSchema = z.object({
  items: z.array(ProductListItemSchema),
});

export type RelatedProductsResponse = z.infer<typeof RelatedProductsResponseSchema>;

export const ProductQuerySchema = z
  .object({
    categoryId: z.string().uuid().optional(),
    categorySlug: z.string().trim().min(1).max(100).optional(),
    search: z.string().trim().max(200).optional(),
    minPrice: z.coerce.number().int().min(0).optional(),
    maxPrice: z.coerce.number().int().min(0).optional(),
    size: z.string().trim().min(1).max(40).optional(),
    color: z.string().trim().min(1).max(60).optional(),
    inStock: z
      .preprocess((val) => {
        if (val === undefined || val === '') return undefined;
        if (val === 'true' || val === true) return true;
        if (val === 'false' || val === false) return false;
        return val;
      }, z.boolean().optional()),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
    sort: z.enum(['name', 'price', 'createdAt']).optional(),
    order: z.enum(['asc', 'desc']).default('desc'),
  })
  .superRefine((data, ctx) => {
    if (
      data.minPrice !== undefined &&
      data.maxPrice !== undefined &&
      data.minPrice > data.maxPrice
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['maxPrice'],
        message: 'maxPrice must be greater than or equal to minPrice',
      });
    }
  });

export type ProductQuery = z.infer<typeof ProductQuerySchema>;

export const ProductResponseSchema = z.object({
  product: ProductDetailSchema,
});

export type ProductResponse = z.infer<typeof ProductResponseSchema>;

export const ProductsResponseSchema = PaginatedResponseSchema(ProductListItemSchema);

export type ProductsResponse = z.infer<typeof ProductsResponseSchema>;

export { jsonSchema };

