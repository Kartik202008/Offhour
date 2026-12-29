import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { buildApp } from '../src/index.js';
import { resetEnvCache } from '../src/lib/env.js';
import { expireReservations } from '../src/routes/orders.js';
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

describe('Backend Milestone 3B.2 — Refund Webhook Audit Parity & Lifecycle Hardening', () => {
  let app!: Awaited<ReturnType<typeof buildApp>>;
  let fakeRazorpay!: FakeRazorpayClient;

  let adminCookie = '';
  let custACookie = '';
  let custAAddressId = '';
  let categoryId = '';

  async function seedVariant(sku: string, price: number, stock: number) {
    const product = await prisma.product.create({
      data: {
        slug: `m3b2-${sku.toLowerCase()}-${Math.floor(Math.random() * 100000)}`,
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
        priceAdj: 0,
        stock,
        productId: product.id,
      },
    });
    return { product, variant };
  }

  async function checkoutOrder(variantId: string, quantity: number, key: string) {
    const addRes = await app.inject({
      method: 'POST',
      url: '/api/v1/cart/items',
      headers: { cookie: custACookie, 'content-type': 'application/json' },
      payload: { variantId, quantity },
    });
    expect(addRes.statusCode).toBe(200);

    const checkoutRes = await app.inject({
      method: 'POST',
      url: '/api/v1/orders',
      headers: { cookie: custACookie, 'content-type': 'application/json' },
      payload: { addressId: custAAddressId, idempotencyKey: key },
    });
    expect(checkoutRes.statusCode).toBe(200);
    return checkoutRes.json().order as { id: string; totalAmount: number; status: string };
  }

  async function initPayment(orderId: string) {
    const res = await app.inject({
      method: 'POST',
      url: `/api/v1/orders/${orderId}/payment`,
      headers: { cookie: custACookie },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    return {
      id: body.payment.id as string,
      providerOrderId: body.razorpayOrder.id as string,
      amount: body.payment.amount as number,
    };
  }

  async function sendWebhook(eventId: string, payloadObj: unknown) {
    const rawBody = JSON.stringify(payloadObj);
    return app.inject({
      method: 'POST',
      url: '/api/v1/webhooks/razorpay',
      headers: {
        'content-type': 'application/json',
        'x-razorpay-signature': fakeRazorpay.signWebhookPayload(rawBody),
        'x-razorpay-event-id': eventId,
      },
      payload: rawBody,
    });
  }

  async function sendCaptureWebhook(eventId: string, paymentId: string, orderId: string, amount: number) {
    return sendWebhook(eventId, {
      event: 'payment.captured',
      created_at: Math.floor(Date.now() / 1000),
      payload: {
        payment: {
          entity: {
            id: paymentId,
            order_id: orderId,
            amount,
            currency: 'INR',
            status: 'captured',
          },
        },
      },
    });
  }

  async function sendRefundProcessedWebhook(params: {
    eventId: string;
    refundId: string;
    paymentId: string;
    amount: number;
    offhourRefundId?: string;
  }) {
    return sendWebhook(params.eventId, {
      event: 'refund.processed',
      created_at: Math.floor(Date.now() / 1000),
      payload: {
        refund: {
          entity: {
            id: params.refundId,
            payment_id: params.paymentId,
            amount: params.amount,
            currency: 'INR',
            status: 'processed',
            ...(params.offhourRefundId ? { notes: { offhour_refund_id: params.offhourRefundId } } : {}),
          },
        },
      },
    });
  }

  beforeAll(async () => {
    await cleanupTestDb();
    fakeRazorpay = new FakeRazorpayClient();
    app = buildApp({ razorpayClient: fakeRazorpay });
    await app.ready();

    const admin = await signUp(app, 'm3b2-admin@offhour.test', 'Admin 3B2', true);
    const custA = await signUp(app, 'm3b2-alice@offhour.test', 'Alice 3B2', false);
    adminCookie = admin.cookie;
    custACookie = custA.cookie;

    const category = await prisma.category.create({
      data: { name: 'Outerwear 3B2', slug: 'outerwear-3b2' },
    });
    categoryId = category.id;

    const addr = await prisma.address.create({
      data: {
        userId: custA.userId,
        recipientName: 'Alice 3B2',
        phone: '+919876543210',
        line1: '12 Atelier Lane',
        city: 'Mumbai',
        state: 'Maharashtra',
        postalCode: '400001',
        country: 'IN',
        isDefault: true,
      },
    });
    custAAddressId = addr.id;
  });

  beforeEach(() => {
    fakeRazorpay.reset();
  });

  afterAll(async () => {
    await app.close();
    await cleanupTestDb();
  });

  it('emits REFUND_CONFIRMED and RECONCILIATION_RESOLVED on refund.processed webhook with idempotency under duplicates', async () => {
    const { variant } = await seedVariant('3B2-REF-PARITY', 250000, 3);
    const order = await checkoutOrder(variant.id, 1, '3b2-ref-parity-chk');
    const payment = await initPayment(order.id);

    const capRes = await sendCaptureWebhook('evt_3b2_cap_1', 'pay_3b2_1', payment.providerOrderId, order.totalAmount);
    expect(capRes.statusCode).toBe(200);
    expect(capRes.json().status).toBe('captured');

    // Create a PENDING refund + OPEN REFUND_TIMEOUT_RECONCILE reconciliation (simulates provider timeout)
    const pendingRefund = await prisma.refund.create({
      data: {
        paymentId: payment.id,
        idempotencyKey: '3b2-timeout-ref',
        requestFingerprint: 'fp-3b2-timeout',
        amount: order.totalAmount,
        reason: 'Customer requested refund',
        status: 'PENDING',
      },
    });
    await prisma.paymentReconciliation.create({
      data: {
        orderId: order.id,
        paymentId: payment.id,
        providerOrderId: payment.providerOrderId,
        providerPaymentId: 'pay_3b2_1',
        amount: order.totalAmount,
        reason: 'REFUND_TIMEOUT_RECONCILE',
        status: 'OPEN',
      },
    });

    // Fire two concurrent refund.processed webhooks with DISTINCT event IDs for the same refund
    const [r1, r2] = await Promise.all([
      sendRefundProcessedWebhook({
        eventId: 'evt_3b2_ref_a',
        refundId: 'rfnd_3b2_1',
        paymentId: 'pay_3b2_1',
        amount: order.totalAmount,
        offhourRefundId: pendingRefund.id,
      }),
      sendRefundProcessedWebhook({
        eventId: 'evt_3b2_ref_b',
        refundId: 'rfnd_3b2_1',
        paymentId: 'pay_3b2_1',
        amount: order.totalAmount,
        offhourRefundId: pendingRefund.id,
      }),
    ]);

    expect(r1.statusCode).toBe(200);
    expect(r2.statusCode).toBe(200);
    expect([r1.json().status, r2.json().status].sort()).toEqual(['duplicate', 'refund_processed']);

    // Replay the exact same eventId again
    const r3 = await sendRefundProcessedWebhook({
      eventId: 'evt_3b2_ref_a',
      refundId: 'rfnd_3b2_1',
      paymentId: 'pay_3b2_1',
      amount: order.totalAmount,
      offhourRefundId: pendingRefund.id,
    });
    expect(r3.statusCode).toBe(200);
    expect(r3.json().status).toBe('duplicate');

    // Verify DB state & exactly ONE REFUND_CONFIRMED + ONE RECONCILIATION_RESOLVED OrderEvent
    const dbOrder = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(dbOrder.status).toBe('REFUNDED');
    expect(dbOrder.paymentStatus).toBe('REFUNDED');

    const dbPayment = await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } });
    expect(dbPayment.status).toBe('REFUNDED');

    const dbRecon = await prisma.paymentReconciliation.findFirstOrThrow({
      where: { orderId: order.id, reason: 'REFUND_TIMEOUT_RECONCILE' },
    });
    expect(dbRecon.status).toBe('RESOLVED');

    const events = await prisma.orderEvent.findMany({
      where: { orderId: order.id },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    const refundConfirmedEvents = events.filter((e) => e.eventType === 'REFUND_CONFIRMED');
    const reconResolvedEvents = events.filter((e) => e.eventType === 'RECONCILIATION_RESOLVED');
    expect(refundConfirmedEvents).toHaveLength(1);
    expect(refundConfirmedEvents[0].actorType).toBe('WEBHOOK');
    expect(refundConfirmedEvents[0].fromStatus).toBe('PAYMENT_CONFIRMED');
    expect(refundConfirmedEvents[0].toStatus).toBe('REFUNDED');
    expect(reconResolvedEvents).toHaveLength(1);
    expect(reconResolvedEvents[0].actorType).toBe('WEBHOOK');
  });

  it('preserves CANCELLED order status on refund.processed after late capture and records REFUND_CONFIRMED', async () => {
    const { variant } = await seedVariant('3B2-LATE-REF', 180000, 2);
    const order = await checkoutOrder(variant.id, 1, '3b2-late-chk');
    const payment = await initPayment(order.id);

    // Customer cancels order before capture
    const cancelRes = await app.inject({
      method: 'POST',
      url: `/api/v1/orders/${order.id}/cancel`,
      headers: { cookie: custACookie, 'content-type': 'application/json' },
      payload: { reason: 'Changed mind' },
    });
    expect(cancelRes.statusCode).toBe(200);

    // Late capture arrives -> order stays CANCELLED, stock untouched, pending refund created
    const capRes = await sendCaptureWebhook('evt_3b2_late_cap', 'pay_3b2_late', payment.providerOrderId, order.totalAmount);
    expect(capRes.statusCode).toBe(200);
    expect(capRes.json().status).toBe('late_capture_reconciled');

    const vAfterCap = await prisma.productVariant.findUniqueOrThrow({ where: { id: variant.id } });
    expect(vAfterCap.stock).toBe(2);

    const lateRefund = await prisma.refund.findFirstOrThrow({ where: { paymentId: payment.id } });

    const refRes = await sendRefundProcessedWebhook({
      eventId: 'evt_3b2_late_ref_proc',
      refundId: 'rfnd_3b2_late',
      paymentId: 'pay_3b2_late',
      amount: order.totalAmount,
      offhourRefundId: lateRefund.id,
    });
    expect(refRes.statusCode).toBe(200);
    expect(refRes.json().status).toBe('refund_processed');

    const dbOrder = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(dbOrder.status).toBe('CANCELLED');
    expect(dbOrder.paymentStatus).toBe('REFUNDED');

    const ev = await prisma.orderEvent.findFirstOrThrow({
      where: { orderId: order.id, eventType: 'REFUND_CONFIRMED' },
    });
    expect(ev.actorType).toBe('WEBHOOK');
    expect(ev.fromStatus).toBe('CANCELLED');
    expect(ev.toStatus).toBe('CANCELLED');
  });

  it('returns 503 for early refund.processed webhook and succeeds on retry after refund row exists', async () => {
    const { variant } = await seedVariant('3B2-EARLY-REF', 150000, 4);
    const order = await checkoutOrder(variant.id, 1, '3b2-early-chk');
    const payment = await initPayment(order.id);
    await sendCaptureWebhook('evt_3b2_early_cap', 'pay_3b2_early', payment.providerOrderId, order.totalAmount);

    // Webhook arrives BEFORE local Refund row has providerRefundId persisted
    const earlyRes = await sendRefundProcessedWebhook({
      eventId: 'evt_3b2_early_ref',
      refundId: 'rfnd_3b2_early_999',
      paymentId: 'pay_3b2_early',
      amount: order.totalAmount,
    });
    expect(earlyRes.statusCode).toBe(503);

    const inboxAfterEarly = await prisma.webhookEvent.findUniqueOrThrow({
      where: { eventId: 'evt_3b2_early_ref' },
    });
    expect(inboxAfterEarly.status).toBe('PENDING');
    expect(inboxAfterEarly.retryCount).toBe(1);

    // Refund row now gets created with providerRefundId
    await prisma.refund.create({
      data: {
        paymentId: payment.id,
        providerRefundId: 'rfnd_3b2_early_999',
        idempotencyKey: '3b2-early-key',
        requestFingerprint: 'fp-early-3b2',
        amount: order.totalAmount,
        status: 'PENDING',
      },
    });

    // Retry same eventId -> succeeds!
    const retryRes = await sendRefundProcessedWebhook({
      eventId: 'evt_3b2_early_ref',
      refundId: 'rfnd_3b2_early_999',
      paymentId: 'pay_3b2_early',
      amount: order.totalAmount,
    });
    expect(retryRes.statusCode).toBe(200);
    expect(retryRes.json().status).toBe('refund_processed');

    const dbOrder = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(dbOrder.status).toBe('REFUNDED');
    expect(dbOrder.paymentStatus).toBe('REFUNDED');
  });

  it('keeps inventory strictly consistent when payment.captured races with expireReservations', async () => {
    const initialStock = 2;
    const { variant } = await seedVariant('3B2-RACE-EXP', 200000, initialStock);
    const order = await checkoutOrder(variant.id, 2, '3b2-race-exp-chk');
    const payment = await initPayment(order.id);

    // Backdate reservation expiry to right now so expiry worker considers it eligible
    await prisma.inventoryReservation.updateMany({
      where: { orderId: order.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });

    const [capRes, expRes] = await Promise.all([
      sendCaptureWebhook('evt_3b2_race_cap', 'pay_3b2_race', payment.providerOrderId, order.totalAmount),
      expireReservations(),
    ]);

    expect(capRes.statusCode).toBe(200);
    expect(expRes.expiredCount).toBeGreaterThanOrEqual(0);

    const dbOrder = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    const dbVariant = await prisma.productVariant.findUniqueOrThrow({ where: { id: variant.id } });
    const reservations = await prisma.inventoryReservation.findMany({ where: { orderId: order.id } });
    const consumedQty = reservations
      .filter((r) => r.status === 'CONSUMED')
      .reduce((sum, r) => sum + r.quantity, 0);

    // Core inventory invariant: physical stock + consumed === initialStock, never negative
    expect(dbVariant.stock).toBeGreaterThanOrEqual(0);
    expect(dbVariant.stock + consumedQty).toBe(initialStock);

    if (dbOrder.status === 'PAYMENT_CONFIRMED') {
      expect(dbVariant.stock).toBe(0);
      expect(consumedQty).toBe(2);
    } else {
      // Expiry won: order cancelled, stock untouched, reconciliation + pending refund created
      expect(dbOrder.status).toBe('CANCELLED');
      expect(dbVariant.stock).toBe(initialStock);
      const recon = await prisma.paymentReconciliation.findFirst({
        where: { orderId: order.id, reason: 'LATE_CAPTURE_ON_CANCELLED_ORDER', status: 'OPEN' },
      });
      expect(recon).not.toBeNull();
    }
  });

  it('handles concurrent admin fulfill vs refund.processed without deadlocks or invalid state', async () => {
    const { variant } = await seedVariant('3B2-FULF-REF', 300000, 3);
    const order = await checkoutOrder(variant.id, 1, '3b2-fulf-ref-chk');
    const payment = await initPayment(order.id);
    await sendCaptureWebhook('evt_3b2_fr_cap', 'pay_3b2_fr', payment.providerOrderId, order.totalAmount);

    const pendingRefund = await prisma.refund.create({
      data: {
        paymentId: payment.id,
        idempotencyKey: '3b2-fr-ref-key',
        requestFingerprint: 'fp-fr-3b2',
        amount: order.totalAmount,
        status: 'PENDING',
      },
    });

    const [fulfillRes, refundRes] = await Promise.all([
      app.inject({
        method: 'PATCH',
        url: `/api/v1/admin/orders/${order.id}/fulfill`,
        headers: { cookie: adminCookie, 'content-type': 'application/json' },
        payload: { carrier: 'BlueDart', trackingNumber: 'BD3B2999' },
      }),
      sendRefundProcessedWebhook({
        eventId: 'evt_3b2_fr_ref_proc',
        refundId: 'rfnd_3b2_fr',
        paymentId: 'pay_3b2_fr',
        amount: order.totalAmount,
        offhourRefundId: pendingRefund.id,
      }),
    ]);

    expect([200, 409]).toContain(fulfillRes.statusCode);
    expect(refundRes.statusCode).toBe(200);
    expect(refundRes.json().status).toBe('refund_processed');

    const dbOrder = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(dbOrder.paymentStatus).toBe('REFUNDED');
    expect(dbOrder.status).toBe('REFUNDED');

    const events = await prisma.orderEvent.findMany({ where: { orderId: order.id } });
    expect(events.filter((e) => e.eventType === 'REFUND_CONFIRMED')).toHaveLength(1);
  });
});
