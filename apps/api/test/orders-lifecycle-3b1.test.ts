import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { Prisma } from '@prisma/client';
import { buildApp } from '../src/index.js';
import { resetEnvCache } from '../src/lib/env.js';
import {
  isRetryableAdminOrderConflict,
  runAdminOrderTx,
} from '../src/routes/admin-orders.js';
import { FakeRazorpayClient } from './helpers/fake-razorpay.js';
import { prisma, cleanupTestDb } from './setup.js';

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

async function signUp(
  app: Awaited<ReturnType<typeof buildApp>>,
  email: string,
  name: string,
  makeAdmin = false
): Promise<{ cookie: string; userId: string }> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/sign-up/email',
    headers: { origin: 'http://localhost:3000', 'content-type': 'application/json' },
    payload: { email, password: 'StrongPassword!123', name },
  });
  expect(res.statusCode).toBe(200);
  const userId = res.json().user.id as string;
  if (makeAdmin) {
    await prisma.user.update({ where: { id: userId }, data: { role: 'ADMIN', emailVerified: true } });
    process.env.ADMIN_OWNER_EMAIL = email;
    resetEnvCache();
  }
  return {
    cookie: buildCookieHeader(extractSetCookies(res.headers)),
    userId,
  };
}

describe('Backend Milestone 3B.1 — Order Lifecycle, Fulfillment, Reconciliation & Pricing', () => {
  let app!: Awaited<ReturnType<typeof buildApp>>;
  let fakeRazorpay!: FakeRazorpayClient;

  let adminCookie = '';
  let custACookie = '';
  let custAId = '';
  let custBCookie = '';
  let custAAddressId = '';
  let categoryId = '';

  async function seedVariant(sku: string, price: number, priceAdj: number, stock: number) {
    const product = await prisma.product.create({
      data: {
        slug: `m3b1-${sku.toLowerCase()}-${Math.floor(Math.random() * 100000)}`,
        name: `Product ${sku}`,
        price,
        currency: 'INR',
        categoryId,
        isActive: true,
      },
    });
    const variant = await prisma.productVariant.create({
      data: {
        sku,
        size: 'M',
        color: 'Obsidian',
        priceAdj,
        stock,
        productId: product.id,
      },
    });
    return { product, variant };
  }

  async function sendCaptureWebhook(params: {
    eventId: string;
    paymentId: string;
    orderId: string;
    amount: number;
  }) {
    const rawBody = JSON.stringify({
      event: 'payment.captured',
      created_at: Math.floor(Date.now() / 1000),
      payload: {
        payment: {
          entity: {
            id: params.paymentId,
            order_id: params.orderId,
            amount: params.amount,
            currency: 'INR',
            status: 'captured',
          },
        },
      },
    });
    return app.inject({
      method: 'POST',
      url: '/api/v1/webhooks/razorpay',
      headers: {
        'content-type': 'application/json',
        'x-razorpay-signature': fakeRazorpay.signWebhookPayload(rawBody),
        'x-razorpay-event-id': params.eventId,
      },
      payload: rawBody,
    });
  }

  beforeAll(async () => {
    await cleanupTestDb();
    fakeRazorpay = new FakeRazorpayClient();
    app = buildApp({ razorpayClient: fakeRazorpay });
    await app.ready();

    const admin = await signUp(app, 'm3b1-admin@offhour.test', 'Admin 3B1', true);
    const custA = await signUp(app, 'm3b1-alice@offhour.test', 'Alice 3B1', false);
    const custB = await signUp(app, 'm3b1-bob@offhour.test', 'Bob 3B1', false);

    adminCookie = admin.cookie;
    custACookie = custA.cookie;
    custAId = custA.userId;
    custBCookie = custB.cookie;

    const addr = await prisma.address.create({
      data: {
        userId: custAId,
        recipientName: 'Alice 3B1',
        phone: '+919876543210',
        line1: '10 Atelier Lane',
        city: 'Mumbai',
        state: 'Maharashtra',
        postalCode: '400050',
        country: 'IN',
        isDefault: true,
      },
    });
    custAAddressId = addr.id;

    const cat = await prisma.category.create({
      data: { slug: 'm3b1-cat', name: 'M3B1 Cat' },
    });
    categoryId = cat.id;
  });

  beforeEach(() => {
    fakeRazorpay.reset();
  });

  afterAll(async () => {
    if (app) await app.close();
    await cleanupTestDb();
    await prisma.$disconnect();
  });

  it('computes product.price + variant.priceAdj consistently across cart and checkout', async () => {
    const { variant: plusVar } = await seedVariant('ADJ-PLUS', 5000, 1200, 5);
    const { variant: minusVar } = await seedVariant('ADJ-MINUS', 5000, -500, 5);

    await app.inject({ method: 'DELETE', url: '/api/v1/cart', headers: { cookie: custACookie } });
    await app.inject({
      method: 'POST',
      url: '/api/v1/cart/items',
      headers: { cookie: custACookie, 'content-type': 'application/json' },
      payload: { variantId: plusVar.id, quantity: 2 },
    });
    const cartRes = await app.inject({
      method: 'POST',
      url: '/api/v1/cart/items',
      headers: { cookie: custACookie, 'content-type': 'application/json' },
      payload: { variantId: minusVar.id, quantity: 1 },
    });
    expect(cartRes.statusCode).toBe(200);
    // (5000 + 1200) * 2 + (5000 - 500) * 1 = 12400 + 4500 = 16900
    expect(cartRes.json().totalAmount).toBe(16900);

    const orderRes = await app.inject({
      method: 'POST',
      url: '/api/v1/orders',
      headers: { cookie: custACookie, 'content-type': 'application/json' },
      payload: { idempotencyKey: 'm3b1-price-adj-1', addressId: custAAddressId },
    });
    expect(orderRes.statusCode).toBe(200);
    expect(orderRes.json().order.totalAmount).toBe(16900);

    const plusItem = orderRes.json().items.find((i: { variantId: string }) => i.variantId === plusVar.id);
    const minusItem = orderRes.json().items.find((i: { variantId: string }) => i.variantId === minusVar.id);
    expect(plusItem.unitPrice).toBe(6200);
    expect(plusItem.totalPrice).toBe(12400);
    expect(minusItem.unitPrice).toBe(4500);
    expect(minusItem.totalPrice).toBe(4500);
  });

  it('allows owner to cancel unpaid order, releases reservations idempotently, and enforces auth/ownership', async () => {
    const { variant } = await seedVariant('CANCEL-1', 4000, 0, 1);

    await app.inject({ method: 'DELETE', url: '/api/v1/cart', headers: { cookie: custACookie } });
    await app.inject({
      method: 'POST',
      url: '/api/v1/cart/items',
      headers: { cookie: custACookie, 'content-type': 'application/json' },
      payload: { variantId: variant.id, quantity: 1 },
    });
    const orderRes = await app.inject({
      method: 'POST',
      url: '/api/v1/orders',
      headers: { cookie: custACookie, 'content-type': 'application/json' },
      payload: { idempotencyKey: 'm3b1-cancel-1', addressId: custAAddressId },
    });
    const orderId = orderRes.json().order.id as string;

    // Unauth 401
    expect(
      (await app.inject({ method: 'POST', url: `/api/v1/orders/${orderId}/cancel` })).statusCode
    ).toBe(401);

    // Cross-user 404
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/v1/orders/${orderId}/cancel`,
          headers: { cookie: custBCookie },
        })
      ).statusCode
    ).toBe(404);

    // Owner cancels cleanly
    const c1 = await app.inject({
      method: 'POST',
      url: `/api/v1/orders/${orderId}/cancel`,
      headers: { cookie: custACookie, 'content-type': 'application/json' },
      payload: { reason: 'Changed size preference' },
    });
    expect(c1.statusCode).toBe(200);
    expect(c1.json().order.status).toBe('CANCELLED');
    expect(c1.json().releasedReservations).toBe(1);

    // Idempotent second cancel creates no duplicate OrderEvent
    const c2 = await app.inject({
      method: 'POST',
      url: `/api/v1/orders/${orderId}/cancel`,
      headers: { cookie: custACookie },
    });
    expect(c2.statusCode).toBe(200);
    expect(c2.json().order.status).toBe('CANCELLED');

    const cancelEvents = await prisma.orderEvent.findMany({
      where: { orderId, eventType: 'ORDER_CANCELLED' },
    });
    expect(cancelEvents.length).toBe(1);
    expect(cancelEvents[0].actorType).toBe('CUSTOMER');

    // Released reservation immediately frees stock for Bob
    const bobAddr = await prisma.address.create({
      data: {
        userId: (await prisma.user.findUniqueOrThrow({ where: { email: 'm3b1-bob@offhour.test' } })).id,
        recipientName: 'Bob',
        phone: '+919876543211',
        line1: '11 Lane',
        city: 'Pune',
        state: 'MH',
        postalCode: '411001',
        country: 'IN',
        isDefault: true,
      },
    });
    await app.inject({
      method: 'POST',
      url: '/api/v1/cart/items',
      headers: { cookie: custBCookie, 'content-type': 'application/json' },
      payload: { variantId: variant.id, quantity: 1 },
    });
    const bobOrder = await app.inject({
      method: 'POST',
      url: '/api/v1/orders',
      headers: { cookie: custBCookie, 'content-type': 'application/json' },
      payload: { idempotencyKey: 'm3b1-bob-after-cancel', addressId: bobAddr.id },
    });
    expect(bobOrder.statusCode).toBe(200);
  });

  it('handles concurrent customer cancellation vs payment.captured safely with zero deadlocks', async () => {
    const { variant } = await seedVariant('RACE-CXL-CAP', 6000, 0, 1);

    await app.inject({ method: 'DELETE', url: '/api/v1/cart', headers: { cookie: custACookie } });
    await app.inject({
      method: 'POST',
      url: '/api/v1/cart/items',
      headers: { cookie: custACookie, 'content-type': 'application/json' },
      payload: { variantId: variant.id, quantity: 1 },
    });
    const orderRes = await app.inject({
      method: 'POST',
      url: '/api/v1/orders',
      headers: { cookie: custACookie, 'content-type': 'application/json' },
      payload: { idempotencyKey: 'm3b1-race-key', addressId: custAAddressId },
    });
    const orderId = orderRes.json().order.id as string;

    const payInit = await app.inject({
      method: 'POST',
      url: `/api/v1/orders/${orderId}/payment`,
      headers: { cookie: custACookie },
    });
    const rzpOrderId = payInit.json().razorpayOrder.id as string;

    const [cancelRes, captureRes] = await Promise.all([
      app.inject({
        method: 'POST',
        url: `/api/v1/orders/${orderId}/cancel`,
        headers: { cookie: custACookie },
      }),
      sendCaptureWebhook({
        eventId: 'evt_m3b1_race_cap',
        paymentId: 'pay_m3b1_race_cap',
        orderId: rzpOrderId,
        amount: 6000,
      }),
    ]);

    expect(captureRes.statusCode).toBe(200);
    expect([200, 409]).toContain(cancelRes.statusCode);

    const finalOrder = await prisma.order.findUniqueOrThrow({ where: { id: orderId } });
    const finalVariant = await prisma.productVariant.findUniqueOrThrow({ where: { id: variant.id } });
    expect(finalVariant.stock).toBeGreaterThanOrEqual(0);

    if (finalOrder.status === 'PAYMENT_CONFIRMED') {
      expect(cancelRes.statusCode).toBe(409);
      expect(finalVariant.stock).toBe(0);
    } else {
      expect(finalOrder.status).toBe('CANCELLED');
      expect(finalVariant.stock).toBe(1);
      const recon = await prisma.paymentReconciliation.findFirst({ where: { orderId } });
      expect(recon!.status).toBe('OPEN');
    }
  });

  it('supports admin order list/detail, fulfillment lifecycle, shipment tracking, and OrderEvent audit trail', async () => {
    const { variant } = await seedVariant('FULFILL-1', 8000, 500, 3);

    await app.inject({ method: 'DELETE', url: '/api/v1/cart', headers: { cookie: custACookie } });
    await app.inject({
      method: 'POST',
      url: '/api/v1/cart/items',
      headers: { cookie: custACookie, 'content-type': 'application/json' },
      payload: { variantId: variant.id, quantity: 1 },
    });
    const orderRes = await app.inject({
      method: 'POST',
      url: '/api/v1/orders',
      headers: { cookie: custACookie, 'content-type': 'application/json' },
      payload: { idempotencyKey: 'm3b1-fulfill-key', addressId: custAAddressId },
    });
    const orderId = orderRes.json().order.id as string;
    const orderNumber = orderRes.json().order.orderNumber as string;

    // RBAC checks
    expect((await app.inject({ method: 'GET', url: '/api/v1/admin/orders' })).statusCode).toBe(401);
    expect(
      (await app.inject({ method: 'GET', url: '/api/v1/admin/orders', headers: { cookie: custACookie } })).statusCode
    ).toBe(403);

    // Cannot fulfill unpaid order (409)
    const unpaidFulfill = await app.inject({
      method: 'PATCH',
      url: `/api/v1/admin/orders/${orderId}/fulfill`,
      headers: { cookie: adminCookie, 'content-type': 'application/json' },
      payload: { carrier: 'BlueDart', trackingNumber: 'BD123' },
    });
    expect(unpaidFulfill.statusCode).toBe(409);

    // Capture payment (amount 8500 = 8000 + 500 priceAdj)
    const payInit = await app.inject({
      method: 'POST',
      url: `/api/v1/orders/${orderId}/payment`,
      headers: { cookie: custACookie },
    });
    expect(payInit.json().razorpayOrder.amount).toBe(8500);
    await sendCaptureWebhook({
      eventId: 'evt_m3b1_fulfill_cap',
      paymentId: 'pay_m3b1_fulfill_cap',
      orderId: payInit.json().razorpayOrder.id,
      amount: 8500,
    });

    // Customer cannot cancel paid order (409)
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/v1/orders/${orderId}/cancel`,
          headers: { cookie: custACookie },
        })
      ).statusCode
    ).toBe(409);

    // Reject javascript: trackingUrl (400)
    const badUrl = await app.inject({
      method: 'PATCH',
      url: `/api/v1/admin/orders/${orderId}/fulfill`,
      headers: { cookie: adminCookie, 'content-type': 'application/json' },
      payload: {
        carrier: 'BlueDart',
        trackingNumber: 'BD123',
        trackingUrl: 'javascript:alert(1)',
      },
    });
    expect(badUrl.statusCode).toBe(400);

    // Fulfill order
    const fulfillRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/admin/orders/${orderId}/fulfill`,
      headers: { cookie: adminCookie, 'content-type': 'application/json' },
      payload: {
        carrier: 'BlueDart',
        trackingNumber: 'BD-998877',
        trackingUrl: 'https://track.example.com/BD-998877',
      },
    });
    expect(fulfillRes.statusCode).toBe(200);
    expect(fulfillRes.json().order.status).toBe('FULFILLED');
    expect(fulfillRes.json().order.carrier).toBe('BlueDart');
    expect(fulfillRes.json().order.trackingNumber).toBe('BD-998877');
    expect(fulfillRes.json().order.shippedAt).toBeTruthy();

    // Admin list filter by orderNumber
    const listRes = await app.inject({
      method: 'GET',
      url: `/api/v1/admin/orders?orderNumber=${orderNumber}&status=FULFILLED`,
      headers: { cookie: adminCookie },
    });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json().items.length).toBe(1);

    // Admin detail includes full append-only OrderEvent timeline
    const detailRes = await app.inject({
      method: 'GET',
      url: `/api/v1/admin/orders/${orderId}`,
      headers: { cookie: adminCookie },
    });
    expect(detailRes.statusCode).toBe(200);
    const eventTypes = detailRes.json().events.map((e: { eventType: string }) => e.eventType);
    expect(eventTypes).toEqual(['ORDER_CREATED', 'PAYMENT_CAPTURED', 'ORDER_FULFILLED']);
  });

  it('manually resolves OPEN reconciliation with required note and blocks double resolution', async () => {
    const order = await prisma.order.create({
      data: {
        userId: custAId,
        orderNumber: 'OH-20261226-777001',
        status: 'CANCELLED',
        paymentStatus: 'SUCCESS',
        totalAmount: 5000,
        currency: 'INR',
        addressSnapshot: { line1: '10 Atelier Lane' },
      },
    });
    const recon = await prisma.paymentReconciliation.create({
      data: {
        orderId: order.id,
        amount: 5000,
        reason: 'LATE_CAPTURE_ON_CANCELLED_ORDER',
        status: 'OPEN',
      },
    });

    // Empty note rejected (400)
    const badRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/admin/reconciliations/${recon.id}`,
      headers: { cookie: adminCookie, 'content-type': 'application/json' },
      payload: { resolution: '   ' },
    });
    expect(badRes.statusCode).toBe(400);

    // Customer forbidden (403)
    const custRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/admin/reconciliations/${recon.id}`,
      headers: { cookie: custACookie, 'content-type': 'application/json' },
      payload: { resolution: 'Trying as customer' },
    });
    expect(custRes.statusCode).toBe(403);

    // Admin resolves cleanly
    const okRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/admin/reconciliations/${recon.id}`,
      headers: { cookie: adminCookie, 'content-type': 'application/json' },
      payload: { resolution: 'Verified refund settlement reference RF-2026-01' },
    });
    expect(okRes.statusCode).toBe(200);
    expect(okRes.json().reconciliation.status).toBe('RESOLVED');
    expect(okRes.json().reconciliation.resolvedAt).toBeTruthy();

    // Re-resolving returns 409
    const dupRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/admin/reconciliations/${recon.id}`,
      headers: { cookie: adminCookie, 'content-type': 'application/json' },
      payload: { resolution: 'Second attempt' },
    });
    expect(dupRes.statusCode).toBe(409);

    const events = await prisma.orderEvent.findMany({
      where: { orderId: order.id, eventType: 'RECONCILIATION_RESOLVED' },
    });
    expect(events.length).toBe(1);
    expect(events[0].actorType).toBe('ADMIN');
  });

  it('rejects deliveredAt earlier than shippedAt and serializes concurrent reconciliation resolutions', async () => {
    const order = await prisma.order.create({
      data: {
        userId: custAId,
        orderNumber: `OH-3B1-EDGE-${Math.floor(Math.random() * 100000)}`,
        status: 'PAYMENT_CONFIRMED',
        paymentStatus: 'SUCCESS',
        totalAmount: 7500,
        currency: 'INR',
        addressSnapshot: { line1: '10 Atelier Lane' },
      },
    });

    const badDateRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/admin/orders/${order.id}/fulfill`,
      headers: { cookie: adminCookie, 'content-type': 'application/json' },
      payload: {
        carrier: 'BlueDart',
        trackingNumber: 'BD-DATE-CHECK',
        shippedAt: '2026-12-26T12:00:00.000Z',
        deliveredAt: '2026-12-25T12:00:00.000Z',
      },
    });
    expect(badDateRes.statusCode).toBe(400);

    const recon = await prisma.paymentReconciliation.create({
      data: {
        orderId: order.id,
        amount: 7500,
        reason: 'LATE_CAPTURE_ON_CANCELLED_ORDER',
        status: 'OPEN',
      },
    });

    const [r1, r2] = await Promise.all([
      app.inject({
        method: 'PATCH',
        url: `/api/v1/admin/reconciliations/${recon.id}`,
        headers: { cookie: adminCookie, 'content-type': 'application/json' },
        payload: { resolution: 'Concurrent note A' },
      }),
      app.inject({
        method: 'PATCH',
        url: `/api/v1/admin/reconciliations/${recon.id}`,
        headers: { cookie: adminCookie, 'content-type': 'application/json' },
        payload: { resolution: 'Concurrent note B' },
      }),
    ]);

    expect([r1.statusCode, r2.statusCode].sort()).toEqual([200, 409]);

    const resolvedEvents = await prisma.orderEvent.findMany({
      where: { orderId: order.id, eventType: 'RECONCILIATION_RESOLVED' },
    });
    expect(resolvedEvents).toHaveLength(1);
  });

  it('retries admin order transactions on P2034/40P01/40001, stops after 4 attempts, and never retries other errors', async () => {
    const p2034 = new Prisma.PrismaClientKnownRequestError('Write conflict', {
      code: 'P2034',
      clientVersion: '6.19.3',
    });
    const pg40P01 = new Prisma.PrismaClientKnownRequestError('Deadlock', {
      code: 'P2010',
      clientVersion: '6.19.3',
      meta: { code: '40P01' },
    });
    const pg40001 = new Prisma.PrismaClientKnownRequestError('Serialization failure', {
      code: 'P2010',
      clientVersion: '6.19.3',
      meta: { code: '40001' },
    });
    const p2002 = new Prisma.PrismaClientKnownRequestError('Unique violation', {
      code: 'P2002',
      clientVersion: '6.19.3',
    });

    expect(isRetryableAdminOrderConflict(p2034)).toBe(true);
    expect(isRetryableAdminOrderConflict(pg40P01)).toBe(true);
    expect(isRetryableAdminOrderConflict(pg40001)).toBe(true);
    expect(isRetryableAdminOrderConflict(p2002)).toBe(false);
    expect(isRetryableAdminOrderConflict(new Error('Insufficient stock'))).toBe(false);

    // 1. Succeeds on attempt 3 after P2034 and 40P01 (full callback rerun each time)
    let attempts = 0;
    const okResult = await runAdminOrderTx(
      async () => {
        attempts += 1;
        if (attempts === 1) throw p2034;
        if (attempts === 2) throw pg40P01;
        return { kind: 'ok' as const, attempt: attempts };
      },
      async (cb) => cb({} as Prisma.TransactionClient)
    );
    expect(attempts).toBe(3);
    expect(okResult).toEqual({ kind: 'ok', attempt: 3 });

    // 2. Exhausts bounded retries strictly at 4 attempts
    let exhaustedAttempts = 0;
    await expect(
      runAdminOrderTx(
        async () => {
          exhaustedAttempts += 1;
          throw pg40001;
        },
        async (cb) => cb({} as Prisma.TransactionClient)
      )
    ).rejects.toBe(pg40001);
    expect(exhaustedAttempts).toBe(4);

    // 3. Non-retryable error fails immediately on attempt 1
    let nonRetryAttempts = 0;
    await expect(
      runAdminOrderTx(
        async () => {
          nonRetryAttempts += 1;
          throw p2002;
        },
        async (cb) => cb({} as Prisma.TransactionClient)
      )
    ).rejects.toBe(p2002);
    expect(nonRetryAttempts).toBe(1);
  });
});
