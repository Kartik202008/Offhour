import { z } from 'zod';

const SlugSchema = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Slug must be lowercase alphanumeric with hyphens');

export const AdminCategoryCreateSchema = z.object({
  slug: SlugSchema,
  name: z.string().trim().min(1).max(120),
});
export type AdminCategoryCreate = z.infer<typeof AdminCategoryCreateSchema>;

export const AdminCategoryUpdateSchema = z
  .object({
    slug: SlugSchema.optional(),
    name: z.string().trim().min(1).max(120).optional(),
  })
  .refine((d) => d.slug !== undefined || d.name !== undefined, {
    message: 'At least one field must be provided',
  });
export type AdminCategoryUpdate = z.infer<typeof AdminCategoryUpdateSchema>;

export const AdminProductCreateSchema = z.object({
  slug: SlugSchema,
  name: z.string().trim().min(1).max(200),
  description: z.string().trim().max(5000).nullable().optional(),
  price: z.number().int().nonnegative('Price must be a non-negative integer in paise'),
  mrpPrice: z.number().int().nonnegative('MRP must be a non-negative integer in paise').nullable().optional(),
  currency: z.string().trim().length(3).default('INR'),
  categoryId: z.string().uuid(),
  isActive: z.boolean().default(true),
});
export type AdminProductCreate = z.infer<typeof AdminProductCreateSchema>;

export const AdminProductUpdateSchema = z
  .object({
    slug: SlugSchema.optional(),
    name: z.string().trim().min(1).max(200).optional(),
    description: z.string().trim().max(5000).nullable().optional(),
    price: z.number().int().nonnegative('Price must be a non-negative integer in paise').optional(),
    mrpPrice: z.number().int().nonnegative('MRP must be a non-negative integer in paise').nullable().optional(),
    currency: z.string().trim().length(3).optional(),
    categoryId: z.string().uuid().optional(),
    isActive: z.boolean().optional(),
  })
  .refine((d) => Object.keys(d).length > 0, {
    message: 'At least one field must be provided',
  });
export type AdminProductUpdate = z.infer<typeof AdminProductUpdateSchema>;

export const AdminProductQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(200).optional(),
  categoryId: z.string().uuid().optional(),
  isActive: z
    .preprocess((val) => {
      if (val === undefined || val === '') return undefined;
      if (val === 'true' || val === true) return true;
      if (val === 'false' || val === false) return false;
      return val;
    }, z.boolean().optional()),
});
export type AdminProductQuery = z.infer<typeof AdminProductQuerySchema>;

export const AdminVariantCreateSchema = z.object({
  sku: z.string().trim().min(1).max(120),
  size: z.string().trim().min(1).max(40),
  color: z.string().trim().min(1).max(60),
  stock: z.number().int().nonnegative().default(0),
  priceAdj: z.number().int().default(0),
  isActive: z.boolean().default(true),
});
export type AdminVariantCreate = z.infer<typeof AdminVariantCreateSchema>;

export const AdminVariantUpdateSchema = z
  .object({
    sku: z.string().trim().min(1).max(120).optional(),
    size: z.string().trim().min(1).max(40).optional(),
    color: z.string().trim().min(1).max(60).optional(),
    priceAdj: z.number().int().optional(),
    isActive: z.boolean().optional(),
  })
  .refine((d) => Object.keys(d).length > 0, {
    message: 'At least one field must be provided',
  });
export type AdminVariantUpdate = z.infer<typeof AdminVariantUpdateSchema>;

export const InventoryAdjustmentReasonSchema = z.enum([
  'MANUAL_ADJUSTMENT',
  'RESTOCK_REFUND',
  'DAMAGE',
  'RETURN',
  'INITIAL_STOCK',
]);
export type InventoryAdjustmentReason = z.infer<typeof InventoryAdjustmentReasonSchema>;

export const InventoryAdjustmentSchema = z.object({
  id: z.string().uuid(),
  variantId: z.string().uuid(),
  actorId: z.string().nullable().optional(),
  delta: z.number().int(),
  previousStock: z.number().int().nonnegative(),
  newStock: z.number().int().nonnegative(),
  reason: InventoryAdjustmentReasonSchema,
  note: z.string().nullable().optional(),
  refundId: z.string().nullable().optional(),
  createdAt: z.string().datetime(),
});
export type InventoryAdjustment = z.infer<typeof InventoryAdjustmentSchema>;

export const AdminStockAdjustmentInputSchema = z.object({
  delta: z.number().int().refine((v) => v !== 0, 'delta must be non-zero'),
  reason: InventoryAdjustmentReasonSchema.default('MANUAL_ADJUSTMENT'),
  note: z.string().trim().max(500).optional(),
});
export type AdminStockAdjustmentInput = z.infer<typeof AdminStockAdjustmentInputSchema>;

export const AdminRestockRefundInputSchema = z.object({
  note: z.string().trim().max(500).optional(),
});
export type AdminRestockRefundInput = z.infer<typeof AdminRestockRefundInputSchema>;

/**
 * Validates that a product image URL uses either:
 * - a safe relative site path starting with `/` (no `//`, `\`, control chars, or `..` traversal), or
 * - an `https://` URL with no embedded credentials.
 */
export function isSafeImageUrl(raw: string): boolean {
  const url = raw.trim();
  if (!url || url.length > 2048) return false;
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x1f\x7f\s\\]/.test(url)) return false;

  if (url.startsWith('/')) {
    if (url.startsWith('//')) return false;
    const pathPart = url.split(/[?#]/)[0] ?? '';
    if (pathPart.split('/').includes('..')) return false;
    return true;
  }

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }

  if (parsed.protocol !== 'https:') return false;
  if (!parsed.hostname) return false;
  if (parsed.username || parsed.password) return false;
  return true;
}

export const SafeImageUrlSchema = z
  .string()
  .trim()
  .min(1, 'Image URL is required')
  .max(2048, 'Image URL must be 2048 characters or fewer')
  .refine(isSafeImageUrl, 'Image URL must be a valid https:// URL or a safe relative path starting with /');

export const AdminProductImageCreateSchema = z.object({
  url: SafeImageUrlSchema,
  alt: z.string().trim().max(240).nullable().optional(),
});
export type AdminProductImageCreate = z.infer<typeof AdminProductImageCreateSchema>;

export const AdminProductImageUpdateSchema = z
  .object({
    url: SafeImageUrlSchema.optional(),
    alt: z.string().trim().max(240).nullable().optional(),
  })
  .refine((d) => d.url !== undefined || d.alt !== undefined, {
    message: 'At least one field (url or alt) must be provided',
  });
export type AdminProductImageUpdate = z.infer<typeof AdminProductImageUpdateSchema>;

export const AdminProductImageReorderSchema = z.object({
  imageIds: z
    .array(z.string().uuid())
    .min(1, 'At least one image ID is required')
    .refine((ids) => new Set(ids).size === ids.length, 'Duplicate image IDs are not allowed'),
});
export type AdminProductImageReorder = z.infer<typeof AdminProductImageReorderSchema>;
