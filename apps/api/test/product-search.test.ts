import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { PrismaClient } from '@prisma/client';
import { buildApp } from '../src/index.js';

describe('Global Product Search API (GET /api/v1/products/search)', () => {
  let app: FastifyInstance;
  let prisma: PrismaClient;
  const suffix = `${Date.now()}`;
  let catId = '';
  let prodActiveId = '';
  let prodInactiveId = '';

  beforeAll(async () => {
    prisma = new PrismaClient();
    app = buildApp({ rateLimit: { enabled: false } });
    await app.ready();

    const cat = await prisma.category.create({
      data: { slug: `srch-cat-${suffix}`, name: `Atelier Knitwear ${suffix}` },
    });
    catId = cat.id;

    const active = await prisma.product.create({
      data: {
        slug: `srch-cashmere-${suffix}`,
        name: `Obsidian Cashmere Cardigan ${suffix}`,
        description: 'Architectural brushed Scottish wool weave',
        price: 750000,
        mrpPrice: 920000,
        currency: 'INR',
        categoryId: catId,
        isActive: true,
        variants: {
          create: {
            sku: `SRCH-CASH-${suffix}`,
            size: 'M',
            color: 'Obsidian',
            stock: 5,
            priceAdj: 0,
            isActive: true,
          },
        },
        images: {
          create: {
            url: '/images/cutouts/oxford-shirt.png',
            alt: 'Cardigan cutout',
            position: 0,
          },
        },
      },
    });
    prodActiveId = active.id;

    const inactive = await prisma.product.create({
      data: {
        slug: `srch-hidden-${suffix}`,
        name: `Hidden Cashmere Sample ${suffix}`,
        description: 'Draft item should never appear in search',
        price: 990000,
        currency: 'INR',
        categoryId: catId,
        isActive: false,
      },
    });
    prodInactiveId = inactive.id;
  });

  afterAll(async () => {
    await prisma.product.deleteMany({ where: { id: { in: [prodActiveId, prodInactiveId] } } });
    await prisma.category.deleteMany({ where: { id: catId } });
    await app.close();
    await prisma.$disconnect();
  });

  it('matches product name partially, case-insensitively, and normalizes whitespace', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `/api/v1/products/search?q=${encodeURIComponent(`   cashmere   CARDIGAN ${suffix}  `)}`,
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as {
      query: string;
      items: Array<{ id: string; slug: string; primaryImage: { url: string } | null }>;
      total: number;
    };
    expect(body.query).toBe(`cashmere CARDIGAN ${suffix}`);
    expect(body.total).toBe(1);
    expect(body.items[0]?.id).toBe(prodActiveId);
    expect(body.items[0]?.primaryImage?.url).toBe('/images/cutouts/oxford-shirt.png');
  });

  it('matches by SKU and by category name/slug while excluding inactive products', async () => {
    const bySku = await app.inject({
      method: 'GET',
      url: `/api/v1/products/search?q=${encodeURIComponent(`srch-cash-${suffix}`)}`,
    });
    expect(bySku.statusCode).toBe(200);
    expect((bySku.json() as { total: number; items: Array<{ id: string }> }).items[0]?.id).toBe(
      prodActiveId
    );

    const byCat = await app.inject({
      method: 'GET',
      url: `/api/v1/products/search?q=${encodeURIComponent(`atelier knitwear ${suffix}`)}`,
    });
    expect(byCat.statusCode).toBe(200);
    const catBody = byCat.json() as { total: number; items: Array<{ id: string }> };
    expect(catBody.total).toBe(1);
    expect(catBody.items.some((i) => i.id === prodInactiveId)).toBe(false);
  });

  it('returns empty results safely, validates invalid queries, and neutralizes SQL injection payloads', async () => {
    const empty = await app.inject({
      method: 'GET',
      url: '/api/v1/products/search?q=nonexistent-garment-xyz-999',
    });
    expect(empty.statusCode).toBe(200);
    expect((empty.json() as { total: number; totalPages: number; items: unknown[] })).toMatchObject({
      total: 0,
      totalPages: 0,
      items: [],
    });

    const invalidEmpty = await app.inject({
      method: 'GET',
      url: '/api/v1/products/search?q=%20%20',
    });
    expect(invalidEmpty.statusCode).toBe(400);

    const invalidPageSize = await app.inject({
      method: 'GET',
      url: '/api/v1/products/search?q=cashmere&pageSize=500',
    });
    expect(invalidPageSize.statusCode).toBe(400);

    const sqli = await app.inject({
      method: 'GET',
      url: `/api/v1/products/search?q=${encodeURIComponent("' OR 1=1 --")}`,
    });
    expect(sqli.statusCode).toBe(200);
    expect((sqli.json() as { total: number }).total).toBe(0);
  });
});
