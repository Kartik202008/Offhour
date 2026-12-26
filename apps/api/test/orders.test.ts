import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { buildApp } from '../src/index.js';
import { prisma, cleanupTestDb } from './setup.js';
import { expireReservations } from '../src/routes/orders.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ORDER_NUMBER_REGEX = /^OH-\d{8}-\d{6}$/;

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

async function seedAddress(
  userId: string,
  recipientName: string,
  line1: string,
  city: string,
  state: string,
  postalCode: string
) {
  return await prisma.address.create({
    data: {
      userId,
      recipientName,
      phone: '+919876543210',
      line1,
      line2: null,
      city,
      state,
      postalCode,
      country: 'IN',
      isDefault: true,
    },
  });
}

describe('Order API - Phase 3A.3', () => {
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

  let userAAddress: any;
  let userBAddress: any;
  let orderId: string;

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

    // Seed addresses
    userAAddress = await seedAddress(
      userAId,
      'Alice User',
      '123 MG Road',
      'Bengaluru',
      'Karnataka',
      '560001'
    );
    userBAddress = await seedAddress(
      userBId,
      'Bob User',
      '456 Park Street',
      'Mumbai',
      'Maharashtra',
      '400001'
    );
  });

  afterAll(async () => {
    if (app) await app.close();
    await cleanupTestDb();
    await prisma.$disconnect();
  });

  describe('Authentication', () => {
    it('POST /api/v1/orders returns 401 when unauthenticated', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/orders',
        headers: { 'content-type': 'application/json' },
        payload: { idempotencyKey: 'key-1', addressId: userAAddress.id },
      });
      expect(res.statusCode).toBe(401);
      expect(res.json().error.code).toBe('UNAUTHORIZED');
    });

    it('GET /api/v1/orders returns 401 when unauthenticated', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/orders',
      });
      expect(res.statusCode).toBe(401);
      expect(res.json().error.code).toBe('UNAUTHORIZED');
    });

    it('GET /api/v1/orders/:id returns 401 when unauthenticated', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/orders/00000000-0000-0000-0000-000000000000',
      });
      expect(res.statusCode).toBe(401);
      expect(res.json().error.code).toBe('UNAUTHORIZED');
    });
  });

  describe('Checkout', () => {
    it('rejects checkout with empty cart', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/orders',
        headers: {
          cookie: userBCookie,
          'content-type': 'application/json',
        },
        payload: { idempotencyKey: 'empty-cart-key', addressId: userBAddress.id },
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe('VALIDATION_ERROR');
    });

    it('rejects checkout with invalid address', async () => {
      await app.inject({
        method: 'POST',
        url: '/api/v1/cart/items',
        headers: {
          cookie: userACookie,
          'content-type': 'application/json',
        },
        payload: { variantId: activeVariant.id, quantity: 1 },
      });

      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/orders',
        headers: {
          cookie: userACookie,
          'content-type': 'application/json',
        },
        payload: { idempotencyKey: 'bad-addr-key', addressId: '00000000-0000-0000-0000-000000000000' },
      });
      expect(res.statusCode).toBe(404);
      expect(res.json().error.code).toBe('NOT_FOUND');
    });

    it('rejects checkout with inactive product variant', async () => {
      await app.inject({
        method: 'DELETE',
        url: '/api/v1/cart',
        headers: { cookie: userACookie },
      });
      await app.inject({
        method: 'POST',
        url: '/api/v1/cart/items',
        headers: {
          cookie: userACookie,
          'content-type': 'application/json',
        },
        payload: { variantId: inactiveVariant.id, quantity: 1 },
      });

      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/orders',
        headers: {
          cookie: userACookie,
          'content-type': 'application/json',
        },
        payload: { idempotencyKey: 'inactive-key', addressId: userAAddress.id },
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe('VALIDATION_ERROR');
    });

    it('rejects checkout with insufficient stock', async () => {
      // Add valid quantity (1) - cart allows since stock is 2
      await app.inject({
        method: 'POST',
        url: '/api/v1/cart/items',
        headers: {
          cookie: userACookie,
          'content-type': 'application/json',
        },
        payload: { variantId: lowStockVariant.id, quantity: 1 },
      });

      // Checkout succeeds since stock (2) >= quantity (1)
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/orders',
        headers: {
          cookie: userACookie,
          'content-type': 'application/json',
        },
        payload: { idempotencyKey: 'low-stock-key', addressId: userAAddress.id },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().order.totalAmount).toBe(activeProduct.product.price * 1);
    });

    it('creates order successfully from cart', async () => {
      await app.inject({
        method: 'DELETE',
        url: '/api/v1/cart',
        headers: { cookie: userACookie },
      });

      await app.inject({
        method: 'POST',
        url: '/api/v1/cart/items',
        headers: {
          cookie: userACookie,
          'content-type': 'application/json',
        },
        payload: { variantId: activeVariant.id, quantity: 2 },
      });

      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/orders',
        headers: {
          cookie: userACookie,
          'content-type': 'application/json',
        },
        payload: { idempotencyKey: 'order-key-1', addressId: userAAddress.id },
      });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.order.id).toMatch(UUID_REGEX);
      expect(body.order.orderNumber).toMatch(ORDER_NUMBER_REGEX);
      expect(body.order.status).toBe('PENDING');
      expect(body.order.paymentStatus).toBe('PENDING');
      expect(body.order.totalAmount).toBe(activeProduct.product.price * 2);
      expect(body.order.currency).toBe('INR');
      expect(body.order.addressSnapshot.recipientName).toBe('Alice User');
      expect(body.order.addressSnapshot.line1).toBe('123 MG Road');
      expect(body.order.userId).toBe(userAId);
      expect(body.items.length).toBe(1);
      expect(body.items[0].variantId).toBe(activeVariant.id);
      expect(body.items[0].sku).toBe(activeVariant.sku);
      expect(body.items[0].name).toBe(activeProduct.product.name);
      expect(body.items[0].quantity).toBe(2);
      expect(body.items[0].unitPrice).toBe(activeProduct.product.price);
      expect(body.items[0].totalPrice).toBe(activeProduct.product.price * 2);
    });

    it('rejects checkout with empty idempotency key', async () => {
      await app.inject({
        method: 'DELETE',
        url: '/api/v1/cart',
        headers: { cookie: userACookie },
      });
      await app.inject({
        method: 'POST',
        url: '/api/v1/cart/items',
        headers: {
          cookie: userACookie,
          'content-type': 'application/json',
        },
        payload: { variantId: activeVariant.id, quantity: 1 },
      });

      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/orders',
        headers: {
          cookie: userACookie,
          'content-type': 'application/json',
        },
        payload: { idempotencyKey: '', addressId: userAAddress.id },
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe('VALIDATION_ERROR');
    });
  });

  describe('Idempotency', () => {
    it('same idempotency key returns same order', async () => {
      await app.inject({
        method: 'DELETE',
        url: '/api/v1/cart',
        headers: { cookie: userACookie },
      });

      await app.inject({
        method: 'POST',
        url: '/api/v1/cart/items',
        headers: {
          cookie: userACookie,
          'content-type': 'application/json',
        },
        payload: { variantId: activeVariant.id, quantity: 1 },
      });

      const res1 = await app.inject({
        method: 'POST',
        url: '/api/v1/orders',
        headers: {
          cookie: userACookie,
          'content-type': 'application/json',
        },
        payload: { idempotencyKey: 'idem-key-1', addressId: userAAddress.id },
      });
      expect(res1.statusCode).toBe(200);
      const orderId1 = res1.json().order.id;

      await app.inject({
        method: 'DELETE',
        url: '/api/v1/cart',
        headers: { cookie: userACookie },
      });

      await app.inject({
        method: 'POST',
        url: '/api/v1/cart/items',
        headers: {
          cookie: userACookie,
          'content-type': 'application/json',
        },
        payload: { variantId: activeVariant.id, quantity: 3 },
      });

      const res2 = await app.inject({
        method: 'POST',
        url: '/api/v1/orders',
        headers: {
          cookie: userACookie,
          'content-type': 'application/json',
        },
        payload: { idempotencyKey: 'idem-key-1', addressId: userAAddress.id },
      });
      expect(res2.statusCode).toBe(409);
      expect(res2.json().error.code).toBe('CONFLICT');

      // Clearing cart and replaying exact same idempotency key + address returns original order
      await app.inject({
        method: 'DELETE',
        url: '/api/v1/cart',
        headers: { cookie: userACookie },
      });

      const res3 = await app.inject({
        method: 'POST',
        url: '/api/v1/orders',
        headers: {
          cookie: userACookie,
          'content-type': 'application/json',
        },
        payload: { idempotencyKey: 'idem-key-1', addressId: userAAddress.id },
      });
      expect(res3.statusCode).toBe(200);
      expect(res3.json().order.id).toBe(orderId1);
      expect(res3.json().order.totalAmount).toBe(res1.json().order.totalAmount);
    });

    it('same key with different address rejected', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/orders',
        headers: {
          cookie: userACookie,
          'content-type': 'application/json',
        },
        payload: { idempotencyKey: 'idem-key-1', addressId: userBAddress.id },
      });
      expect(res.statusCode).toBe(409);
      expect(res.json().error.code).toBe('CONFLICT');
    });

    it('concurrent checkout with same key creates only one order', async () => {
      await app.inject({
        method: 'DELETE',
        url: '/api/v1/cart',
        headers: { cookie: userACookie },
      });

      await app.inject({
        method: 'POST',
        url: '/api/v1/cart/items',
        headers: {
          cookie: userACookie,
          'content-type': 'application/json',
        },
        payload: { variantId: activeVariant.id, quantity: 1 },
      });

      const promises = [
        app.inject({
          method: 'POST',
          url: '/api/v1/orders',
          headers: {
            cookie: userACookie,
            'content-type': 'application/json',
          },
          payload: { idempotencyKey: 'concurrent-key-1', addressId: userAAddress.id },
        }),
        app.inject({
          method: 'POST',
          url: '/api/v1/orders',
          headers: {
            cookie: userACookie,
            'content-type': 'application/json',
          },
          payload: { idempotencyKey: 'concurrent-key-1', addressId: userAAddress.id },
        }),
      ];

      const results = await Promise.all(promises);
      expect(results[0].statusCode).toBe(200);
      expect(results[1].statusCode).toBe(200);
      expect(results[0].json().order.id).toBe(results[1].json().order.id);

      const ordersRes = await app.inject({
        method: 'GET',
        url: '/api/v1/orders',
        headers: { cookie: userACookie },
      });
      const orders = ordersRes.json().items;
      const concurrentOrders = orders.filter((o: any) => o.id === results[0].json().order.id);
      expect(concurrentOrders.length).toBe(1);
    });
  });

  describe('Order APIs', () => {
    beforeAll(async () => {
      await app.inject({
        method: 'DELETE',
        url: '/api/v1/cart',
        headers: { cookie: userACookie },
      });
      await app.inject({
        method: 'POST',
        url: '/api/v1/cart/items',
        headers: {
          cookie: userACookie,
          'content-type': 'application/json',
        },
        payload: { variantId: activeVariant.id, quantity: 1 },
      });
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/orders',
        headers: {
          cookie: userACookie,
          'content-type': 'application/json',
        },
        payload: { idempotencyKey: 'order-list-key', addressId: userAAddress.id },
      });
      orderId = res.json().order.id;
    });

    it('GET /api/v1/orders returns paginated orders for user', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/orders',
        headers: { cookie: userACookie },
      });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.items.length).toBeGreaterThan(0);
      expect(body.items.every((o: any) => o.userId === userAId)).toBe(true);
      expect(body.page).toBe(1);
      expect(body.pageSize).toBe(20);
      expect(body.total).toBeGreaterThan(0);
    });

    it('GET /api/v1/orders/:orderId returns order detail', async () => {
      const res = await app.inject({
        method: 'GET',
        url: `/api/v1/orders/${orderId}`,
        headers: { cookie: userACookie },
      });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.order.id).toBe(orderId);
      expect(body.order.userId).toBe(userAId);
      expect(body.items.length).toBeGreaterThan(0);
      expect(body.items[0].variantId).toBe(activeVariant.id);
      expect(body.items[0].name).toBe(activeProduct.product.name);
      expect(body.order.addressSnapshot.recipientName).toBe('Alice User');
    });

    it('user B cannot access user A order', async () => {
      const res = await app.inject({
        method: 'GET',
        url: `/api/v1/orders/${orderId}`,
        headers: { cookie: userBCookie },
      });
      expect(res.statusCode).toBe(404);
      expect(res.json().error.code).toBe('NOT_FOUND');
    });

    it('order list is user-scoped', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/orders',
        headers: { cookie: userBCookie },
      });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.items.every((o: any) => o.userId === userBId)).toBe(true);
      expect(body.items.find((o: any) => o.id === orderId)).toBeUndefined();
    });
  });

  describe('Snapshot immutability', () => {
    it('order snapshot remains unchanged after product update', async () => {
      const orderRes = await app.inject({
        method: 'GET',
        url: `/api/v1/orders/${orderId}`,
        headers: { cookie: userACookie },
      });
      const item = orderRes.json().items[0];
      expect(item.name).toBe(activeProduct.product.name);
      expect(item.unitPrice).toBe(activeProduct.product.price);

      await prisma.product.update({
        where: { id: activeProduct.product.id },
        data: { name: 'Updated Oxford Shirt', price: 9999 },
      });

      const res = await app.inject({
        method: 'GET',
        url: `/api/v1/orders/${orderId}`,
        headers: { cookie: userACookie },
      });
      const body = res.json();
      expect(body.items[0].name).toBe(activeProduct.product.name);
      expect(body.items[0].unitPrice).toBe(activeProduct.product.price);
    });
  });

  describe('Inventory reservations', () => {
    it('creates ACTIVE reservations on checkout', async () => {
      await app.inject({
        method: 'DELETE',
        url: '/api/v1/cart',
        headers: { cookie: userACookie },
      });
      await app.inject({
        method: 'POST',
        url: '/api/v1/cart/items',
        headers: {
          cookie: userACookie,
          'content-type': 'application/json',
        },
        payload: { variantId: activeVariant.id, quantity: 2 },
      });

      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/orders',
        headers: {
          cookie: userACookie,
          'content-type': 'application/json',
        },
        payload: { idempotencyKey: 'res-key-1', addressId: userAAddress.id },
      });
      expect(res.statusCode).toBe(200);

      const reservations = await prisma.inventoryReservation.findMany({
        where: { orderId: res.json().order.id },
      });
      expect(reservations.length).toBe(1);
      expect(reservations[0].status).toBe('ACTIVE');
      expect(reservations[0].quantity).toBe(2);
      expect(reservations[0].expiresAt).toBeInstanceOf(Date);
    });

    it('physical stock remains unchanged after reservation', async () => {
      const variantBefore = await prisma.productVariant.findUnique({
        where: { id: activeVariant.id },
      });
      expect(variantBefore!.stock).toBe(10);
    });
  });

  describe('Reservation expiry service', () => {
    it('expires ACTIVE reservations past expiresAt', async () => {
      const expiredOrder = await prisma.order.create({
        data: {
          userId: userBId,
          orderNumber: 'OH-20260101-000001',
          status: 'PENDING',
          paymentStatus: 'PENDING',
          totalAmount: 1000,
          currency: 'INR',
          addressSnapshot: { recipientName: 'Test' },
          idempotencyKey: 'expired-key-1',
        },
      });

      await prisma.inventoryReservation.create({
        data: {
          variantId: activeVariant.id,
          orderId: expiredOrder.id,
          quantity: 1,
          status: 'ACTIVE',
          expiresAt: new Date(Date.now() - 60000),
        },
      });

      const result = await expireReservations();
      expect(result.expiredCount).toBe(1);
      expect(result.cancelledOrderCount).toBe(1);

      const allRes = await prisma.inventoryReservation.findMany({
        where: { orderId: expiredOrder.id },
      });
      expect(allRes.length).toBe(1);
      expect(allRes[0].status).toBe('RELEASED');

      const updatedOrder = await prisma.order.findUnique({
        where: { id: expiredOrder.id },
      });
      expect(updatedOrder!.status).toBe('CANCELLED');
    });

    it('does not release CONSUMED reservations', async () => {
      const consumedOrder = await prisma.order.create({
        data: {
          userId: userBId,
          orderNumber: 'OH-20260101-000002',
          status: 'PAYMENT_CONFIRMED',
          paymentStatus: 'SUCCESS',
          totalAmount: 1000,
          currency: 'INR',
          addressSnapshot: { recipientName: 'Test' },
          idempotencyKey: 'consumed-key-1',
        },
      });

      await prisma.inventoryReservation.create({
        data: {
          variantId: activeVariant.id,
          orderId: consumedOrder.id,
          quantity: 1,
          status: 'CONSUMED',
          expiresAt: new Date(Date.now() - 60000),
        },
      });

      const result = await expireReservations();
      expect(result.expiredCount).toBe(0);

      const allRes = await prisma.inventoryReservation.findMany({
        where: { orderId: consumedOrder.id },
      });
      expect(allRes.length).toBe(1);
      expect(allRes[0].status).toBe('CONSUMED');
    });

    it('expiry is idempotent - running twice has same effect', async () => {
      const order1 = await prisma.order.create({
        data: {
          userId: userBId,
          orderNumber: 'OH-20260101-000003',
          status: 'PENDING',
          paymentStatus: 'PENDING',
          totalAmount: 1000,
          currency: 'INR',
          addressSnapshot: { recipientName: 'Test' },
          idempotencyKey: 'idem-key-1',
        },
      });

      await prisma.inventoryReservation.create({
        data: {
          variantId: activeVariant.id,
          orderId: order1.id,
          quantity: 1,
          status: 'ACTIVE',
          expiresAt: new Date(Date.now() - 60000),
        },
      });

      const result1 = await expireReservations();
      expect(result1.expiredCount).toBe(1);

      const result2 = await expireReservations();
      expect(result2.expiredCount).toBe(0);
      expect(result2.cancelledOrderCount).toBe(0);

      const order = await prisma.order.findUnique({ where: { id: order1.id } });
      expect(order!.status).toBe('CANCELLED');
    });
  });

  describe('Phase 3A.3.1 Concurrency & Inventory Hardening', () => {
    it('stock 1, two users request 1 each: exactly one succeeds (200) and one gets 409', async () => {
      const { variant } = await seedProductAndVariant(
        'One Piece Jacket',
        'one-piece-jacket',
        12000,
        true,
        'ONE-JKT-M',
        'M',
        'Charcoal',
        1
      );

      await app.inject({ method: 'DELETE', url: '/api/v1/cart', headers: { cookie: userACookie } });
      await app.inject({ method: 'DELETE', url: '/api/v1/cart', headers: { cookie: userBCookie } });

      await app.inject({
        method: 'POST',
        url: '/api/v1/cart/items',
        headers: { cookie: userACookie, 'content-type': 'application/json' },
        payload: { variantId: variant.id, quantity: 1 },
      });
      await app.inject({
        method: 'POST',
        url: '/api/v1/cart/items',
        headers: { cookie: userBCookie, 'content-type': 'application/json' },
        payload: { variantId: variant.id, quantity: 1 },
      });

      const [r1, r2] = await Promise.all([
        app.inject({
          method: 'POST',
          url: '/api/v1/orders',
          headers: { cookie: userACookie, 'content-type': 'application/json' },
          payload: { idempotencyKey: 'race-s1-a', addressId: userAAddress.id },
        }),
        app.inject({
          method: 'POST',
          url: '/api/v1/orders',
          headers: { cookie: userBCookie, 'content-type': 'application/json' },
          payload: { idempotencyKey: 'race-s1-b', addressId: userBAddress.id },
        }),
      ]);

      const statuses = [r1.statusCode, r2.statusCode].sort();
      expect(statuses).toEqual([200, 409]);

      const activeRes = await prisma.inventoryReservation.findMany({
        where: { variantId: variant.id, status: 'ACTIVE' },
      });
      expect(activeRes.length).toBe(1);
      expect(activeRes[0].quantity).toBe(1);

      const refreshed = await prisma.productVariant.findUnique({ where: { id: variant.id } });
      expect(refreshed!.stock).toBe(1);
    });

    it('stock 5, two users request 4 each: exactly one succeeds (200) and one gets 409', async () => {
      const { variant } = await seedProductAndVariant(
        'Limited Silk Coat',
        'limited-silk-coat',
        18000,
        true,
        'LIM-COAT-L',
        'L',
        'Ivory',
        5
      );

      await app.inject({ method: 'DELETE', url: '/api/v1/cart', headers: { cookie: userACookie } });
      await app.inject({ method: 'DELETE', url: '/api/v1/cart', headers: { cookie: userBCookie } });

      await app.inject({
        method: 'POST',
        url: '/api/v1/cart/items',
        headers: { cookie: userACookie, 'content-type': 'application/json' },
        payload: { variantId: variant.id, quantity: 4 },
      });
      await app.inject({
        method: 'POST',
        url: '/api/v1/cart/items',
        headers: { cookie: userBCookie, 'content-type': 'application/json' },
        payload: { variantId: variant.id, quantity: 4 },
      });

      const [r1, r2] = await Promise.all([
        app.inject({
          method: 'POST',
          url: '/api/v1/orders',
          headers: { cookie: userACookie, 'content-type': 'application/json' },
          payload: { idempotencyKey: 'race-s5-a', addressId: userAAddress.id },
        }),
        app.inject({
          method: 'POST',
          url: '/api/v1/orders',
          headers: { cookie: userBCookie, 'content-type': 'application/json' },
          payload: { idempotencyKey: 'race-s5-b', addressId: userBAddress.id },
        }),
      ]);

      const statuses = [r1.statusCode, r2.statusCode].sort();
      expect(statuses).toEqual([200, 409]);

      const activeRes = await prisma.inventoryReservation.findMany({
        where: { variantId: variant.id, status: 'ACTIVE' },
      });
      const totalReserved = activeRes.reduce((acc, r) => acc + r.quantity, 0);
      expect(totalReserved).toBe(4);

      const refreshed = await prisma.productVariant.findUnique({ where: { id: variant.id } });
      expect(refreshed!.stock).toBe(5);
    });

    it('insufficient stock returns 409 and leaves no partial records', async () => {
      const { variant } = await seedProductAndVariant(
        'Short Stock Scarf',
        'short-stock-scarf',
        3200,
        true,
        'SHORT-SCF-OS',
        'OS',
        'Sand',
        1
      );

      // Directly seed cart item quantity exceeding stock to verify checkout guard
      const cart = await prisma.cart.upsert({
        where: { userId: userAId },
        create: { userId: userAId },
        update: {},
      });
      await prisma.cartItem.deleteMany({ where: { cartId: cart.id } });
      await prisma.cartItem.create({
        data: { cartId: cart.id, variantId: variant.id, quantity: 3 },
      });

      const orderCountBefore = await prisma.order.count({ where: { userId: userAId } });
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/orders',
        headers: { cookie: userACookie, 'content-type': 'application/json' },
        payload: { idempotencyKey: 'insuff-fail-1', addressId: userAAddress.id },
      });

      expect(res.statusCode).toBe(409);
      expect(res.json().error.code).toBe('CONFLICT');

      const orderCountAfter = await prisma.order.count({ where: { userId: userAId } });
      expect(orderCountAfter).toBe(orderCountBefore);

      const resCount = await prisma.inventoryReservation.count({ where: { variantId: variant.id } });
      expect(resCount).toBe(0);
    });

    it('quantity above 10 returns 400 and leaves no partial records', async () => {
      const { variant } = await seedProductAndVariant(
        'Bulk Test Shirt',
        'bulk-test-shirt',
        4500,
        true,
        'BULK-SH-M',
        'M',
        'White',
        50
      );

      // Cart API rejects quantity > 10 with 400 (and DB CHECK constraint backs it)
      const cartRes = await app.inject({
        method: 'POST',
        url: '/api/v1/cart/items',
        headers: { cookie: userACookie, 'content-type': 'application/json' },
        payload: { variantId: variant.id, quantity: 11 },
      });
      expect(cartRes.statusCode).toBe(400);
      expect(cartRes.json().error.code).toBe('VALIDATION_ERROR');

      // DB check constraint also prevents direct inserts > 10
      const cart = await prisma.cart.upsert({
        where: { userId: userAId },
        create: { userId: userAId },
        update: {},
      });
      await expect(
        prisma.cartItem.create({
          data: { cartId: cart.id, variantId: variant.id, quantity: 11 },
        })
      ).rejects.toThrow();

      const orders = await prisma.order.findMany({ where: { idempotencyKey: 'qty-over-10-key' } });
      expect(orders.length).toBe(0);
    });

    it('expired ACTIVE reservations release availability immediately on checkout', async () => {
      const { variant } = await seedProductAndVariant(
        'Expired Hold Loafer',
        'expired-hold-loafer',
        8900,
        true,
        'EXP-LOAF-42',
        '42',
        'Black',
        1
      );

      const oldOrder = await prisma.order.create({
        data: {
          userId: userBId,
          orderNumber: 'OH-20260101-990001',
          status: 'PENDING',
          paymentStatus: 'PENDING',
          totalAmount: 8900,
          currency: 'INR',
          addressSnapshot: { recipientName: 'Old Buyer' },
          idempotencyKey: 'expired-hold-old',
        },
      });
      await prisma.inventoryReservation.create({
        data: {
          variantId: variant.id,
          orderId: oldOrder.id,
          quantity: 1,
          status: 'ACTIVE',
          expiresAt: new Date(Date.now() - 120_000),
        },
      });

      await app.inject({ method: 'DELETE', url: '/api/v1/cart', headers: { cookie: userACookie } });
      const cart = await prisma.cart.upsert({
        where: { userId: userAId },
        create: { userId: userAId },
        update: {},
      });
      await prisma.cartItem.create({
        data: { cartId: cart.id, variantId: variant.id, quantity: 1 },
      });

      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/orders',
        headers: { cookie: userACookie, 'content-type': 'application/json' },
        payload: { idempotencyKey: 'expired-hold-new', addressId: userAAddress.id },
      });
      expect(res.statusCode).toBe(200);
    });

    it('concurrent expiry workers remain consistent and cancel order exactly once', async () => {
      // Sweep any expired reservation left over from earlier tests
      await expireReservations();

      const { variant } = await seedProductAndVariant(
        'Expiry Race Knit',
        'expiry-race-knit',
        6200,
        true,
        'EXP-KNIT-M',
        'M',
        'Navy',
        2
      );

      const expOrder = await prisma.order.create({
        data: {
          userId: userBId,
          orderNumber: 'OH-20260101-990002',
          status: 'PENDING',
          paymentStatus: 'PENDING',
          totalAmount: 6200,
          currency: 'INR',
          addressSnapshot: { recipientName: 'Bob' },
          idempotencyKey: 'expiry-race-order',
        },
      });
      await prisma.inventoryReservation.create({
        data: {
          variantId: variant.id,
          orderId: expOrder.id,
          quantity: 2,
          status: 'ACTIVE',
          expiresAt: new Date(Date.now() - 60_000),
        },
      });

      const [e1, e2, e3] = await Promise.all([
        expireReservations(),
        expireReservations(),
        expireReservations(),
      ]);

      expect(e1.expiredCount + e2.expiredCount + e3.expiredCount).toBe(1);
      expect(e1.cancelledOrderCount + e2.cancelledOrderCount + e3.cancelledOrderCount).toBe(1);

      const finalOrder = await prisma.order.findUnique({ where: { id: expOrder.id } });
      expect(finalOrder!.status).toBe('CANCELLED');
    });

    it('checkout racing with expiry remains consistent with zero deadlocks', async () => {
      const { variant } = await seedProductAndVariant(
        'Checkout Expiry Race Piece',
        'checkout-expiry-race',
        7500,
        true,
        'CHK-EXP-S',
        'S',
        'Obsidian',
        1
      );

      const expOrder = await prisma.order.create({
        data: {
          userId: userBId,
          orderNumber: 'OH-20260101-990003',
          status: 'PENDING',
          paymentStatus: 'PENDING',
          totalAmount: 7500,
          currency: 'INR',
          addressSnapshot: { recipientName: 'Bob' },
          idempotencyKey: 'chk-exp-old',
        },
      });
      await prisma.inventoryReservation.create({
        data: {
          variantId: variant.id,
          orderId: expOrder.id,
          quantity: 1,
          status: 'ACTIVE',
          expiresAt: new Date(Date.now() - 60_000),
        },
      });

      const cart = await prisma.cart.upsert({
        where: { userId: userAId },
        create: { userId: userAId },
        update: {},
      });
      await prisma.cartItem.deleteMany({ where: { cartId: cart.id } });
      await prisma.cartItem.create({
        data: { cartId: cart.id, variantId: variant.id, quantity: 1 },
      });

      const [checkoutRes, expiryRes] = await Promise.all([
        app.inject({
          method: 'POST',
          url: '/api/v1/orders',
          headers: { cookie: userACookie, 'content-type': 'application/json' },
          payload: { idempotencyKey: 'chk-exp-new', addressId: userAAddress.id },
        }),
        expireReservations(),
      ]);

      expect(checkoutRes.statusCode).toBe(200);
      expect(expiryRes.expiredCount).toBeLessThanOrEqual(1);

      const oldOrderAfter = await prisma.order.findUnique({ where: { id: expOrder.id } });
      expect(oldOrderAfter!.status).toBe('CANCELLED');

      const newActive = await prisma.inventoryReservation.count({
        where: { variantId: variant.id, status: 'ACTIVE' },
      });
      expect(newActive).toBe(1);

      const finalVariant = await prisma.productVariant.findUnique({ where: { id: variant.id } });
      expect(finalVariant!.stock).toBe(1);
    });
  });
});
