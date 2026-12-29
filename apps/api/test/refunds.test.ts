import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { buildApp } from '../src/index.js';
import { resetEnvCache } from '../src/lib/env.js';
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

describe('Phase 3A.4.4 — Admin Refunds & Reconciliation', () => {
  let app!: Awaited<ReturnType<typeof buildApp>>;
  let fakeRazorpay!: FakeRazorpayClient;

  let adminCookie = '';
  let customerCookie = '';
  let customerId = '';

  async function seedPaidOrder(amount = 10000, status: 'PAYMENT_CONFIRMED' | 'CANCELLED' = 'PAYMENT_CONFIRMED') {
    const num = Math.floor(Math.random() * 1_000_000).toString().padStart(6, '0');
    const order = await prisma.order.create({
      data: {
        userId: customerId,
        orderNumber: `OH-20261226-${num}`,
        status,
        paymentStatus: 'SUCCESS',
        totalAmount: amount,
        currency: 'INR',
        addressSnapshot: { line1: '1 Test St' },
      },
    });
    const payment = await prisma.payment.create({
      data: {
        orderId: order.id,
        providerOrderId: `order_rfnd_${num}_${Math.floor(Math.random() * 10000)}`,
        providerPaymentId: `pay_rfnd_${num}_${Math.floor(Math.random() * 10000)}`,
        amount,
        currency: 'INR',
        status: 'SUCCESS',
      },
    });
    return { order, payment };
  }

  async function sendRefundWebhook(params: {
    event: 'refund.created' | 'refund.processed' | 'refund.failed';
    eventId: string;
    refundId: string;
    paymentId: string;
    amount: number;
    notes?: Record<string, string>;
  }) {
    const rawBody = JSON.stringify({
      event: params.event,
      created_at: Math.floor(Date.now() / 1000),
      payload: {
        refund: {
          entity: {
            id: params.refundId,
            payment_id: params.paymentId,
            amount: params.amount,
            currency: 'INR',
            status: params.event.split('.')[1],
            notes: params.notes,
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

    const admin = await signUp(app, 'rfnd-admin@offhour.test', 'Refund Admin', true);
    const customer = await signUp(app, 'rfnd-cust@offhour.test', 'Refund Customer', false);
    adminCookie = admin.cookie;
    customerCookie = customer.cookie;
    customerId = customer.userId;
  });

  beforeEach(() => {
    fakeRazorpay.reset();
  });

  afterAll(async () => {
    if (app) await app.close();
    await cleanupTestDb();
    await prisma.$disconnect();
  });

  it('enforces ADMIN-only RBAC on refund and reconciliation endpoints', async () => {
    const { order } = await seedPaidOrder();

    const unauth1 = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/orders/${order.id}/refunds`,
      headers: { 'content-type': 'application/json' },
      payload: { idempotencyKey: 'k1', amount: 1000 },
    });
    expect(unauth1.statusCode).toBe(401);

    const cust1 = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/orders/${order.id}/refunds`,
      headers: { cookie: customerCookie, 'content-type': 'application/json' },
      payload: { idempotencyKey: 'k1', amount: 1000 },
    });
    expect(cust1.statusCode).toBe(403);

    const unauth2 = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/reconciliations',
    });
    expect(unauth2.statusCode).toBe(401);

    const cust2 = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/reconciliations',
      headers: { cookie: customerCookie },
    });
    expect(cust2.statusCode).toBe(403);
  });

  it('keeps refund PENDING until provider confirms via refund.processed webhook, then marks order REFUNDED', async () => {
    const { order, payment } = await seedPaidOrder(10000);
    fakeRazorpay.nextRefundStatus = 'pending';

    const res = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/orders/${order.id}/refunds`,
      headers: { cookie: adminCookie, 'content-type': 'application/json' },
      payload: { idempotencyKey: 'rf-pend-1', amount: 10000, reason: 'Customer request' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().refund.status).toBe('PENDING');
    const providerRefundId = res.json().refund.providerRefundId as string;
    expect(providerRefundId).toBeTruthy();

    // Order & Payment must NOT be REFUNDED yet
    expect((await prisma.payment.findUnique({ where: { id: payment.id } }))!.status).toBe('SUCCESS');
    expect((await prisma.order.findUnique({ where: { id: order.id } }))!.status).toBe('PAYMENT_CONFIRMED');

    // Delayed refund.processed webhook confirms SUCCESS
    const whRes = await sendRefundWebhook({
      event: 'refund.processed',
      eventId: 'evt_rfnd_proc_1',
      refundId: providerRefundId,
      paymentId: payment.providerPaymentId!,
      amount: 10000,
    });
    expect(whRes.statusCode).toBe(200);
    expect(whRes.json().status).toBe('refund_processed');

    expect((await prisma.refund.findUnique({ where: { id: res.json().refund.id } }))!.status).toBe('SUCCESS');
    expect((await prisma.payment.findUnique({ where: { id: payment.id } }))!.status).toBe('REFUNDED');
    expect((await prisma.order.findUnique({ where: { id: order.id } }))!.status).toBe('REFUNDED');

    // Duplicate refund.processed & late refund.failed must NOT regress SUCCESS
    const whDup = await sendRefundWebhook({
      event: 'refund.processed',
      eventId: 'evt_rfnd_proc_1',
      refundId: providerRefundId,
      paymentId: payment.providerPaymentId!,
      amount: 10000,
    });
    expect(whDup.statusCode).toBe(200);
    expect(whDup.json().status).toBe('duplicate');

    const whLateFail = await sendRefundWebhook({
      event: 'refund.failed',
      eventId: 'evt_rfnd_late_fail',
      refundId: providerRefundId,
      paymentId: payment.providerPaymentId!,
      amount: 10000,
    });
    expect(whLateFail.statusCode).toBe(200);
    expect((await prisma.refund.findUnique({ where: { id: res.json().refund.id } }))!.status).toBe('SUCCESS');
  });

  it('enforces idempotency, modified-payload 409, and over-refund protection', async () => {
    const { order } = await seedPaidOrder(10000);
    fakeRazorpay.nextRefundStatus = 'processed';

    const r1 = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/orders/${order.id}/refunds`,
      headers: { cookie: adminCookie, 'content-type': 'application/json' },
      payload: { idempotencyKey: 'rf-partial-1', amount: 6000, reason: 'Partial 1' },
    });
    expect(r1.statusCode).toBe(200);
    expect(r1.json().refund.status).toBe('SUCCESS');

    // Same key + same payload replays without calling Razorpay again
    const callsBefore = fakeRazorpay.refunds.size;
    const rReplay = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/orders/${order.id}/refunds`,
      headers: { cookie: adminCookie, 'content-type': 'application/json' },
      payload: { idempotencyKey: 'rf-partial-1', amount: 6000, reason: 'Partial 1' },
    });
    expect(rReplay.statusCode).toBe(200);
    expect(rReplay.json().replayed).toBe(true);
    expect(fakeRazorpay.refunds.size).toBe(callsBefore);

    // Same key + different amount returns 409
    const rDiff = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/orders/${order.id}/refunds`,
      headers: { cookie: adminCookie, 'content-type': 'application/json' },
      payload: { idempotencyKey: 'rf-partial-1', amount: 5000, reason: 'Partial 1' },
    });
    expect(rDiff.statusCode).toBe(409);

    // Exceeding remaining 4000 balance returns 409
    const rOver = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/orders/${order.id}/refunds`,
      headers: { cookie: adminCookie, 'content-type': 'application/json' },
      payload: { idempotencyKey: 'rf-over-1', amount: 4500 },
    });
    expect(rOver.statusCode).toBe(409);
  });

  it('prevents concurrent over-refunding via row locks', async () => {
    const { order, payment } = await seedPaidOrder(10000);
    fakeRazorpay.nextRefundStatus = 'pending';

    const [r1, r2] = await Promise.all([
      app.inject({
        method: 'POST',
        url: `/api/v1/admin/orders/${order.id}/refunds`,
        headers: { cookie: adminCookie, 'content-type': 'application/json' },
        payload: { idempotencyKey: 'rf-race-a', amount: 7000 },
      }),
      app.inject({
        method: 'POST',
        url: `/api/v1/admin/orders/${order.id}/refunds`,
        headers: { cookie: adminCookie, 'content-type': 'application/json' },
        payload: { idempotencyKey: 'rf-race-b', amount: 7000 },
      }),
    ]);

    expect([r1.statusCode, r2.statusCode].sort()).toEqual([200, 409]);
    const rows = await prisma.refund.findMany({ where: { paymentId: payment.id } });
    expect(rows.length).toBe(1);
    expect(rows[0].amount).toBe(7000);
  });

  it('handles timeout safely without blind retry and resolves via delayed refund.processed webhook', async () => {
    const { order, payment } = await seedPaidOrder(8000);
    fakeRazorpay.nextRefundError = new RazorpayApiError('Request timed out', 0, true);

    const rTimeout = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/orders/${order.id}/refunds`,
      headers: { cookie: adminCookie, 'content-type': 'application/json' },
      payload: { idempotencyKey: 'rf-timeout-1', amount: 8000 },
    });
    expect(rTimeout.statusCode).toBe(504);

    const savedRefund = await prisma.refund.findFirstOrThrow({
      where: { paymentId: payment.id, idempotencyKey: 'rf-timeout-1' },
    });
    expect(savedRefund.status).toBe('PENDING');

    // Blind retry with same key is BLOCKED (409) while timeout reconciliation is OPEN
    const rBlindRetry = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/orders/${order.id}/refunds`,
      headers: { cookie: adminCookie, 'content-type': 'application/json' },
      payload: { idempotencyKey: 'rf-timeout-1', amount: 8000 },
    });
    expect(rBlindRetry.statusCode).toBe(409);

    // Delayed webhook matched via notes.offhour_refund_id resolves reconciliation & confirms SUCCESS
    const whRes = await sendRefundWebhook({
      event: 'refund.processed',
      eventId: 'evt_rfnd_timeout_resolve',
      refundId: 'rfnd_delayed_confirmed_1',
      paymentId: payment.providerPaymentId!,
      amount: 8000,
      notes: { offhour_refund_id: savedRefund.id },
    });
    expect(whRes.statusCode).toBe(200);
    expect(whRes.json().status).toBe('refund_processed');

    expect((await prisma.refund.findUnique({ where: { id: savedRefund.id } }))!.status).toBe('SUCCESS');
    const recon = await prisma.paymentReconciliation.findFirst({
      where: { orderId: order.id, reason: 'REFUND_TIMEOUT_RECONCILE' },
    });
    expect(recon!.status).toBe('RESOLVED');
  });

  it('marks refund FAILED on deterministic 4xx provider error and allows fresh retry', async () => {
    const { order } = await seedPaidOrder(5000);
    fakeRazorpay.nextRefundError = new RazorpayApiError('Invalid refund request', 400, false);

    const rFail = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/orders/${order.id}/refunds`,
      headers: { cookie: adminCookie, 'content-type': 'application/json' },
      payload: { idempotencyKey: 'rf-4xx-1', amount: 5000 },
    });
    expect(rFail.statusCode).toBe(502);

    // Fresh idempotency key succeeds because FAILED does not consume refundable balance
    fakeRazorpay.nextRefundStatus = 'processed';
    const rOk = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/orders/${order.id}/refunds`,
      headers: { cookie: adminCookie, 'content-type': 'application/json' },
      payload: { idempotencyKey: 'rf-4xx-2', amount: 5000 },
    });
    expect(rOk.statusCode).toBe(200);
    expect(rOk.json().refund.status).toBe('SUCCESS');
  });

  it('lists reconciliations with ADMIN filtering and preserves CANCELLED order status on full refund', async () => {
    const { order, payment } = await seedPaidOrder(6000, 'CANCELLED');
    await prisma.paymentReconciliation.create({
      data: {
        orderId: order.id,
        paymentId: payment.id,
        providerOrderId: payment.providerOrderId,
        providerPaymentId: payment.providerPaymentId,
        amount: 6000,
        reason: 'LATE_CAPTURE_ON_CANCELLED_ORDER',
        status: 'OPEN',
      },
    });

    const listRes = await app.inject({
      method: 'GET',
      url: `/api/v1/admin/reconciliations?status=OPEN&orderId=${order.id}`,
      headers: { cookie: adminCookie },
    });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json().items.length).toBe(1);
    expect(listRes.json().items[0].reason).toBe('LATE_CAPTURE_ON_CANCELLED_ORDER');

    fakeRazorpay.nextRefundStatus = 'processed';
    const rfRes = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/orders/${order.id}/refunds`,
      headers: { cookie: adminCookie, 'content-type': 'application/json' },
      payload: { idempotencyKey: 'rf-cancelled-1', amount: 6000 },
    });
    expect(rfRes.statusCode).toBe(200);

    const orderAfter = await prisma.order.findUnique({ where: { id: order.id } });
    expect(orderAfter!.status).toBe('CANCELLED'); // Never overwritten
    expect(orderAfter!.paymentStatus).toBe('REFUNDED');
  });
});
