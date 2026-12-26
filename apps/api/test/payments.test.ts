import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { buildApp } from '../src/index.js';
import { RazorpayApiError } from '../src/lib/razorpay.js';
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
  name: string
): Promise<{ cookie: string; userId: string }> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/sign-up/email',
    headers: { origin: 'http://localhost:3000', 'content-type': 'application/json' },
    payload: { email, password: 'StrongPassword!123', name },
  });
  expect(res.statusCode).toBe(200);
  return {
    cookie: buildCookieHeader(extractSetCookies(res.headers)),
    userId: res.json().user.id,
  };
}

describe('Phase 3A.4.2 — Payment Attempts & Signature Verification APIs', () => {
  let app!: Awaited<ReturnType<typeof buildApp>>;
  let fakeRazorpay!: FakeRazorpayClient;

  let userACookie = '';
  let userAId = '';
  let userBCookie = '';
  let variantId = '';
  let userAAddressId = '';

  async function createOrderWithReservation(
    userId: string,
    opts: { totalAmount?: number; status?: 'PENDING' | 'CANCELLED' | 'PAYMENT_CONFIRMED'; expiresOffsetMs?: number; orderNumber?: string } = {}
  ) {
    const order = await prisma.order.create({
      data: {
        userId,
        orderNumber: opts.orderNumber ?? `OH-20261226-${Math.floor(Math.random() * 1_000_000).toString().padStart(6, '0')}`,
        status: opts.status ?? 'PENDING',
        paymentStatus: opts.status === 'PAYMENT_CONFIRMED' ? 'SUCCESS' : 'PENDING',
        totalAmount: opts.totalAmount ?? 4500,
        currency: 'INR',
        addressSnapshot: {
          recipientName: 'Alice',
          phone: '+919876543210',
          line1: '12 MG Road',
          line2: null,
          city: 'Bengaluru',
          state: 'Karnataka',
          postalCode: '560001',
          country: 'IN',
        },
      },
    });
    await prisma.inventoryReservation.create({
      data: {
        orderId: order.id,
        variantId,
        quantity: 1,
        status: 'ACTIVE',
        expiresAt: new Date(Date.now() + (opts.expiresOffsetMs ?? 15 * 60 * 1000)),
      },
    });
    return order;
  }

  beforeAll(async () => {
    await cleanupTestDb();
    fakeRazorpay = new FakeRazorpayClient();
    app = buildApp({ razorpayClient: fakeRazorpay });
    await app.ready();

    const userA = await signUp(app, 'pay-alice@offhour.test', 'Pay Alice');
    const userB = await signUp(app, 'pay-bob@offhour.test', 'Pay Bob');
    userACookie = userA.cookie;
    userAId = userA.userId;
    userBCookie = userB.cookie;

    const category = await prisma.category.create({
      data: { slug: 'pay-cat', name: 'Pay Cat' },
    });
    const product = await prisma.product.create({
      data: {
        slug: 'pay-shirt',
        name: 'Pay Shirt',
        price: 4500,
        currency: 'INR',
        categoryId: category.id,
        isActive: true,
      },
    });
    const variant = await prisma.productVariant.create({
      data: {
        sku: 'PAY-SH-M',
        size: 'M',
        color: 'Ivory',
        stock: 10,
        productId: product.id,
      },
    });
    variantId = variant.id;

    const addr = await prisma.address.create({
      data: {
        userId: userAId,
        recipientName: 'Pay Alice',
        phone: '+919876543210',
        line1: '12 MG Road',
        city: 'Bengaluru',
        state: 'Karnataka',
        postalCode: '560001',
        country: 'IN',
        isDefault: true,
      },
    });
    userAAddressId = addr.id;
  });

  beforeEach(() => {
    fakeRazorpay.reset();
  });

  afterAll(async () => {
    if (app) await app.close();
    await cleanupTestDb();
    await prisma.$disconnect();
  });

  it('requires authentication for payment creation and verification', async () => {
    const r1 = await app.inject({
      method: 'POST',
      url: '/api/v1/orders/00000000-0000-0000-0000-000000000000/payment',
    });
    expect(r1.statusCode).toBe(401);

    const r2 = await app.inject({
      method: 'POST',
      url: '/api/v1/payments/verify',
      headers: { 'content-type': 'application/json' },
      payload: {
        razorpayOrderId: 'order_x',
        razorpayPaymentId: 'pay_x',
        razorpaySignature: 'sig_x',
      },
    });
    expect(r2.statusCode).toBe(401);
  });

  it('enforces order ownership (cross-user returns 404)', async () => {
    const order = await createOrderWithReservation(userAId);
    const res = await app.inject({
      method: 'POST',
      url: `/api/v1/orders/${order.id}/payment`,
      headers: { cookie: userBCookie },
    });
    expect(res.statusCode).toBe(404);
    expect(fakeRazorpay.orders.size).toBe(0);
  });

  it('creates payment order idempotently using server-side order total', async () => {
    const order = await createOrderWithReservation(userAId, { totalAmount: 9000 });

    const r1 = await app.inject({
      method: 'POST',
      url: `/api/v1/orders/${order.id}/payment`,
      headers: { cookie: userACookie },
    });
    expect(r1.statusCode).toBe(200);
    const b1 = r1.json();
    expect(b1.payment.amount).toBe(9000);
    expect(b1.payment.status).toBe('PENDING');
    expect(b1.razorpayOrder.id).toBe('order_fake_000001');
    expect(b1.razorpayOrder.amount).toBe(9000);

    // Second call returns the exact same attempt & Razorpay Order ID without creating a second provider order
    const r2 = await app.inject({
      method: 'POST',
      url: `/api/v1/orders/${order.id}/payment`,
      headers: { cookie: userACookie },
    });
    expect(r2.statusCode).toBe(200);
    expect(r2.json().payment.id).toBe(b1.payment.id);
    expect(r2.json().razorpayOrder.id).toBe('order_fake_000001');
    expect(fakeRazorpay.orders.size).toBe(1);

    const refreshedOrder = await prisma.order.findUnique({ where: { id: order.id } });
    expect(refreshedOrder!.status).toBe('PAYMENT_PENDING');

    // Physical stock must remain untouched until verified capture
    const variant = await prisma.productVariant.findUnique({ where: { id: variantId } });
    expect(variant!.stock).toBe(10);
  });

  it('supports multiple payment attempts per order with distinct Razorpay Order IDs after failure', async () => {
    const order = await createOrderWithReservation(userAId);

    // First attempt fails at provider
    fakeRazorpay.nextOrderError = new RazorpayApiError('Provider unavailable', 502, false);
    const failRes = await app.inject({
      method: 'POST',
      url: `/api/v1/orders/${order.id}/payment`,
      headers: { cookie: userACookie },
    });
    expect(failRes.statusCode).toBe(502);

    const afterFail = await prisma.order.findUnique({ where: { id: order.id } });
    expect(afterFail!.status).toBe('RAZORPAY_FAILED');

    // Retry creates a brand new attempt with its own Razorpay Order ID
    const retryRes = await app.inject({
      method: 'POST',
      url: `/api/v1/orders/${order.id}/payment`,
      headers: { cookie: userACookie },
    });
    expect(retryRes.statusCode).toBe(200);
    expect(retryRes.json().isRetry).toBe(true);
    const firstRetryId = retryRes.json().razorpayOrder.id;

    // Simulate that attempt failing too, then retry again
    await prisma.payment.update({
      where: { id: retryRes.json().payment.id },
      data: { status: 'FAILED' },
    });

    const retryRes2 = await app.inject({
      method: 'POST',
      url: `/api/v1/orders/${order.id}/payment`,
      headers: { cookie: userACookie },
    });
    expect(retryRes2.statusCode).toBe(200);
    expect(retryRes2.json().isRetry).toBe(true);
    expect(retryRes2.json().razorpayOrder.id).not.toBe(firstRetryId);

    const attempts = await prisma.payment.findMany({ where: { orderId: order.id } });
    expect(attempts.length).toBe(3);
  });

  it('concurrent payment initialization yields exactly one active PENDING Razorpay order', async () => {
    const order = await createOrderWithReservation(userAId);

    const [r1, r2] = await Promise.all([
      app.inject({
        method: 'POST',
        url: `/api/v1/orders/${order.id}/payment`,
        headers: { cookie: userACookie },
      }),
      app.inject({
        method: 'POST',
        url: `/api/v1/orders/${order.id}/payment`,
        headers: { cookie: userACookie },
      }),
    ]);

    expect(r1.statusCode).toBe(200);
    expect(r2.statusCode).toBe(200);
    expect(r1.json().razorpayOrder.id).toBe(r2.json().razorpayOrder.id);

    const pendingCount = await prisma.payment.count({
      where: { orderId: order.id, status: 'PENDING', providerOrderId: { not: null } },
    });
    expect(pendingCount).toBe(1);
  });

  it('rejects payment initialization for expired reservations and CANCELLED/CONFIRMED orders', async () => {
    const expiredOrder = await createOrderWithReservation(userAId, { expiresOffsetMs: -60_000 });
    const rExpired = await app.inject({
      method: 'POST',
      url: `/api/v1/orders/${expiredOrder.id}/payment`,
      headers: { cookie: userACookie },
    });
    expect(rExpired.statusCode).toBe(409);

    const cancelledOrder = await createOrderWithReservation(userAId, { status: 'CANCELLED' });
    const rCancelled = await app.inject({
      method: 'POST',
      url: `/api/v1/orders/${cancelledOrder.id}/payment`,
      headers: { cookie: userACookie },
    });
    expect(rCancelled.statusCode).toBe(409);

    const confirmedOrder = await createOrderWithReservation(userAId, { status: 'PAYMENT_CONFIRMED' });
    const rConfirmed = await app.inject({
      method: 'POST',
      url: `/api/v1/orders/${confirmedOrder.id}/payment`,
      headers: { cookie: userACookie },
    });
    expect(rConfirmed.statusCode).toBe(409);
  });

  it('verifies checkout signature strictly with RAZORPAY_KEY_SECRET and keeps payment PENDING', async () => {
    const order = await createOrderWithReservation(userAId, { totalAmount: 4500 });
    const initRes = await app.inject({
      method: 'POST',
      url: `/api/v1/orders/${order.id}/payment`,
      headers: { cookie: userACookie },
    });
    const rzpOrderId = initRes.json().razorpayOrder.id as string;
    const rzpPaymentId = 'pay_fake_verify_001';

    // Invalid / webhook-secret-signed signature must be rejected (401)
    const badRes = await app.inject({
      method: 'POST',
      url: '/api/v1/payments/verify',
      headers: { cookie: userACookie, 'content-type': 'application/json' },
      payload: {
        razorpayOrderId: rzpOrderId,
        razorpayPaymentId: rzpPaymentId,
        razorpaySignature: fakeRazorpay.signWebhookPayload(`${rzpOrderId}|${rzpPaymentId}`),
      },
    });
    expect(badRes.statusCode).toBe(401);

    // Valid checkout signature signed with keySecret
    const validSig = fakeRazorpay.signCheckoutPayload(rzpOrderId, rzpPaymentId);

    // Cross-user verification rejected (404)
    const crossUserRes = await app.inject({
      method: 'POST',
      url: '/api/v1/payments/verify',
      headers: { cookie: userBCookie, 'content-type': 'application/json' },
      payload: {
        razorpayOrderId: rzpOrderId,
        razorpayPaymentId: rzpPaymentId,
        razorpaySignature: validSig,
      },
    });
    expect(crossUserRes.statusCode).toBe(404);

    // Owner verification succeeds idempotently
    const okRes = await app.inject({
      method: 'POST',
      url: '/api/v1/payments/verify',
      headers: { cookie: userACookie, 'content-type': 'application/json' },
      payload: {
        razorpayOrderId: rzpOrderId,
        razorpayPaymentId: rzpPaymentId,
        razorpaySignature: validSig,
      },
    });
    expect(okRes.statusCode).toBe(200);
    expect(okRes.json().verified).toBe(true);
    expect(okRes.json().payment.status).toBe('PENDING');
    expect(okRes.json().payment.providerPaymentId).toBe(rzpPaymentId);

    // Different payment ID on same Razorpay order returns 409
    const otherPayId = 'pay_fake_verify_002';
    const conflictRes = await app.inject({
      method: 'POST',
      url: '/api/v1/payments/verify',
      headers: { cookie: userACookie, 'content-type': 'application/json' },
      payload: {
        razorpayOrderId: rzpOrderId,
        razorpayPaymentId: otherPayId,
        razorpaySignature: fakeRazorpay.signCheckoutPayload(rzpOrderId, otherPayId),
      },
    });
    expect(conflictRes.statusCode).toBe(409);

    // Physical stock must STILL remain untouched until verified capture in Stage 3A.4.3
    const variant = await prisma.productVariant.findUnique({ where: { id: variantId } });
    expect(variant!.stock).toBe(10);
  });

  it('rejects verify when persisted payment amount does not match order total', async () => {
    const order = await createOrderWithReservation(userAId, { totalAmount: 4500 });
    const payment = await prisma.payment.create({
      data: {
        orderId: order.id,
        providerOrderId: 'order_mismatch_001',
        amount: 4000, // tampered/mismatched amount
        currency: 'INR',
        status: 'PENDING',
      },
    });
    expect(payment.id).toBeTruthy();

    const sig = fakeRazorpay.signCheckoutPayload('order_mismatch_001', 'pay_mismatch_001');
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/payments/verify',
      headers: { cookie: userACookie, 'content-type': 'application/json' },
      payload: {
        razorpayOrderId: 'order_mismatch_001',
        razorpayPaymentId: 'pay_mismatch_001',
        razorpaySignature: sig,
      },
    });
    expect(res.statusCode).toBe(409);
  });
});
