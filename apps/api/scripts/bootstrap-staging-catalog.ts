import { PrismaClient } from '@prisma/client';
import {
  AdminCategoryCreateSchema,
  AdminProductCreateSchema,
  AdminVariantCreateSchema,
} from '@offhour/shared';
import {
  assertStagingNeonUrl,
  parseBootstrapMode,
  readStagingDatabaseUrl,
  type BootstrapMode,
} from './staging-safety.js';

export interface StagingCategorySeed {
  slug: string;
  name: string;
}

export interface StagingVariantSeed {
  sku: string;
  size: string;
  color: string;
  stock: number;
  priceAdj: number;
  isActive: boolean;
}

export interface StagingImageSeed {
  url: string;
  alt: string;
  position: number;
}

export interface StagingProductSeed {
  slug: string;
  name: string;
  description: string;
  categorySlug: string;
  /** Selling price in INR paise (e.g. 450000 = ₹4,500.00) */
  price: number;
  /** MRP in INR paise (must be >= price) */
  mrpPrice: number;
  currency: 'INR';
  isActive: boolean;
  variants: StagingVariantSeed[];
  images: StagingImageSeed[];
}

export const STAGING_CATEGORIES: readonly StagingCategorySeed[] = [
  { slug: 'mens', name: "Men's Clothing" },
  { slug: 'womens', name: "Women's Clothing" },
  { slug: 'shoes', name: 'Shoes' },
  { slug: 'accessories', name: 'Accessories' },
];

export const STAGING_PRODUCTS: readonly StagingProductSeed[] = [
  {
    slug: 'classic-white-oxford-shirt',
    name: 'Classic White Oxford Shirt',
    description:
      'Relaxed architectural shoulder with crisp box-pleat back in 100% long-staple combed organic cotton Oxford weave (175 gsm).',
    categorySlug: 'mens',
    price: 450000,
    mrpPrice: 550000,
    currency: 'INR',
    isActive: true,
    variants: [
      { sku: 'OXF-WHT-S', size: 'S', color: 'White', stock: 15, priceAdj: 0, isActive: true },
      { sku: 'OXF-WHT-M', size: 'M', color: 'White', stock: 25, priceAdj: 0, isActive: true },
      { sku: 'OXF-WHT-L', size: 'L', color: 'White', stock: 12, priceAdj: 0, isActive: true },
    ],
    images: [
      {
        url: '/images/cutouts/oxford-shirt.png',
        alt: 'Classic White Oxford Shirt hanging on a dark walnut hanger',
        position: 0,
      },
      {
        url: '/images/editorial/oxford-shirt.png',
        alt: 'Classic White Oxford Shirt editorial look',
        position: 1,
      },
    ],
  },
  {
    slug: 'navy-chino-trousers',
    name: 'Navy Chino Trousers',
    description:
      'Mid-rise tailored straight leg trouser in heavyweight brushed cotton cavalry twill with natural corozo nut buttons.',
    categorySlug: 'mens',
    price: 550000,
    mrpPrice: 690000,
    currency: 'INR',
    isActive: true,
    variants: [
      { sku: 'CHN-NAVY-30', size: '30', color: 'Navy', stock: 10, priceAdj: 0, isActive: true },
      { sku: 'CHN-NAVY-32', size: '32', color: 'Navy', stock: 18, priceAdj: 0, isActive: true },
      { sku: 'CHN-NAVY-34', size: '34', color: 'Navy', stock: 8, priceAdj: 0, isActive: true },
    ],
    images: [
      {
        url: '/images/cutouts/navy-trousers.png',
        alt: 'Navy Chino Trousers folded cleanly over a walnut trouser bar hanger',
        position: 0,
      },
      {
        url: '/images/editorial/navy-trousers.png',
        alt: 'Navy Chino Trousers editorial look',
        position: 1,
      },
    ],
  },
  {
    slug: 'floral-summer-dress',
    name: 'Floral Summer Dress',
    description:
      'Bias-cut midi dress in fluid mulberry silk and European flax linen blend with French-seamed interior finish.',
    categorySlug: 'womens',
    price: 620000,
    mrpPrice: 780000,
    currency: 'INR',
    isActive: true,
    variants: [
      { sku: 'DRESS-FLORAL-S', size: 'S', color: 'Floral', stock: 12, priceAdj: 0, isActive: true },
      { sku: 'DRESS-FLORAL-M', size: 'M', color: 'Floral', stock: 18, priceAdj: 0, isActive: true },
      { sku: 'DRESS-FLORAL-L', size: 'L', color: 'Floral', stock: 8, priceAdj: 0, isActive: true },
    ],
    images: [
      {
        url: '/images/cutouts/floral-dress.png',
        alt: 'Floral Summer Dress in muted botanical silk-linen hanging on walnut hanger',
        position: 0,
      },
      {
        url: '/images/editorial/floral-dress.png',
        alt: 'Floral Summer Dress editorial look',
        position: 1,
      },
    ],
  },
  {
    slug: 'silk-scarf-ivory',
    name: 'Ivory Silk Scarf',
    description:
      'Generous square drape in 18-momme Grade-6A mulberry silk twill with hand-rolled hem and hairline espresso border.',
    categorySlug: 'accessories',
    price: 320000,
    mrpPrice: 390000,
    currency: 'INR',
    isActive: true,
    variants: [
      { sku: 'SCARF-IVORY-OS', size: 'OS', color: 'Ivory', stock: 20, priceAdj: 0, isActive: true },
    ],
    images: [
      {
        url: '/images/cutouts/silk-scarf.png',
        alt: 'Ivory Silk Scarf with hairline taupe border draped over a walnut bar hanger',
        position: 0,
      },
      {
        url: '/images/editorial/silk-scarf.png',
        alt: 'Ivory Silk Scarf editorial look',
        position: 1,
      },
    ],
  },
  {
    slug: 'black-leather-loafers',
    name: 'Black Leather Loafers',
    description:
      'Full-grain aniline black calfskin penny loafers with leather-lined interior and Blake-stitched low stacked leather sole.',
    categorySlug: 'shoes',
    price: 890000,
    mrpPrice: 1090000,
    currency: 'INR',
    isActive: true,
    variants: [
      { sku: 'LOAF-BLK-7', size: '7', color: 'Black', stock: 6, priceAdj: 0, isActive: true },
      { sku: 'LOAF-BLK-8', size: '8', color: 'Black', stock: 10, priceAdj: 0, isActive: true },
      { sku: 'LOAF-BLK-9', size: '9', color: 'Black', stock: 6, priceAdj: 0, isActive: true },
    ],
    images: [
      {
        url: '/images/cutouts/black-loafers.png',
        alt: 'Black Leather Loafers in smooth calfskin presented on honed travertine',
        position: 0,
      },
      {
        url: '/images/editorial/black-loafers.png',
        alt: 'Black Leather Loafers editorial look',
        position: 1,
      },
    ],
  },
];

const PLACEHOLDER_CATEGORY_UUID = '00000000-0000-4000-8000-000000000000';

export function validateStagingCatalog(
  categories: readonly StagingCategorySeed[] = STAGING_CATEGORIES,
  products: readonly StagingProductSeed[] = STAGING_PRODUCTS
): {
  categoryCount: number;
  productCount: number;
  variantCount: number;
  imageCount: number;
} {
  const categorySlugs = new Set<string>();
  for (const cat of categories) {
    AdminCategoryCreateSchema.parse(cat);
    if (categorySlugs.has(cat.slug)) {
      throw new Error(`Duplicate category slug: ${cat.slug}`);
    }
    categorySlugs.add(cat.slug);
  }

  const productSlugs = new Set<string>();
  const skus = new Set<string>();
  let variantCount = 0;
  let imageCount = 0;

  for (const product of products) {
    if (!categorySlugs.has(product.categorySlug)) {
      throw new Error(`Unknown categorySlug "${product.categorySlug}" on product "${product.slug}"`);
    }
    if (productSlugs.has(product.slug)) {
      throw new Error(`Duplicate product slug: ${product.slug}`);
    }
    productSlugs.add(product.slug);

    AdminProductCreateSchema.parse({
      slug: product.slug,
      name: product.name,
      description: product.description,
      price: product.price,
      mrpPrice: product.mrpPrice,
      currency: product.currency,
      categoryId: PLACEHOLDER_CATEGORY_UUID,
      isActive: product.isActive,
    });

    if (product.mrpPrice < product.price) {
      throw new Error(`Product "${product.slug}" has mrpPrice < price`);
    }

    for (const variant of product.variants) {
      AdminVariantCreateSchema.parse(variant);
      if (skus.has(variant.sku)) {
        throw new Error(`Duplicate variant SKU: ${variant.sku}`);
      }
      skus.add(variant.sku);
      variantCount++;
    }

    const imageUrls = new Set<string>();
    for (const image of product.images) {
      if (imageUrls.has(image.url)) {
        throw new Error(`Duplicate image URL "${image.url}" on product "${product.slug}"`);
      }
      imageUrls.add(image.url);
      imageCount++;
    }
  }

  return {
    categoryCount: categories.length,
    productCount: products.length,
    variantCount,
    imageCount,
  };
}

export interface CatalogBootstrapResult {
  mode: BootstrapMode;
  categories: number;
  products: number;
  variants: number;
  imagesCreated: number;
  imagesSkipped: number;
}

export async function runCatalogBootstrap(params: {
  mode: BootstrapMode;
  prisma?: PrismaClient;
}): Promise<CatalogBootstrapResult> {
  const counts = validateStagingCatalog();

  if (params.mode === 'dry-run') {
    return {
      mode: 'dry-run',
      categories: counts.categoryCount,
      products: counts.productCount,
      variants: counts.variantCount,
      imagesCreated: counts.imageCount,
      imagesSkipped: 0,
    };
  }

  if (!params.prisma) {
    throw new Error('PrismaClient is required when running in apply mode.');
  }

  const db = params.prisma;
  const categoryIds = new Map<string, string>();
  let imagesCreated = 0;
  let imagesSkipped = 0;

  for (const cat of STAGING_CATEGORIES) {
    const row = await db.category.upsert({
      where: { slug: cat.slug },
      update: { name: cat.name },
      create: { slug: cat.slug, name: cat.name },
      select: { id: true, slug: true },
    });
    categoryIds.set(row.slug, row.id);
  }

  for (const product of STAGING_PRODUCTS) {
    const categoryId = categoryIds.get(product.categorySlug);
    if (!categoryId) {
      throw new Error(`Missing persisted category id for slug "${product.categorySlug}"`);
    }

    const persistedProduct = await db.product.upsert({
      where: { slug: product.slug },
      update: {
        name: product.name,
        description: product.description,
        price: product.price,
        mrpPrice: product.mrpPrice,
        currency: product.currency,
        categoryId,
        isActive: product.isActive,
      },
      create: {
        slug: product.slug,
        name: product.name,
        description: product.description,
        price: product.price,
        mrpPrice: product.mrpPrice,
        currency: product.currency,
        categoryId,
        isActive: product.isActive,
      },
      select: { id: true },
    });

    // Idempotent variant upsert: NEVER overwrite existing stock on re-runs
    for (const variant of product.variants) {
      await db.productVariant.upsert({
        where: { sku: variant.sku },
        update: {
          size: variant.size,
          color: variant.color,
          priceAdj: variant.priceAdj,
          isActive: variant.isActive,
          productId: persistedProduct.id,
        },
        create: {
          sku: variant.sku,
          size: variant.size,
          color: variant.color,
          stock: variant.stock,
          priceAdj: variant.priceAdj,
          isActive: variant.isActive,
          productId: persistedProduct.id,
        },
      });
    }

    // Idempotent image insert: deduplicate by (productId, url)
    for (const image of product.images) {
      const existing = await db.productImage.findFirst({
        where: {
          productId: persistedProduct.id,
          url: image.url,
        },
        select: { id: true },
      });
      if (existing) {
        imagesSkipped++;
        continue;
      }
      await db.productImage.create({
        data: {
          productId: persistedProduct.id,
          url: image.url,
          alt: image.alt,
          position: image.position,
        },
      });
      imagesCreated++;
    }
  }

  return {
    mode: 'apply',
    categories: counts.categoryCount,
    products: counts.productCount,
    variants: counts.variantCount,
    imagesCreated,
    imagesSkipped,
  };
}

async function main() {
  const mode = parseBootstrapMode(process.argv.slice(2));
  const dbUrl = readStagingDatabaseUrl();
  assertStagingNeonUrl(dbUrl);

  if (mode === 'dry-run') {
    const summary = await runCatalogBootstrap({ mode: 'dry-run' });
    console.log(
      JSON.stringify(
        {
          script: 'bootstrap-staging-catalog',
          mode: 'dry-run',
          dbWrites: 0,
          targetVerified: 'direct-neon-ssl',
          planned: {
            categories: STAGING_CATEGORIES.map((c) => c.slug),
            products: STAGING_PRODUCTS.map((p) => ({
              slug: p.slug,
              category: p.categorySlug,
              priceINR: p.price / 100,
              mrpINR: p.mrpPrice / 100,
              variants: p.variants.length,
              images: p.images.length,
            })),
            totals: {
              categories: summary.categories,
              products: summary.products,
              variants: summary.variants,
              images: summary.imagesCreated,
            },
          },
          note: 'No database writes executed. Pass --apply --confirm-staging to apply.',
        },
        null,
        2
      )
    );
    return;
  }

  const prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } });
  try {
    const result = await runCatalogBootstrap({ mode: 'apply', prisma });
    console.log(
      JSON.stringify(
        {
          script: 'bootstrap-staging-catalog',
          ...result,
          targetVerified: 'direct-neon-ssl',
        },
        null,
        2
      )
    );
  } finally {
    await prisma.$disconnect().catch(() => {});
  }
}

const isDirectExecution = process.argv[1]?.endsWith('bootstrap-staging-catalog.ts');
if (isDirectExecution) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : 'Catalog bootstrap failed.');
    process.exit(1);
  });
}
