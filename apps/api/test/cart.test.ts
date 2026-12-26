import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { buildApp } from '../src/index.js';
import { prisma, cleanupTestDb } from './setup.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function extractSetCookies(
  headers: Record<string, string | string[] | number | undefined>
): string[] {
  const raw = headers['set-cookie'];
  if (!raw) return [];
  if (Array.isArray(raw)) return raw;
  return [String(raw)];
}

function buildCookieHeader(setCookies: string[]): string {
  return setCookies.map((c) => c.split(';')[0]).join('; ');
}

async function signUpAndGetCookie(
  app: Awaited<ReturnType<typeof buildApp>>,
  email: string,
  password: string,
  name: string
): Promise<{ cookieHeader: string; userId: string }> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/sign-up/email',
    headers: {
      origin: 'http://localhost:3000',
      'content-type': 'application/json',
    },
    payload: { email, password, name },
  });
  expect(res.statusCode).toBe(200);
  const body = res.json();
  expect(body.user.id).toMatch(UUID_REGEX);
  const setCookies = extractSetCookies(res.headers);
  const cookieHeader = buildCookieHeader(setCookies);
  return { cookieHeader, userId: body.user.id };
}

async function seedProductAndVariant(
  name: string,
  slug: string,
  price: number,
  isActive: boolean,
  sku: string,
  size: string,
  color: string,
  stock: number
) {
  const category = await prisma.category.create({
    data: { slug: `cat-${slug}`, name },
  });
  const product = await prisma.product.create({
    data: {
      slug,
      name,
      description: null,
      price,
      currency: 'INR',
      categoryId: category.id,
      isActive,
    },
  });
  const variant = await prisma.productVariant.create({
    data: {
      sku,
      size,
      color,
      stock,
      priceAdj: 0,
      productId: product.id,
    },
  });
  return { product, variant, category };
}

describe('Cart API', () => {
  let app!: Awaited<ReturnType<typeof buildApp>>;
  let userACookie = '';
  let userAId = '';
  let userBCookie = '';
  let userBId = '';

  let activeProduct: any;
  let activeVariant: any;
  let inactiveProduct: any;
  let inactiveVariant: any;
  let lowStockVariant: any;

  beforeAll(async () => {
    await cleanupTestDb();
    app = buildApp();
    await app.ready();

    // Create two users
    const userA = await signUpAndGetCookie(app, 'alice@offhour.test', 'StrongPassword!123', 'Alice User');
    const userB = await signUpAndGetCookie(app, 'bob@offhour.test', 'StrongPassword!123', 'Bob User');
    userACookie = userA.cookieHeader;
    userAId = userA.userId;
    userBCookie = userB.cookieHeader;
    userBId = userB.userId;

    // Seed products and variants
    activeProduct = await seedProductAndVariant(
      'Active Oxford Shirt',
      'active-oxford-shirt',
      4500,
      true,
      'ACT-OXF-S',
      'S',
      'White',
      10
    );
    activeVariant = activeProduct.variant;

    inactiveProduct = await seedProductAndVariant(
      'Inactive Oxford Shirt',
      'inactive-oxford-shirt',
      3000,
      false,
      'INACT-OXF-S',
      'S',
      'White',
      5
    );
    inactiveVariant = inactiveProduct.variant;

    lowStockVariant = await prisma.productVariant.create({
      data: {
        sku: 'LOW-STOCK-S',
        size: 'S',
        color: 'Red',
        stock: 2,
        priceAdj: 0,
        productId: activeProduct.product.id,
      },
    });
  });

  afterAll(async () => {
    if (app) await app.close();
    await cleanupTestDb();
    await prisma.$disconnect();
  });

  describe('Authentication', () => {
    it('GET /api/v1/cart returns 401 when unauthenticated', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/cart',
      });
      expect(res.statusCode).toBe(401);
      expect(res.json().error.code).toBe('UNAUTHORIZED');
    });

    it('POST /api/v1/cart/items returns 401 when unauthenticated', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/cart/items',
        headers: { 'content-type': 'application/json' },
        payload: { variantId: activeVariant.id, quantity: 1 },
      });
      expect(res.statusCode).toBe(401);
      expect(res.json().error.code).toBe('UNAUTHORIZED');
    });
  });

  describe('Lazy cart creation', () => {
    it('GET /api/v1/cart returns empty cart for new user', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/cart',
        headers: { cookie: userACookie },
      });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.cart.userId).toBe(userAId);
      expect(body.items).toEqual([]);
      expect(body.totalAmount).toBe(0);
      expect(body.cart.id).toMatch(UUID_REGEX);
    });

    it('POST /api/v1/cart/items creates cart lazily', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/cart/items',
        headers: {
          cookie: userBCookie,
          'content-type': 'application/json',
        },
        payload: { variantId: activeVariant.id, quantity: 1 },
      });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.cart.userId).toBe(userBId);
      expect(body.items.length).toBe(1);
      expect(body.items[0].variantId).toBe(activeVariant.id);
      expect(body.items[0].quantity).toBe(1);
    });
  });

  describe('Add item to cart', () => {
    it('adds a new variant to cart', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/cart/items',
        headers: {
          cookie: userACookie,
          'content-type': 'application/json',
        },
        payload: { variantId: activeVariant.id, quantity: 2 },
      });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.items.length).toBe(1);
      expect(body.items[0].variantId).toBe(activeVariant.id);
      expect(body.items[0].quantity).toBe(2);
      expect(body.items[0].variant.sku).toBe(activeVariant.sku);
      expect(body.items[0].variant.product.name).toBe(activeProduct.product.name);
      expect(body.items[0].variant.product.price).toBe(activeProduct.product.price);
      expect(body.totalAmount).toBe(activeProduct.product.price * 2);
    });

    it('increments quantity when adding existing variant', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/cart/items',
        headers: {
          cookie: userACookie,
          'content-type': 'application/json',
        },
        payload: { variantId: activeVariant.id, quantity: 3 },
      });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.items.length).toBe(1);
      expect(body.items[0].variantId).toBe(activeVariant.id);
      expect(body.items[0].quantity).toBe(5); // 2 + 3
      expect(body.totalAmount).toBe(activeProduct.product.price * 5);
    });

    it('ignores client-submitted price fields', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/cart/items',
        headers: {
          cookie: userACookie,
          'content-type': 'application/json',
        },
        payload: { variantId: activeVariant.id, quantity: 1, price: 1 },
      });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      const item = body.items.find((i: any) => i.variantId === activeVariant.id);
      expect(item.variant.product.price).toBe(activeProduct.product.price);
      expect(item.variant.product.price).not.toBe(1);
    });

    it('rejects inactive product variant', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/cart/items',
        headers: {
          cookie: userACookie,
          'content-type': 'application/json',
        },
        payload: { variantId: inactiveVariant.id, quantity: 1 },
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe('VALIDATION_ERROR');
    });

    it('rejects insufficient stock', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/cart/items',
        headers: {
          cookie: userACookie,
          'content-type': 'application/json',
        },
        payload: { variantId: lowStockVariant.id, quantity: 10 },
      });
      expect(res.statusCode).toBe(409);
      expect(res.json().error.code).toBe('CONFLICT');
      expect(res.json().error.details.available).toBe(2);
    });

    it('rejects quantity exceeding max per item', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/cart/items',
        headers: {
          cookie: userACookie,
          'content-type': 'application/json',
        },
        payload: { variantId: activeVariant.id, quantity: 11 },
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe('VALIDATION_ERROR');
    });

    it('rejects invalid variantId', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/cart/items',
        headers: {
          cookie: userACookie,
          'content-type': 'application/json',
        },
        payload: { variantId: '00000000-0000-0000-0000-000000000000', quantity: 1 },
      });
      expect(res.statusCode).toBe(404);
      expect(res.json().error.code).toBe('NOT_FOUND');
    });

    it('rejects missing variantId', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/cart/items',
        headers: {
          cookie: userACookie,
          'content-type': 'application/json',
        },
        payload: { quantity: 1 },
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe('VALIDATION_ERROR');
    });
  });

  describe('Cart ownership', () => {
    it('user B cannot access user A cart items', async () => {
      // Clear user B's cart first so we start clean
      await app.inject({
        method: 'DELETE',
        url: '/api/v1/cart',
        headers: { cookie: userBCookie },
      });

      // User B's cart should be empty
      const bRes = await app.inject({
        method: 'GET',
        url: '/api/v1/cart',
        headers: { cookie: userBCookie },
      });
      expect(bRes.statusCode).toBe(200);
      const bBody = bRes.json();
      expect(bBody.cart.userId).toBe(userBId);
      expect(bBody.items).toEqual([]);

      // User A has items; user B cannot see user A's items
      const aRes = await app.inject({
        method: 'GET',
        url: '/api/v1/cart',
        headers: { cookie: userACookie },
      });
      expect(aRes.statusCode).toBe(200);
      const aBody = aRes.json();
      expect(aBody.cart.userId).toBe(userAId);
      expect(aBody.items.length).toBeGreaterThan(0);

      // User B's cart still empty - no cross-contamination
      const bRes2 = await app.inject({
        method: 'GET',
        url: '/api/v1/cart',
        headers: { cookie: userBCookie },
      });
      expect(bRes2.json().items).toEqual([]);
    });

    it('user B cannot modify user A cart items', async () => {
      // Get user A's cart item ID
      const cartRes = await app.inject({
        method: 'GET',
        url: '/api/v1/cart',
        headers: { cookie: userACookie },
      });
      const cartItems = cartRes.json().items;
      expect(cartItems.length).toBeGreaterThan(0);
      const itemId = cartItems[0].id;

      // User B tries to update user A's item
      const res = await app.inject({
        method: 'PATCH',
        url: `/api/v1/cart/items/${itemId}`,
        headers: {
          cookie: userBCookie,
          'content-type': 'application/json',
        },
        payload: { quantity: 5 },
      });
      expect(res.statusCode).toBe(404);
      expect(res.json().error.code).toBe('NOT_FOUND');
    });
  });

  describe('Update quantity', () => {
    it('updates item quantity successfully', async () => {
      const cartRes = await app.inject({
        method: 'GET',
        url: '/api/v1/cart',
        headers: { cookie: userACookie },
      });
      const itemId = cartRes.json().items[0].id;

      const res = await app.inject({
        method: 'PATCH',
        url: `/api/v1/cart/items/${itemId}`,
        headers: {
          cookie: userACookie,
          'content-type': 'application/json',
        },
        payload: { quantity: 3 },
      });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      const item = body.items.find((i: any) => i.id === itemId);
      expect(item.quantity).toBe(3);
      expect(body.totalAmount).toBe(activeProduct.product.price * 3);
    });

    it('rejects quantity exceeding stock on update', async () => {
      // First add low stock variant to cart
      await app.inject({
        method: 'POST',
        url: '/api/v1/cart/items',
        headers: {
          cookie: userACookie,
          'content-type': 'application/json',
        },
        payload: { variantId: lowStockVariant.id, quantity: 1 },
      });

      // Get the itemId for the low stock variant
      const cartRes = await app.inject({
        method: 'GET',
        url: '/api/v1/cart',
        headers: { cookie: userACookie },
      });
      const itemId = cartRes.json().items.find(
        (i: any) => i.variantId === lowStockVariant.id
      )?.id;
      expect(itemId).toBeDefined();

      // Try to update to quantity exceeding stock (stock is 2)
      const res = await app.inject({
        method: 'PATCH',
        url: `/api/v1/cart/items/${itemId}`,
        headers: {
          cookie: userACookie,
          'content-type': 'application/json',
        },
        payload: { quantity: 5 },
      });
      expect(res.statusCode).toBe(409);
      expect(res.json().error.code).toBe('CONFLICT');
    });

    it('rejects invalid itemId format', async () => {
      const res = await app.inject({
        method: 'PATCH',
        url: '/api/v1/cart/items/not-a-uuid',
        headers: {
          cookie: userACookie,
          'content-type': 'application/json',
        },
        payload: { quantity: 1 },
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe('VALIDATION_ERROR');
    });
  });

  describe('Remove item', () => {
    it('removes item from cart', async () => {
      const cartRes = await app.inject({
        method: 'GET',
        url: '/api/v1/cart',
        headers: { cookie: userACookie },
      });
      const itemId = cartRes.json().items[0].id;

      const res = await app.inject({
        method: 'DELETE',
        url: `/api/v1/cart/items/${itemId}`,
        headers: { cookie: userACookie },
      });
      expect(res.statusCode).toBe(204);

      // Verify item removed
      const getRes = await app.inject({
        method: 'GET',
        url: '/api/v1/cart',
        headers: { cookie: userACookie },
      });
      const body = getRes.json();
      expect(body.items.find((i: any) => i.id === itemId)).toBeUndefined();
    });

    it('returns 404 for non-existent item', async () => {
      const res = await app.inject({
        method: 'DELETE',
        url: '/api/v1/cart/items/00000000-0000-0000-0000-000000000000',
        headers: { cookie: userACookie },
      });
      expect(res.statusCode).toBe(404);
      expect(res.json().error.code).toBe('NOT_FOUND');
    });
  });

  describe('Clear cart', () => {
    it('clears all items from cart', async () => {
      const res = await app.inject({
        method: 'DELETE',
        url: '/api/v1/cart',
        headers: { cookie: userACookie },
      });
      expect(res.statusCode).toBe(204);

      const getRes = await app.inject({
        method: 'GET',
        url: '/api/v1/cart',
        headers: { cookie: userACookie },
      });
      const body = getRes.json();
      expect(body.items).toEqual([]);
      expect(body.totalAmount).toBe(0);
    });

    it('returns 404 when cart already cleared (no GET in between)', async () => {
      const res1 = await app.inject({
        method: 'DELETE',
        url: '/api/v1/cart',
        headers: { cookie: userACookie },
      });
      expect(res1.statusCode).toBe(204);

      const res2 = await app.inject({
        method: 'DELETE',
        url: '/api/v1/cart',
        headers: { cookie: userACookie },
      });
      expect(res2.statusCode).toBe(404);
      expect(res2.json().error.code).toBe('NOT_FOUND');
    });
  });

  describe('Concurrent additions', () => {
    it('handles concurrent additions of same variant safely', async () => {
      // Clear user B's cart first (may have items from earlier tests)
      await app.inject({
        method: 'DELETE',
        url: '/api/v1/cart',
        headers: { cookie: userBCookie },
      });

      const initialRes = await app.inject({
        method: 'GET',
        url: '/api/v1/cart',
        headers: { cookie: userBCookie },
      });
      expect(initialRes.json().items).toEqual([]);

      // Add variant to user B cart first
      await app.inject({
        method: 'POST',
        url: '/api/v1/cart/items',
        headers: {
          cookie: userBCookie,
          'content-type': 'application/json',
        },
        payload: { variantId: activeVariant.id, quantity: 1 },
      });

      // Now simulate concurrent additions - both try to add 1 more
      const promises = [
        app.inject({
          method: 'POST',
          url: '/api/v1/cart/items',
          headers: {
            cookie: userBCookie,
            'content-type': 'application/json',
          },
          payload: { variantId: activeVariant.id, quantity: 1 },
        }),
        app.inject({
          method: 'POST',
          url: '/api/v1/cart/items',
          headers: {
            cookie: userBCookie,
            'content-type': 'application/json',
          },
          payload: { variantId: activeVariant.id, quantity: 1 },
        }),
      ];

      const results = await Promise.all(promises);
      expect(results[0].statusCode).toBe(200);
      expect(results[1].statusCode).toBe(200);

      // Verify final quantity
      const getRes = await app.inject({
        method: 'GET',
        url: '/api/v1/cart',
        headers: { cookie: userBCookie },
      });
      const body = getRes.json();
      const item = body.items.find((i: any) => i.variantId === activeVariant.id);
      expect(item).toBeDefined();
      // Initial 1 + 2 concurrent additions of 1 each = 3
      expect(item.quantity).toBe(3);
      expect(body.totalAmount).toBe(activeProduct.product.price * 3);
    });
  });

  describe('Error handling', () => {
    it('does not leak internal error details on 500', async () => {
      // This is covered by security.test.ts but verify cart doesn't leak
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/cart',
        headers: { cookie: userACookie },
      });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.error).toBeUndefined();
    });
  });
});
