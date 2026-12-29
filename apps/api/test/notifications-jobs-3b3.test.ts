import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { buildApp } from '../src/index.js';
import { resetEnvCache } from '../src/lib/env.js';
import {
  JobRunner,
  dispatchNotifications,
  processPendingWebhooks,
  reconcileTimeoutRefunds,
  runReservationExpiryJob,
} from '../src/lib/jobs.js';
import { FakeNotificationProvider } from '../src/lib/notifications.js';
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

describe('Backend Phase 3B.3 — Transactional Notifications & Background Jobs', () => {
  let app!: Awaited<ReturnType<typeof buildApp>>;
  let fakeRazorpay!: FakeRazorpayClient;
  let fakeNotifier!: FakeNotificationProvider;

  let adminCookie = '';
  let custCookie = '';
  const custEmail = 'm3b3-alice@offhour.test';
  let custAddressId = '';
  let categoryId = '';

  async function seedVariant(sku: string, price: number, stock: number) {
    const product = await prisma.product.create({
      data: {
        slug: `m3b3-${sku.toLowerCase()}-${Math.floor(Math.random() * 100000)}`,
        name: `Product ${sku}`,
        price,
        currency: 'INR',
        categoryId,
        isActive: true,
      },
    });
    const variant = await prisma.productVariant.create({
      data: { sku, size: 'M', color: 'Obsidian', priceAdj: 0, stock, productId: product.id },
    });
    return { product, variant };
  }

  async function checkoutOrder(variantId: string, quantity: number, key: string) {
    await app.inject({ method: 'DELETE', url: '/api/v1/cart', headers: { cookie: custCookie } });
    const addRes = await app.inject({
      method: 'POST',
      url: '/api/v1/cart/items',
      headers: { cookie: custCookie, 'content-type': 'application/json' },
      payload: { variantId, quantity },
    });
    expect(addRes.statusCode).toBe(200);
    const orderRes = await app.inject({
      method: 'POST',
      url: '/api/v1/orders',
      headers: { cookie: custCookie, 'content-type': 'application/json' },
      payload: { addressId: custAddressId, idempotencyKey: key },
    });
    expect(orderRes.statusCode).toBe(200);
    return orderRes.json().order as { id: string; orderNumber: string; totalAmount: number };
  }

  async function captureOrder(orderId: string, totalAmount: number, eventId: string, payId: string) {
    const init = await app.inject({
      method: 'POST',
      url: `/api/v1/orders/${orderId}/payment`,
      headers: { cookie: custCookie },
    });
    expect(init.statusCode).toBe(200);
    const rzpOrderId = init.json().razorpayOrder.id as string;
    const paymentId = init.json().payment.id as string;

    const rawBody = JSON.stringify({
      event: 'payment.captured',
      created_at: Math.floor(Date.now() / 1000),
      payload: {
        payment: {
          entity: {
            id: payId,
            order_id: rzpOrderId,
            amount: totalAmount,
            currency: 'INR',
            status: 'captured',
          },
        },
      },
    });
    const capRes = await app.inject({
      method: 'POST',
      url: '/api/v1/webhooks/razorpay',
      headers: {
        'content-type': 'application/json',
        'x-razorpay-signature': fakeRazorpay.signWebhookPayload(rawBody),
        'x-razorpay-event-id': eventId,
      },
      payload: rawBody,
    });
    expect(capRes.statusCode).toBe(200);
    return { paymentId, rzpOrderId };
  }

  beforeAll(async () => {
    await cleanupTestDb();
    fakeRazorpay = new FakeRazorpayClient();
    fakeNotifier = new FakeNotificationProvider();
    app = buildApp({ razorpayClient: fakeRazorpay });
    await app.ready();

    const admin = await signUp(app, 'm3b3-admin@offhour.test', 'Admin 3B3', true);
    const cust = await signUp(app, custEmail, 'Alice 3B3', false);
    adminCookie = admin.cookie;
    custCookie = cust.cookie;

    const cat = await prisma.category.create({ data: { slug: 'm3b3-cat', name: 'M3B3 Cat' } });
    categoryId = cat.id;

    const addr = await prisma.address.create({
      data: {
        userId: cust.userId,
        recipientName: 'Alice 3B3',
        phone: '+919876543210',
        line1: '10 Atelier Way',
        city: 'Mumbai',
        state: 'Maharashtra',
        postalCode: '400001',
        country: 'IN',
        isDefault: true,
      },
    });
    custAddressId = addr.id;
  });

  beforeEach(async () => {
    fakeRazorpay.reset();
    fakeNotifier.reset();
    await prisma.notificationOutbox.deleteMany();
  });

  afterAll(async () => {
    await app.close();
    await cleanupTestDb();
  });

  it('persists transactional outbox notifications across lifecycle events and enforces dedupeKey uniqueness', async () => {
    const { variant } = await seedVariant('3B3-TX-OUTBOX', 250000, 5);
    const order = await checkoutOrder(variant.id, 1, 'm3b3-tx-1');
    await captureOrder(order.id, order.totalAmount, 'evt_3b3_cap_1', 'pay_3b3_1');

    const fulfillRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/admin/orders/${order.id}/fulfill`,
      headers: { cookie: adminCookie, 'content-type': 'application/json' },
      payload: { carrier: 'BlueDart', trackingNumber: 'BD3B3001' },
    });
    expect(fulfillRes.statusCode).toBe(200);

    const rows = await prisma.notificationOutbox.findMany({
      where: { orderId: order.id },
      orderBy: [{ createdAt: 'asc' }],
    });
    expect(rows.map((r) => r.type)).toEqual([
      'ORDER_CREATED',
      'PAYMENT_CONFIRMED',
      'ORDER_FULFILLED',
    ]);
    expect(rows.every((r) => r.recipient === custEmail && r.status === 'PENDING')).toBe(true);

    // Unique dedupeKey enforced by DB
    await expect(
      prisma.notificationOutbox.create({
        data: {
          dedupeKey: `order_created:${order.id}`,
          type: 'ORDER_CREATED',
          recipient: custEmail,
          payload: {},
        },
      })
    ).rejects.toThrow();

    // Even when notifier fails completely, the order remains PAYMENT_CONFIRMED/FULFILLED
    fakeNotifier.failAllError = new Error('SMTP down');
    const failRun = await dispatchNotifications({ provider: fakeNotifier, backoffBaseMs: 10 });
    expect(failRun.claimed).toBe(3);
    expect(failRun.sent).toBe(0);
    expect(failRun.retried).toBe(3);

    const dbOrder = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(dbOrder.status).toBe('FULFILLED');
    expect(dbOrder.paymentStatus).toBe('SUCCESS');
  });

  it('retries with exponential backoff, marks FAILED at maxRetries, and sends zero duplicates across concurrent workers', async () => {
    const n1 = await prisma.notificationOutbox.create({
      data: {
        dedupeKey: 'm3b3-retry-fail',
        type: 'ORDER_CREATED',
        recipient: custEmail,
        payload: { orderNumber: 'OH-FAIL' },
        maxRetries: 2,
      },
    });

    // Attempt 1 fails -> PENDING with future nextAttemptAt
    fakeNotifier.nextError = new Error('Temp 503');
    const r1 = await dispatchNotifications({ provider: fakeNotifier, backoffBaseMs: 5000 });
    expect(r1).toEqual({ claimed: 1, sent: 0, retried: 1, failed: 0 });
    const after1 = await prisma.notificationOutbox.findUniqueOrThrow({ where: { id: n1.id } });
    expect(after1.status).toBe('PENDING');
    expect(after1.retryCount).toBe(1);
    expect(after1.nextAttemptAt.getTime()).toBeGreaterThan(Date.now());

    // Simulate backoff elapsed -> Attempt 2 fails -> terminal FAILED
    await prisma.notificationOutbox.update({
      where: { id: n1.id },
      data: { nextAttemptAt: new Date(Date.now() - 1000) },
    });
    fakeNotifier.nextError = new Error('Permanent 500');
    const r2 = await dispatchNotifications({ provider: fakeNotifier, backoffBaseMs: 5000 });
    expect(r2).toEqual({ claimed: 1, sent: 0, retried: 0, failed: 1 });
    const after2 = await prisma.notificationOutbox.findUniqueOrThrow({ where: { id: n1.id } });
    expect(after2.status).toBe('FAILED');
    expect(after2.retryCount).toBe(2);

    // Create 4 due notifications and run 2 concurrent workers with SKIP LOCKED
    for (let i = 0; i < 4; i++) {
      await prisma.notificationOutbox.create({
        data: {
          dedupeKey: `m3b3-conc-${i}`,
          type: 'ORDER_CREATED',
          recipient: custEmail,
          payload: { idx: i },
        },
      });
    }

    const [w1, w2] = await Promise.all([
      dispatchNotifications({ provider: fakeNotifier, workerId: 'worker-A', batchSize: 10 }),
      dispatchNotifications({ provider: fakeNotifier, workerId: 'worker-B', batchSize: 10 }),
    ]);
    expect(w1.sent + w2.sent).toBe(4);
    expect(fakeNotifier.sent).toHaveLength(4);
    expect(new Set(fakeNotifier.sent.map((m) => m.dedupeKey)).size).toBe(4);
  });

  it('recovers stale locked notifications after a simulated worker crash/restart', async () => {
    const staleRow = await prisma.notificationOutbox.create({
      data: {
        dedupeKey: 'm3b3-stale-crash',
        type: 'PAYMENT_CONFIRMED',
        recipient: custEmail,
        payload: { orderNumber: 'OH-STALE' },
        lockedAt: new Date(Date.now() - 300_000),
        lockedBy: 'crashed-worker-99',
      },
    });

    const res = await dispatchNotifications({
      provider: fakeNotifier,
      workerId: 'recovered-worker-1',
      staleLockMs: 60_000,
    });
    expect(res.sent).toBe(1);

    const updated = await prisma.notificationOutbox.findUniqueOrThrow({ where: { id: staleRow.id } });
    expect(updated.status).toBe('SENT');
    expect(updated.lockedAt).toBeNull();
    expect(updated.lockedBy).toBeNull();
  });

  it('runs reservation expiry job with advisory lock and enqueues ORDER_EXPIRED notification', async () => {
    const { variant } = await seedVariant('3B3-EXP-JOB', 120000, 2);
    const order = await checkoutOrder(variant.id, 1, 'm3b3-exp-1');

    await prisma.inventoryReservation.updateMany({
      where: { orderId: order.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });

    const res = await runReservationExpiryJob();
    expect(res.acquired).toBe(true);
    expect(res.expiredCount).toBeGreaterThanOrEqual(1);
    expect(res.cancelledOrderCount).toBeGreaterThanOrEqual(1);

    const dbOrder = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(dbOrder.status).toBe('CANCELLED');

    const expNotif = await prisma.notificationOutbox.findUnique({
      where: { dedupeKey: `order_expired:${order.id}` },
    });
    expect(expNotif).not.toBeNull();
    expect(expNotif!.type).toBe('ORDER_EXPIRED');
  });

  it('never poisons PENDING webhooks during background polling, preserves redelivery after linking, and handles duplicates and terminal errors', async () => {
    const { variant } = await seedVariant('3B3-WH-REDELIV', 180000, 3);
    const order = await checkoutOrder(variant.id, 1, 'm3b3-wh-redeliv-1');
    const eventId = 'evt_3b3_early_then_redeliv';

    // Pre-create a payment placeholder WITHOUT providerOrderId yet so we can simulate
    // an early webhook arriving before providerOrderId is attached
    const payment = await prisma.payment.create({
      data: {
        orderId: order.id,
        provider: 'razorpay',
        amount: order.totalAmount,
        currency: 'INR',
        status: 'PENDING',
      },
    });
    const rzpOrderId = 'order_3b3_late_attach';
    const rawBody = JSON.stringify({
      event: 'payment.captured',
      created_at: Math.floor(Date.now() / 1000),
      payload: {
        payment: {
          entity: {
            id: 'pay_3b3_late_attach',
            order_id: rzpOrderId,
            amount: order.totalAmount,
            currency: 'INR',
            status: 'captured',
          },
        },
      },
    });
    const send = () =>
      app.inject({
        method: 'POST',
        url: '/api/v1/webhooks/razorpay',
        headers: {
          'content-type': 'application/json',
          'x-razorpay-signature': fakeRazorpay.signWebhookPayload(rawBody),
          'x-razorpay-event-id': eventId,
        },
        payload: rawBody,
      });

    // 1. Early webhook arrives before payment.providerOrderId exists -> 503, PENDING
    const early = await send();
    expect(early.statusCode).toBe(503);

    // 2. Background worker polls repeatedly (more than maxRetries=3) -> MUST remain PENDING, retryCount unchanged
    for (let i = 0; i < 5; i++) {
      await processPendingWebhooks({ batchSize: 10 });
    }
    const afterPolls = await prisma.webhookEvent.findUniqueOrThrow({ where: { eventId } });
    expect(afterPolls.status).toBe('PENDING');
    expect(afterPolls.retryCount).toBe(1);

    // 3. Payment row now receives providerOrderId -> worker links it, STILL keeps PENDING (never FAILED)
    await prisma.payment.update({
      where: { id: payment.id },
      data: { providerOrderId: rzpOrderId },
    });
    const linkRun = await processPendingWebhooks({ batchSize: 10 });
    expect(linkRun.linked).toBe(1);
    await processPendingWebhooks({ batchSize: 10 });
    await processPendingWebhooks({ batchSize: 10 });

    const afterLink = await prisma.webhookEvent.findUniqueOrThrow({ where: { eventId } });
    expect(afterLink.status).toBe('PENDING');
    expect(afterLink.linkedOrderId).toBe(order.id);
    expect(afterLink.retryCount).toBe(1);

    // 4. Legitimate Razorpay redelivery after polling & linking succeeds completely!
    const redeliv = await send();
    expect(redeliv.statusCode).toBe(200);
    expect(redeliv.json().status).toBe('captured');

    expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe(
      'PAYMENT_CONFIRMED'
    );
    expect((await prisma.productVariant.findUniqueOrThrow({ where: { id: variant.id } })).stock).toBe(2);

    // 5. Duplicate redelivery returns duplicate with zero duplicate stock/event/notification side effects
    const dup = await send();
    expect(dup.statusCode).toBe(200);
    expect(dup.json().status).toBe('duplicate');
    expect((await prisma.productVariant.findUniqueOrThrow({ where: { id: variant.id } })).stock).toBe(2);
    expect(
      await prisma.orderEvent.count({ where: { orderId: order.id, eventType: 'PAYMENT_CAPTURED' } })
    ).toBe(1);
    expect(
      await prisma.notificationOutbox.count({ where: { dedupeKey: `payment_confirmed:${order.id}` } })
    ).toBe(1);

    // 6. Truly terminal malformed webhook (missing order_id) is marked FAILED and returns failed_terminal
    const badBody = JSON.stringify({
      event: 'payment.captured',
      created_at: Math.floor(Date.now() / 1000),
      payload: { payment: { entity: { id: 'pay_no_order' } } },
    });
    const badSend = () =>
      app.inject({
        method: 'POST',
        url: '/api/v1/webhooks/razorpay',
        headers: {
          'content-type': 'application/json',
          'x-razorpay-signature': fakeRazorpay.signWebhookPayload(badBody),
          'x-razorpay-event-id': 'evt_3b3_malformed_terminal',
        },
        payload: badBody,
      });
    expect((await badSend()).json().status).toBe('failed');
    expect((await badSend()).json().status).toBe('failed_terminal');
  });

  it('reconciles ambiguous REFUND_TIMEOUT_RECONCILE safely and requires exact amount match', async () => {
    const { variant } = await seedVariant('3B3-RECON-JOB', 400000, 3);
    const order = await checkoutOrder(variant.id, 1, 'm3b3-recon-1');
    const { paymentId, rzpOrderId } = await captureOrder(
      order.id,
      order.totalAmount,
      'evt_3b3_recon_cap',
      'pay_3b3_recon'
    );

    const pendingRefund = await prisma.refund.create({
      data: {
        paymentId,
        idempotencyKey: 'm3b3-timeout-key',
        requestFingerprint: 'fp-m3b3-timeout',
        amount: order.totalAmount,
        status: 'PENDING',
      },
    });
    const recon = await prisma.paymentReconciliation.create({
      data: {
        orderId: order.id,
        paymentId,
        providerOrderId: rzpOrderId,
        providerPaymentId: 'pay_3b3_recon',
        amount: order.totalAmount,
        reason: 'REFUND_TIMEOUT_RECONCILE',
        status: 'OPEN',
      },
    });

    // Provider returns wrong amount -> MUST stay OPEN
    fakeRazorpay.refunds.set('rfnd_wrong_amt', {
      id: 'rfnd_wrong_amt',
      paymentId: 'pay_3b3_recon',
      amount: order.totalAmount - 100,
      currency: 'INR',
      status: 'processed',
      notes: { offhour_refund_id: pendingRefund.id },
    });
    const missRun = await reconcileTimeoutRefunds({ razorpayClient: fakeRazorpay });
    expect(missRun.resolvedProcessed).toBe(0);
    expect(
      (await prisma.paymentReconciliation.findUniqueOrThrow({ where: { id: recon.id } })).status
    ).toBe('OPEN');

    // Provider returns exact matching processed refund -> resolves safely & enqueues notification
    fakeRazorpay.refunds.set('rfnd_exact_3b3', {
      id: 'rfnd_exact_3b3',
      paymentId: 'pay_3b3_recon',
      amount: order.totalAmount,
      currency: 'INR',
      status: 'processed',
      notes: { offhour_refund_id: pendingRefund.id },
    });
    const okRun = await reconcileTimeoutRefunds({ razorpayClient: fakeRazorpay });
    expect(okRun.resolvedProcessed).toBe(1);

    const dbOrder = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(dbOrder.status).toBe('REFUNDED');
    expect(dbOrder.paymentStatus).toBe('REFUNDED');

    const dbRecon = await prisma.paymentReconciliation.findUniqueOrThrow({ where: { id: recon.id } });
    expect(dbRecon.status).toBe('RESOLVED');

    const refNotif = await prisma.notificationOutbox.findUnique({
      where: { dedupeKey: `refund_confirmed:${pendingRefund.id}` },
    });
    expect(refNotif).not.toBeNull();
    expect(refNotif!.type).toBe('REFUND_CONFIRMED');
  });

  it('prevents double-start and stops JobRunner gracefully', async () => {
    const runner = new JobRunner({
      notificationProvider: fakeNotifier,
      razorpayClient: fakeRazorpay,
      logger: { info: () => {}, error: () => {} },
    });
    expect(runner.isRunning()).toBe(false);
    runner.start();
    expect(runner.isRunning()).toBe(true);
    // Calling start() twice is a safe no-op
    runner.start();
    expect(runner.isRunning()).toBe(true);
    await runner.stop();
    expect(runner.isRunning()).toBe(false);
    // Calling stop() twice is a safe no-op
    await runner.stop();
    expect(runner.isRunning()).toBe(false);
  });
});
