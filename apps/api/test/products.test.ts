import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { buildApp } from '../src/index.js';
import { prisma, seedTestDb, cleanupTestDb } from './setup.js';

describe('Products', () => {
  let app!: Awaited<ReturnType<typeof buildApp>>;

  beforeAll(async () => {
    await seedTestDb();
    app = buildApp();
    await app.ready();
  });

  afterAll(async () => {
    if (app) await app.close();
    await cleanupTestDb();
    await prisma.$disconnect();
  });

  it('GET /api/v1/products lists active products', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/products',
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(Array.isArray(body.items)).toBe(true);
    expect(body.items.length).toBe(1);
    expect(body.items[0].slug).toBe('test-oxford-shirt');
    expect(body.items[0].isActive).toBe(true);
    expect(body.page).toBe(1);
    expect(body.total).toBe(1);
  });

  it('GET /api/v1/products/:slug returns product with variants and images', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/products/test-oxford-shirt',
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.product.slug).toBe('test-oxford-shirt');
    expect(Array.isArray(body.product.variants)).toBe(true);
    expect(body.product.variants[0].sku).toBe('TEST-OXF-S');
    expect(Array.isArray(body.product.images)).toBe(true);
  });

  it('GET /api/v1/products/:slug returns 404 for missing product', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/products/does-not-exist',
    });
    expect(res.statusCode).toBe(404);
    const body = res.json();
    expect(body.error.code).toBe('NOT_FOUND');
  });

  it('GET /api/v1/products filters by categoryId', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/products?categoryId=00000000-0000-0000-0000-000000000000',
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.total).toBe(0);
  });
});

describe('Product Detail & Related (Subtask 1)', () => {
  let app!: Awaited<ReturnType<typeof buildApp>>;

  beforeAll(async () => {
    await cleanupTestDb();
    const mens = await prisma.category.create({
      data: { slug: 'mens', name: "Men's Clothing" },
    });
    const womens = await prisma.category.create({
      data: { slug: 'womens', name: "Women's Clothing" },
    });

    await prisma.product.create({
      data: {
        slug: 'detail-shirt',
        name: 'Detail Oxford Shirt',
        description: 'Crisp organic cotton shirt.',
        price: 4500,
        currency: 'INR',
        categoryId: mens.id,
        isActive: true,
        variants: {
          create: [
            { sku: 'DET-NVY-M', size: 'M', color: 'Navy', stock: 4, priceAdj: 200 },
            { sku: 'DET-BLK-S', size: 'S', color: 'Black', stock: 2, priceAdj: 0 },
            { sku: 'DET-BLK-L', size: 'L', color: 'Black', stock: 0, priceAdj: 0 },
          ],
        },
        images: {
          create: [
            { url: 'https://example.com/2.jpg', alt: 'second', position: 2 },
            { url: 'https://example.com/1.jpg', alt: 'first', position: 1 },
          ],
        },
      },
    });

    await prisma.product.create({
      data: {
        slug: 'sibling-chino',
        name: 'Sibling Chino',
        description: 'Tailored twill chino.',
        price: 5500,
        currency: 'INR',
        categoryId: mens.id,
        isActive: true,
      },
    });

    await prisma.product.create({
      data: {
        slug: 'sibling-trouser',
        name: 'Sibling Trouser',
        description: 'Pleated trouser.',
        price: 6000,
        currency: 'INR',
        categoryId: mens.id,
        isActive: true,
      },
    });

    await prisma.product.create({
      data: {
        slug: 'hidden-mens-item',
        name: 'Hidden Item',
        description: null,
        price: 3000,
        currency: 'INR',
        categoryId: mens.id,
        isActive: false,
      },
    });

    await prisma.product.create({
      data: {
        slug: 'womens-dress',
        name: 'Womens Dress',
        description: null,
        price: 6200,
        currency: 'INR',
        categoryId: womens.id,
        isActive: true,
      },
    });

    app = buildApp();
    await app.ready();
  });

  afterAll(async () => {
    if (app) await app.close();
    await cleanupTestDb();
    await prisma.$disconnect();
  });

  it('returns category, totalStock, inStock, and deterministic variant/image ordering', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/products/detail-shirt',
    });
    expect(res.statusCode).toBe(200);
    const { product } = res.json();

    expect(product.category).toEqual(
      expect.objectContaining({ slug: 'mens', name: "Men's Clothing" })
    );
    expect(product.totalStock).toBe(6);
    expect(product.inStock).toBe(true);
    expect(product.variants.map((v: { sku: string }) => v.sku)).toEqual([
      'DET-BLK-L',
      'DET-BLK-S',
      'DET-NVY-M',
    ]);
    expect(product.images.map((img: { position: number }) => img.position)).toEqual([1, 2]);
  });

  it('returns 404 for inactive products on detail endpoint', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/products/hidden-mens-item',
    });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('NOT_FOUND');
  });

  it('returns active same-category related products excluding self and inactive items', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/products/detail-shirt/related?limit=4',
    });
    expect(res.statusCode).toBe(200);
    const { items } = res.json();
    const slugs = items.map((i: { slug: string }) => i.slug);

    expect(slugs).toContain('sibling-chino');
    expect(slugs).toContain('sibling-trouser');
    expect(slugs).not.toContain('detail-shirt');
    expect(slugs).not.toContain('hidden-mens-item');
    expect(slugs).not.toContain('womens-dress');
    expect(items.length).toBe(2);
  });

  it('respects related limit query parameter', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/products/detail-shirt/related?limit=1',
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().items.length).toBe(1);
  });

  it('returns 400 for invalid related limit', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/products/detail-shirt/related?limit=0',
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('VALIDATION_ERROR');
  });

  it('returns 404 for related products of missing or inactive product', async () => {
    const missing = await app.inject({
      method: 'GET',
      url: '/api/v1/products/no-such-item/related',
    });
    expect(missing.statusCode).toBe(404);

    const inactive = await app.inject({
      method: 'GET',
      url: '/api/v1/products/hidden-mens-item/related',
    });
    expect(inactive.statusCode).toBe(404);
  });
});

describe('Product Search, Filtering, and Sorting (Subtask 2)', () => {
  let app!: Awaited<ReturnType<typeof buildApp>>;

  beforeAll(async () => {
    await cleanupTestDb();
    const mens = await prisma.category.create({
      data: { slug: 'mens', name: "Men's Clothing" },
    });
    const womens = await prisma.category.create({
      data: { slug: 'womens', name: "Women's Clothing" },
    });
    const shoes = await prisma.category.create({
      data: { slug: 'shoes', name: 'Shoes' },
    });

    await prisma.product.create({
      data: {
        slug: 'oxford-shirt',
        name: 'Classic White Oxford Shirt',
        description: 'Crisp organic cotton oxford weave.',
        price: 4500,
        currency: 'INR',
        categoryId: mens.id,
        isActive: true,
        createdAt: new Date('2026-01-01T10:00:00.000Z'),
        variants: {
          create: [
            { sku: 'OXF-WHT-S', size: 'S', color: 'White', stock: 10 },
            { sku: 'OXF-WHT-M', size: 'M', color: 'White', stock: 0 },
          ],
        },
      },
    });

    await prisma.product.create({
      data: {
        slug: 'navy-trousers',
        name: 'Navy Chino Trousers',
        description: 'Tailored midnight cavalry twill.',
        price: 5500,
        currency: 'INR',
        categoryId: mens.id,
        isActive: true,
        createdAt: new Date('2026-01-02T10:00:00.000Z'),
        variants: {
          create: [
            { sku: 'CHN-NVY-M', size: 'M', color: 'Navy', stock: 8 },
            { sku: 'CHN-BLK-L', size: 'L', color: 'Black', stock: 0 },
          ],
        },
      },
    });

    await prisma.product.create({
      data: {
        slug: 'silk-dress',
        name: 'Botanical Silk Dress',
        description: 'Fluid bias-cut mulberry dress.',
        price: 7200,
        currency: 'INR',
        categoryId: womens.id,
        isActive: true,
        createdAt: new Date('2026-01-03T10:00:00.000Z'),
        variants: {
          create: [{ sku: 'DRS-IVY-S', size: 'S', color: 'Ivory', stock: 5 }],
        },
      },
    });

    await prisma.product.create({
      data: {
        slug: 'soldout-loafers',
        name: 'Black Leather Loafers',
        description: 'Handcrafted calfskin penny loafers.',
        price: 8900,
        currency: 'INR',
        categoryId: shoes.id,
        isActive: true,
        createdAt: new Date('2026-01-04T10:00:00.000Z'),
        variants: {
          create: [{ sku: 'LOAF-BLK-8', size: '8', color: 'Black', stock: 0 }],
        },
      },
    });

    await prisma.product.create({
      data: {
        slug: 'inactive-coat',
        name: 'Inactive Wool Coat',
        description: 'Should never appear.',
        price: 5000,
        currency: 'INR',
        categoryId: mens.id,
        isActive: false,
        variants: {
          create: [{ sku: 'COAT-INA-M', size: 'M', color: 'Navy', stock: 5 }],
        },
      },
    });

    app = buildApp();
    await app.ready();
  });

  afterAll(async () => {
    if (app) await app.close();
    await cleanupTestDb();
    await prisma.$disconnect();
  });

  it('filters by categorySlug and excludes inactive products', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/products?categorySlug=mens',
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.total).toBe(2);
    expect(body.items.map((i: { slug: string }) => i.slug).sort()).toEqual([
      'navy-trousers',
      'oxford-shirt',
    ]);
  });

  it('filters by minPrice, maxPrice, and combined range in paise', async () => {
    const minOnly = await app.inject({ method: 'GET', url: '/api/v1/products?minPrice=6000' });
    expect(minOnly.statusCode).toBe(200);
    expect(minOnly.json().items.map((i: { slug: string }) => i.slug).sort()).toEqual([
      'silk-dress',
      'soldout-loafers',
    ]);

    const maxOnly = await app.inject({ method: 'GET', url: '/api/v1/products?maxPrice=5500' });
    expect(maxOnly.statusCode).toBe(200);
    expect(maxOnly.json().items.map((i: { slug: string }) => i.slug).sort()).toEqual([
      'navy-trousers',
      'oxford-shirt',
    ]);

    const range = await app.inject({
      method: 'GET',
      url: '/api/v1/products?minPrice=5000&maxPrice=7500',
    });
    expect(range.statusCode).toBe(200);
    expect(range.json().items.map((i: { slug: string }) => i.slug).sort()).toEqual([
      'navy-trousers',
      'silk-dress',
    ]);
  });

  it('filters by size and color case-insensitively', async () => {
    const bySize = await app.inject({ method: 'GET', url: '/api/v1/products?size=s' });
    expect(bySize.statusCode).toBe(200);
    expect(bySize.json().items.map((i: { slug: string }) => i.slug).sort()).toEqual([
      'oxford-shirt',
      'silk-dress',
    ]);

    const byColor = await app.inject({ method: 'GET', url: '/api/v1/products?color=navy' });
    expect(byColor.statusCode).toBe(200);
    expect(byColor.json().items.map((i: { slug: string }) => i.slug)).toEqual(['navy-trousers']);
  });

  it('filters accurately by inStock=true and inStock=false', async () => {
    const inStock = await app.inject({ method: 'GET', url: '/api/v1/products?inStock=true' });
    expect(inStock.statusCode).toBe(200);
    expect(inStock.json().items.map((i: { slug: string }) => i.slug).sort()).toEqual([
      'navy-trousers',
      'oxford-shirt',
      'silk-dress',
    ]);

    const outOfStock = await app.inject({ method: 'GET', url: '/api/v1/products?inStock=false' });
    expect(outOfStock.statusCode).toBe(200);
    expect(outOfStock.json().items.map((i: { slug: string }) => i.slug)).toEqual([
      'soldout-loafers',
    ]);
  });

  it('requires size, color, and inStock to match on the same variant', async () => {
    // oxford-shirt has M (stock 0) and S (stock 10) -> should NOT match size=M&inStock=true
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/products?size=M&inStock=true',
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().items.map((i: { slug: string }) => i.slug)).toEqual(['navy-trousers']);

    const combo = await app.inject({
      method: 'GET',
      url: '/api/v1/products?categorySlug=mens&size=M&color=Navy&inStock=true&minPrice=5000&maxPrice=6000',
    });
    expect(combo.statusCode).toBe(200);
    expect(combo.json().items.map((i: { slug: string }) => i.slug)).toEqual(['navy-trousers']);
  });

  it('searches across name, description, and variant SKU case-insensitively', async () => {
    const byName = await app.inject({ method: 'GET', url: '/api/v1/products?search=botanical' });
    expect(byName.json().items.map((i: { slug: string }) => i.slug)).toEqual(['silk-dress']);

    const byDesc = await app.inject({ method: 'GET', url: '/api/v1/products?search=cavalry' });
    expect(byDesc.json().items.map((i: { slug: string }) => i.slug)).toEqual(['navy-trousers']);

    const bySku = await app.inject({ method: 'GET', url: '/api/v1/products?search=oxf-wht-s' });
    expect(bySku.json().items.map((i: { slug: string }) => i.slug)).toEqual(['oxford-shirt']);

    // Inactive SKU should never leak
    const inactiveSku = await app.inject({ method: 'GET', url: '/api/v1/products?search=COAT-INA-M' });
    expect(inactiveSku.json().total).toBe(0);
  });

  it('supports sorting and deterministic pagination while preserving response shape', async () => {
    const priceAsc = await app.inject({
      method: 'GET',
      url: '/api/v1/products?sort=price&order=asc',
    });
    expect(priceAsc.statusCode).toBe(200);
    expect(priceAsc.json().items.map((i: { slug: string }) => i.slug)).toEqual([
      'oxford-shirt',
      'navy-trousers',
      'silk-dress',
      'soldout-loafers',
    ]);

    const nameDesc = await app.inject({
      method: 'GET',
      url: '/api/v1/products?sort=name&order=desc',
    });
    expect(nameDesc.statusCode).toBe(200);
    expect(nameDesc.json().items.map((i: { slug: string }) => i.slug)).toEqual([
      'navy-trousers',
      'oxford-shirt',
      'silk-dress',
      'soldout-loafers',
    ]);

    const page2 = await app.inject({
      method: 'GET',
      url: '/api/v1/products?sort=createdAt&order=asc&page=2&pageSize=2',
    });
    expect(page2.statusCode).toBe(200);
    const body = page2.json();
    expect(body.page).toBe(2);
    expect(body.pageSize).toBe(2);
    expect(body.total).toBe(4);
    expect(body.totalPages).toBe(2);
    expect(body.items.map((i: { slug: string }) => i.slug)).toEqual([
      'silk-dress',
      'soldout-loafers',
    ]);
    // Compatibility fields expected by apps/web ProductListItem
    expect(body.items[0]).toEqual(
      expect.objectContaining({
        id: expect.any(String),
        slug: 'silk-dress',
        name: 'Botanical Silk Dress',
        price: 7200,
        currency: 'INR',
        categoryId: expect.any(String),
        isActive: true,
      })
    );
  });

  it('rejects invalid query parameters with 400 VALIDATION_ERROR', async () => {
    const cases = [
      '/api/v1/products?minPrice=8000&maxPrice=4000',
      '/api/v1/products?minPrice=-100',
      '/api/v1/products?inStock=maybe',
      '/api/v1/products?sort=invalid',
      '/api/v1/products?categoryId=not-a-uuid',
      '/api/v1/products?page=0',
      '/api/v1/products?pageSize=101',
    ];

    for (const url of cases) {
      const res = await app.inject({ method: 'GET', url });
      expect(res.statusCode, `Expected 400 for ${url}`).toBe(400);
      expect(res.json().error.code).toBe('VALIDATION_ERROR');
    }
  });
});
