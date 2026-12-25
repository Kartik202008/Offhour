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
