import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { buildApp } from '../src/index.js';
import { prisma, cleanupTestDb } from './setup.js';

function cookieHeaderFrom(headers: Record<string, string | string[] | number | undefined>): string {
  const raw = headers['set-cookie'];
  const list = !raw ? [] : Array.isArray(raw) ? raw : [String(raw)];
  return list.map((c) => c.split(';')[0]).join('; ');
}

describe('Customer Wishlist Functionality (Subtask 6)', () => {
  let app!: Awaited<ReturnType<typeof buildApp>>;
  let userACookie = '';
  let userBCookie = '';
  let userAId = '';
  let activeProductId = '';
  let deactivatedLaterProductId = '';
  let inactiveProductId = '';
  let createdItemId = '';

  beforeAll(async () => {
    await cleanupTestDb();

    const mens = await prisma.category.create({
      data: { slug: 'mens', name: "Men's Clothing" },
    });

    const active = await prisma.product.create({
      data: {
        slug: 'wish-oxford',
        name: 'Wish Oxford Shirt',
        price: 4500,
        currency: 'INR',
        categoryId: mens.id,
        isActive: true,
        variants: {
          create: [{ sku: 'WISH-OXF-S', size: 'S', color: 'White', stock: 12 }],
        },
        images: {
          create: [
            { url: 'https://example.com/secondary.jpg', alt: 'second', position: 2 },
            { url: 'https://example.com/primary.jpg', alt: 'first', position: 1 },
          ],
        },
      },
    });
    activeProductId = active.id;

    const laterInactive = await prisma.product.create({
      data: {
        slug: 'wish-later-inactive',
        name: 'Wish Temporarily Active',
        price: 5500,
        currency: 'INR',
        categoryId: mens.id,
        isActive: true,
      },
    });
    deactivatedLaterProductId = laterInactive.id;

    const inactive = await prisma.product.create({
      data: {
        slug: 'wish-inactive',
        name: 'Wish Inactive',
        price: 3500,
        currency: 'INR',
        categoryId: mens.id,
        isActive: false,
      },
    });
    inactiveProductId = inactive.id;

    app = buildApp();
    await app.ready();

    const aRes = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-up/email',
      headers: { origin: 'http://localhost:3000', 'content-type': 'application/json' },
      payload: { email: 'wish-a@offhour.test', password: 'PasswordA!1234', name: 'Wish A' },
    });
    userAId = aRes.json().user.id as string;
    userACookie = cookieHeaderFrom(aRes.headers);

    const bRes = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-up/email',
      headers: { origin: 'http://localhost:3000', 'content-type': 'application/json' },
      payload: { email: 'wish-b@offhour.test', password: 'PasswordB!1234', name: 'Wish B' },
    });
    userBCookie = cookieHeaderFrom(bRes.headers);
  });

  afterAll(async () => {
    if (app) await app.close();
    await cleanupTestDb();
    await prisma.$disconnect();
  });

  it('rejects unauthenticated access on all wishlist endpoints with 401', async () => {
    const checks = await Promise.all([
      app.inject({ method: 'GET', url: '/api/v1/wishlist' }),
      app.inject({
        method: 'POST',
        url: '/api/v1/wishlist',
        payload: { productId: activeProductId },
      }),
      app.inject({ method: 'DELETE', url: `/api/v1/wishlist/${activeProductId}` }),
    ]);

    for (const res of checks) {
      expect(res.statusCode).toBe(401);
      expect(res.json().error.code).toBe('UNAUTHORIZED');
    }
  });

  it('adds an active product with product summary, primaryImage, and inStock', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/wishlist',
      headers: { cookie: userACookie, 'content-type': 'application/json' },
      payload: { productId: activeProductId },
    });

    expect(res.statusCode).toBe(201);
    const { item } = res.json();
    createdItemId = item.id;
    expect(item.productId).toBe(activeProductId);
    expect(item.product.name).toBe('Wish Oxford Shirt');
    expect(item.product.slug).toBe('wish-oxford');
    expect(item.product.price).toBe(4500);
    expect(item.product.currency).toBe('INR');
    expect(item.product.inStock).toBe(true);
    expect(item.product.primaryImage?.url).toBe('https://example.com/primary.jpg');
  });

  it('is idempotent on duplicate add (returns HTTP 200 with no duplicate record)', async () => {
    const dupRes = await app.inject({
      method: 'POST',
      url: '/api/v1/wishlist',
      headers: { cookie: userACookie, 'content-type': 'application/json' },
      payload: { productId: activeProductId },
    });

    expect(dupRes.statusCode).toBe(200);
    expect(dupRes.json().item.id).toBe(createdItemId);

    const count = await prisma.wishlistItem.count({
      where: { userId: userAId, productId: activeProductId },
    });
    expect(count).toBe(1);
  });

  it('rejects invalid UUID, spoofed userId, missing product, and inactive product', async () => {
    const badUuid = await app.inject({
      method: 'POST',
      url: '/api/v1/wishlist',
      headers: { cookie: userACookie, 'content-type': 'application/json' },
      payload: { productId: 'not-a-uuid' },
    });
    expect(badUuid.statusCode).toBe(400);

    const spoofUser = await app.inject({
      method: 'POST',
      url: '/api/v1/wishlist',
      headers: { cookie: userBCookie, 'content-type': 'application/json' },
      payload: { productId: activeProductId, userId: userAId },
    });
    expect(spoofUser.statusCode).toBe(400);

    const missing = await app.inject({
      method: 'POST',
      url: '/api/v1/wishlist',
      headers: { cookie: userACookie, 'content-type': 'application/json' },
      payload: { productId: '00000000-0000-0000-0000-000000000000' },
    });
    expect(missing.statusCode).toBe(404);

    const inactive = await app.inject({
      method: 'POST',
      url: '/api/v1/wishlist',
      headers: { cookie: userACookie, 'content-type': 'application/json' },
      payload: { productId: inactiveProductId },
    });
    expect(inactive.statusCode).toBe(404);
  });

  it('omits products that become inactive after being wishlisted', async () => {
    const addRes = await app.inject({
      method: 'POST',
      url: '/api/v1/wishlist',
      headers: { cookie: userACookie, 'content-type': 'application/json' },
      payload: { productId: deactivatedLaterProductId },
    });
    expect(addRes.statusCode).toBe(201);

    await prisma.product.update({
      where: { id: deactivatedLaterProductId },
      data: { isActive: false },
    });

    const listRes = await app.inject({
      method: 'GET',
      url: '/api/v1/wishlist',
      headers: { cookie: userACookie },
    });
    expect(listRes.statusCode).toBe(200);
    const items = listRes.json().items as Array<{ productId: string }>;
    expect(items.map((i) => i.productId)).toEqual([activeProductId]);
  });

  it('enforces strict cross-user isolation on GET and DELETE', async () => {
    const listB = await app.inject({
      method: 'GET',
      url: '/api/v1/wishlist',
      headers: { cookie: userBCookie },
    });
    expect(listB.statusCode).toBe(200);
    expect(listB.json().items).toEqual([]);

    const delOther = await app.inject({
      method: 'DELETE',
      url: `/api/v1/wishlist/${activeProductId}`,
      headers: { cookie: userBCookie },
    });
    expect(delOther.statusCode).toBe(404);
    expect(delOther.json().error.code).toBe('NOT_FOUND');

    const stillExists = await prisma.wishlistItem.findUnique({
      where: { userId_productId: { userId: userAId, productId: activeProductId } },
    });
    expect(stillExists).not.toBeNull();
  });

  it('removes item on DELETE and returns 404 when deleted again', async () => {
    const delRes = await app.inject({
      method: 'DELETE',
      url: `/api/v1/wishlist/${activeProductId}`,
      headers: { cookie: userACookie },
    });
    expect(delRes.statusCode).toBe(204);

    const delAgain = await app.inject({
      method: 'DELETE',
      url: `/api/v1/wishlist/${activeProductId}`,
      headers: { cookie: userACookie },
    });
    expect(delAgain.statusCode).toBe(404);
  });

  it('handles concurrent duplicate POST requests idempotently without creating duplicates', async () => {
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        app.inject({
          method: 'POST',
          url: '/api/v1/wishlist',
          headers: { cookie: userBCookie, 'content-type': 'application/json' },
          payload: { productId: activeProductId },
        })
      )
    );

    const statuses = results.map((r) => r.statusCode);
    for (const code of statuses) {
      expect([200, 201]).toContain(code);
    }
    const itemIds = new Set(results.map((r) => r.json().item.id as string));
    expect(itemIds.size).toBe(1);

    const userB = await prisma.user.findUnique({ where: { email: 'wish-b@offhour.test' } });
    const count = await prisma.wishlistItem.count({
      where: { userId: userB!.id, productId: activeProductId },
    });
    expect(count).toBe(1);
  });
});
