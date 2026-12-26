import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { buildApp } from '../src/index.js';
import { expireReservations } from '../src/routes/orders.js';
import { FakeRazorpayClient } from './helpers/fake-razorpay.js';
import { prisma, cleanupTestDb } from './setup.js';

describe('Phase 3A.4.3 — Razorpay Webhook Receiver & Payment Capture', () => {
  let app!: Awaited<ReturnType<typeof buildApp>>;
  let fakeRazorpay!: FakeRazorpayClient;
  let userId = '';
  let categoryId = '';

  async function seedVariant(sku: string, stock: number, price = 5000) {
    const product = await prisma.product.create({
      data: {
        slug: `wh-${sku.toLowerCase()}-${Math.floor(Math.random() * 100000)}`,
        name: `WH Product ${sku}`,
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
        color: 'Black',
        stock,
        productId: product.id,
      },
    });
    return { product, variant };
  }

  async function seedOrderAndPayment(params: {
    variantId: string;
    quantity: number;
    totalAmount: number;
    providerOrderId: string;
    orderStatus?: 'PENDING' | 'PAYMENT_PENDING' | 'CANCELLED';
    reservationStatus?: 'ACTIVE' | 'RELEASED';
    expiresOffsetMs?: number;
  }) {
    const order = await prisma.order.create({
      data: {
        userId,
        orderNumber: `OH-20261226-${Math.floor(Math.random() * 1_000_000).toString().padStart(6, '0')}`,
        status: params.orderStatus ?? 'PAYMENT_PENDING',
        paymentStatus: 'PENDING',
        totalAmount: params.totalAmount,
        currency: 'INR',
        addressSnapshot: { line1: '1 Test St' },
      },
    });
    const reservation = await prisma.inventoryReservation.create({
      data: {
        orderId: order.id,
        variantId: params.variantId,
        quantity: params.quantity,
        status: params.reservationStatus ?? 'ACTIVE',
        expiresAt: new Date(Date.now() + (params.expiresOffsetMs ?? 15 * 60 * 1000)),
      },
    });
    const payment = await prisma.payment.create({
      data: {
        orderId: order.id,
        providerOrderId: params.providerOrderId,
        amount: params.totalAmount,
        currency: 'INR',
        status: 'PENDING',
      },
    });
    return { order, reservation, payment };
  }

  async function sendWebhook(params: {
    event: string;
    eventId: string;
    paymentId: string;
    orderId: string;
    amount: number;
    currency?: string;
    signature?: string;
  }) {
    const rawBody = JSON.stringify({
      event: params.event,
      created_at: Math.floor(Date.now() / 1000),
      payload: {
        payment: {
          entity: {
            id: params.paymentId,
            order_id: params.orderId,
            amount: params.amount,
            currency: params.currency ?? 'INR',
            status: params.event.split('.')[1] ?? 'created',
          },
        },
      },
    });
    const sig = params.signature ?? fakeRazorpay.signWebhookPayload(rawBody);
    return app.inject({
      method: 'POST',
      url: '/api/v1/webhooks/razorpay',
      headers: {
        'content-type': 'application/json',
        'x-razorpay-signature': sig,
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

    const user = await prisma.user.create({
      data: { email: 'wh-buyer@offhour.test', name: 'Webhook Buyer' },
    });
    userId = user.id;
    const cat = await prisma.category.create({
      data: { slug: 'wh-cat', name: 'WH Cat' },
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

  it('rejects missing or invalid raw-body HMAC signatures with 401', async () => {
    const rMissing = await app.inject({
      method: 'POST',
      url: '/api/v1/webhooks/razorpay',
      headers: { 'content-type': 'application/json' },
      payload: '{}',
    });
    expect(rMissing.statusCode).toBe(401);

    const rInvalid = await sendWebhook({
      event: 'payment.captured',
      eventId: 'evt_bad_sig',
      paymentId: 'pay_bad',
      orderId: 'order_bad',
      amount: 5000,
      signature: 'tampered_signature',
    });
    expect(rInvalid.statusCode).toBe(401);

    // Must NOT persist unverified event
    const saved = await prisma.webhookEvent.findUnique({ where: { eventId: 'evt_bad_sig' } });
    expect(saved).toBeNull();
  });

  it('handles payment.authorized without consuming inventory or decrementing stock', async () => {
    const { variant } = await seedVariant('WH-AUTH-1', 5, 5000);
    const { order, payment } = await seedOrderAndPayment({
      variantId: variant.id,
      quantity: 2,
      totalAmount: 10000,
      providerOrderId: 'order_wh_auth_1',
    });

    const res = await sendWebhook({
      event: 'payment.authorized',
      eventId: 'evt_auth_1',
      paymentId: 'pay_auth_1',
      orderId: 'order_wh_auth_1',
      amount: 10000,
    });
    expect(res.statusCode).toBe(200);

    const updatedPayment = await prisma.payment.findUnique({ where: { id: payment.id } });
    expect(updatedPayment!.status).toBe('PENDING');
    expect(updatedPayment!.providerPaymentId).toBe('pay_auth_1');

    const updatedOrder = await prisma.order.findUnique({ where: { id: order.id } });
    expect(updatedOrder!.status).toBe('PAYMENT_PENDING');

    const updatedVariant = await prisma.productVariant.findUnique({ where: { id: variant.id } });
    expect(updatedVariant!.stock).toBe(5);
  });

  it('handles payment.failed monotonically without regressing SUCCESS payments', async () => {
    const { variant } = await seedVariant('WH-FAIL-1', 5, 5000);
    const { order, payment } = await seedOrderAndPayment({
      variantId: variant.id,
      quantity: 1,
      totalAmount: 5000,
      providerOrderId: 'order_wh_fail_1',
    });

    const failRes = await sendWebhook({
      event: 'payment.failed',
      eventId: 'evt_fail_1',
      paymentId: 'pay_fail_1',
      orderId: 'order_wh_fail_1',
      amount: 5000,
    });
    expect(failRes.statusCode).toBe(200);

    const afterFail = await prisma.payment.findUnique({ where: { id: payment.id } });
    expect(afterFail!.status).toBe('FAILED');
    const orderAfterFail = await prisma.order.findUnique({ where: { id: order.id } });
    expect(orderAfterFail!.paymentStatus).toBe('FAILED');
    expect(orderAfterFail!.status).toBe('PAYMENT_PENDING');

    // Stock untouched
    const vAfter = await prisma.productVariant.findUnique({ where: { id: variant.id } });
    expect(vAfter!.stock).toBe(5);
  });

  it('consumes reservations & decrements stock atomically on verified payment.captured, deduplicating replays', async () => {
    const { variant } = await seedVariant('WH-CAP-1', 5, 5000);
    const { order, reservation, payment } = await seedOrderAndPayment({
      variantId: variant.id,
      quantity: 2,
      totalAmount: 10000,
      providerOrderId: 'order_wh_cap_1',
    });

    const r1 = await sendWebhook({
      event: 'payment.captured',
      eventId: 'evt_cap_1',
      paymentId: 'pay_cap_1',
      orderId: 'order_wh_cap_1',
      amount: 10000,
    });
    expect(r1.statusCode).toBe(200);
    expect(r1.json().status).toBe('captured');

    // Exact duplicate webhook replay must be a safe no-op
    const r2 = await sendWebhook({
      event: 'payment.captured',
      eventId: 'evt_cap_1',
      paymentId: 'pay_cap_1',
      orderId: 'order_wh_cap_1',
      amount: 10000,
    });
    expect(r2.statusCode).toBe(200);
    expect(r2.json().status).toBe('duplicate');

    const vAfter = await prisma.productVariant.findUnique({ where: { id: variant.id } });
    expect(vAfter!.stock).toBe(3); // decremented ONCE

    const rAfter = await prisma.inventoryReservation.findUnique({ where: { id: reservation.id } });
    expect(rAfter!.status).toBe('CONSUMED');

    const pAfter = await prisma.payment.findUnique({ where: { id: payment.id } });
    expect(pAfter!.status).toBe('SUCCESS');

    const oAfter = await prisma.order.findUnique({ where: { id: order.id } });
    expect(oAfter!.status).toBe('PAYMENT_CONFIRMED');
    expect(oAfter!.paymentStatus).toBe('SUCCESS');

    // Subsequent payment.failed must NOT regress SUCCESS
    await sendWebhook({
      event: 'payment.failed',
      eventId: 'evt_late_fail_after_cap',
      paymentId: 'pay_cap_1',
      orderId: 'order_wh_cap_1',
      amount: 10000,
    });
    const pFinal = await prisma.payment.findUnique({ where: { id: payment.id } });
    expect(pFinal!.status).toBe('SUCCESS');
  });

  it('rejects amount or currency mismatch by opening OPEN reconciliation without consuming stock', async () => {
    const { variant } = await seedVariant('WH-MIS-1', 5, 5000);
    const { order, payment } = await seedOrderAndPayment({
      variantId: variant.id,
      quantity: 1,
      totalAmount: 5000,
      providerOrderId: 'order_wh_mis_1',
    });

    const res = await sendWebhook({
      event: 'payment.captured',
      eventId: 'evt_mis_1',
      paymentId: 'pay_mis_1',
      orderId: 'order_wh_mis_1',
      amount: 4500, // wrong amount
      currency: 'INR',
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().status).toBe('reconciliation_opened');

    const vAfter = await prisma.productVariant.findUnique({ where: { id: variant.id } });
    expect(vAfter!.stock).toBe(5);
    const oAfter = await prisma.order.findUnique({ where: { id: order.id } });
    expect(oAfter!.status).toBe('PAYMENT_PENDING');
    const pAfter = await prisma.payment.findUnique({ where: { id: payment.id } });
    expect(pAfter!.status).toBe('PENDING');

    const recon = await prisma.paymentReconciliation.findFirst({ where: { orderId: order.id } });
    expect(recon).toBeTruthy();
    expect(recon!.status).toBe('OPEN');
    expect(recon!.reason).toBe('AMOUNT_OR_CURRENCY_MISMATCH');
  });

  it('returns 503 and persists PENDING WebhookEvent for early unknown order, then succeeds on retry', async () => {
    const { variant } = await seedVariant('WH-EARLY-1', 4, 5000);

    // First delivery arrives BEFORE local Payment row exists
    const rEarly = await sendWebhook({
      event: 'payment.captured',
      eventId: 'evt_early_1',
      paymentId: 'pay_early_1',
      orderId: 'order_wh_early_1',
      amount: 5000,
    });
    expect(rEarly.statusCode).toBe(503);

    const pendingEvt = await prisma.webhookEvent.findUnique({ where: { eventId: 'evt_early_1' } });
    expect(pendingEvt!.status).toBe('PENDING');
    expect(pendingEvt!.retryCount).toBe(1);

    // Now local order + payment are persisted
    const { order } = await seedOrderAndPayment({
      variantId: variant.id,
      quantity: 1,
      totalAmount: 5000,
      providerOrderId: 'order_wh_early_1',
    });

    // Retry delivery succeeds cleanly
    const rRetry = await sendWebhook({
      event: 'payment.captured',
      eventId: 'evt_early_1',
      paymentId: 'pay_early_1',
      orderId: 'order_wh_early_1',
      amount: 5000,
    });
    expect(rRetry.statusCode).toBe(200);
    expect(rRetry.json().status).toBe('captured');

    const oAfter = await prisma.order.findUnique({ where: { id: order.id } });
    expect(oAfter!.status).toBe('PAYMENT_CONFIRMED');
  });

  it('never revives CANCELLED orders on late capture: records payment, opens OPEN reconciliation, queues PENDING refund, leaves stock untouched', async () => {
    const { variant } = await seedVariant('WH-LATE-1', 3, 5000);
    const { order, payment } = await seedOrderAndPayment({
      variantId: variant.id,
      quantity: 1,
      totalAmount: 5000,
      providerOrderId: 'order_wh_late_1',
      orderStatus: 'CANCELLED',
      reservationStatus: 'RELEASED',
    });

    const res = await sendWebhook({
      event: 'payment.captured',
      eventId: 'evt_late_1',
      paymentId: 'pay_late_1',
      orderId: 'order_wh_late_1',
      amount: 5000,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().status).toBe('late_capture_reconciled');

    const oAfter = await prisma.order.findUnique({ where: { id: order.id } });
    expect(oAfter!.status).toBe('CANCELLED'); // NEVER revived
    expect(oAfter!.paymentStatus).toBe('SUCCESS');

    const pAfter = await prisma.payment.findUnique({ where: { id: payment.id } });
    expect(pAfter!.status).toBe('SUCCESS');

    const vAfter = await prisma.productVariant.findUnique({ where: { id: variant.id } });
    expect(vAfter!.stock).toBe(3); // Stock untouched!

    const recon = await prisma.paymentReconciliation.findFirst({ where: { orderId: order.id } });
    expect(recon).toBeTruthy();
    expect(recon!.status).toBe('OPEN');
    expect(recon!.reason).toBe('LATE_CAPTURE_ON_CANCELLED_ORDER');

    const refund = await prisma.refund.findFirst({ where: { paymentId: payment.id } });
    expect(refund).toBeTruthy();
    expect(refund!.status).toBe('PENDING');
    expect(refund!.amount).toBe(5000);
  });

  it('handles concurrent capture and reservation expiry safely with zero deadlocks or negative stock', async () => {
    const { variant } = await seedVariant('WH-RACE-1', 1, 7000);
    const { order, payment } = await seedOrderAndPayment({
      variantId: variant.id,
      quantity: 1,
      totalAmount: 7000,
      providerOrderId: 'order_wh_race_1',
      orderStatus: 'PENDING',
      reservationStatus: 'ACTIVE',
      expiresOffsetMs: -30_000,
    });

    const [capRes, expRes] = await Promise.all([
      sendWebhook({
        event: 'payment.captured',
        eventId: 'evt_race_1',
        paymentId: 'pay_race_1',
        orderId: 'order_wh_race_1',
        amount: 7000,
      }),
      expireReservations(),
    ]);

    expect(capRes.statusCode).toBe(200);
    expect(expRes.expiredCount).toBeLessThanOrEqual(1);

    const oAfter = await prisma.order.findUnique({ where: { id: order.id } });
    const pAfter = await prisma.payment.findUnique({ where: { id: payment.id } });
    const vAfter = await prisma.productVariant.findUnique({ where: { id: variant.id } });

    expect(pAfter!.status).toBe('SUCCESS');
    expect(vAfter!.stock).toBeGreaterThanOrEqual(0);

    if (oAfter!.status === 'PAYMENT_CONFIRMED') {
      // Capture won: stock consumed exactly once
      expect(vAfter!.stock).toBe(0);
    } else {
      // Expiry won: order stayed CANCELLED, stock untouched, reconciliation + pending refund created
      expect(oAfter!.status).toBe('CANCELLED');
      expect(vAfter!.stock).toBe(1);
      const recon = await prisma.paymentReconciliation.findFirst({ where: { orderId: order.id } });
      expect(recon!.status).toBe('OPEN');
      const refund = await prisma.refund.findFirst({ where: { paymentId: payment.id } });
      expect(refund!.status).toBe('PENDING');
    }
  });

  it('rejects non-Buffer webhook bodies with HTTP 415 without re-stringifying', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/webhooks/razorpay',
      headers: {
        'content-type': 'text/plain',
        'x-razorpay-signature': fakeRazorpay.signWebhookPayload('plain'),
      },
      payload: 'plain',
    });
    expect(res.statusCode).toBe(415);
  });

  it('deduplicates OPEN PaymentReconciliation records across distinct webhook event IDs and enforces DB constraint', async () => {
    const { variant } = await seedVariant('WH-DEDUPE-1', 5, 5000);
    const { order, payment } = await seedOrderAndPayment({
      variantId: variant.id,
      quantity: 1,
      totalAmount: 5000,
      providerOrderId: 'order_wh_dedupe_1',
    });

    // Two DISTINCT eventIds reporting the exact same mismatch
    const r1 = await sendWebhook({
      event: 'payment.captured',
      eventId: 'evt_dedupe_a',
      paymentId: 'pay_dedupe_1',
      orderId: 'order_wh_dedupe_1',
      amount: 4000,
    });
    const r2 = await sendWebhook({
      event: 'payment.captured',
      eventId: 'evt_dedupe_b',
      paymentId: 'pay_dedupe_1',
      orderId: 'order_wh_dedupe_1',
      amount: 4000,
    });
    expect(r1.statusCode).toBe(200);
    expect(r2.statusCode).toBe(200);

    const openRecons = await prisma.paymentReconciliation.findMany({
      where: { orderId: order.id, status: 'OPEN', reason: 'AMOUNT_OR_CURRENCY_MISMATCH' },
    });
    expect(openRecons.length).toBe(1);

    // Database partial unique index also rejects direct duplicate inserts
    await expect(
      prisma.paymentReconciliation.create({
        data: {
          orderId: order.id,
          paymentId: payment.id,
          providerOrderId: 'order_wh_dedupe_1',
          providerPaymentId: 'pay_dedupe_1',
          amount: 4000,
          reason: 'AMOUNT_OR_CURRENCY_MISMATCH',
          status: 'OPEN',
        },
      })
    ).rejects.toThrow();
  });

  it('persists providerPaymentId on alternate-attempt duplicate capture without marking payment SUCCESS', async () => {
    const { variant } = await seedVariant('WH-ALTCAP-1', 4, 5000);
    const { order } = await seedOrderAndPayment({
      variantId: variant.id,
      quantity: 1,
      totalAmount: 5000,
      providerOrderId: 'order_wh_altcap_1',
    });

    // First attempt captures normally
    const r1 = await sendWebhook({
      event: 'payment.captured',
      eventId: 'evt_altcap_1',
      paymentId: 'pay_altcap_1',
      orderId: 'order_wh_altcap_1',
      amount: 5000,
    });
    expect(r1.statusCode).toBe(200);
    expect(r1.json().status).toBe('captured');

    // Second payment attempt exists with no providerPaymentId yet
    const altPayment = await prisma.payment.create({
      data: {
        orderId: order.id,
        providerOrderId: 'order_wh_altcap_2',
        amount: 5000,
        currency: 'INR',
        status: 'PENDING',
      },
    });

    const r2 = await sendWebhook({
      event: 'payment.captured',
      eventId: 'evt_altcap_2',
      paymentId: 'pay_altcap_2',
      orderId: 'order_wh_altcap_2',
      amount: 5000,
    });
    expect(r2.statusCode).toBe(200);
    expect(r2.json().status).toBe('duplicate_capture_reconciled');

    const altAfter = await prisma.payment.findUnique({ where: { id: altPayment.id } });
    expect(altAfter!.status).toBe('PENDING'); // NOT marked SUCCESS
    expect(altAfter!.providerPaymentId).toBe('pay_altcap_2'); // Persisted for refund execution

    const recon = await prisma.paymentReconciliation.findFirst({
      where: { orderId: order.id, reason: 'DUPLICATE_CAPTURE_DIFFERENT_ATTEMPT' },
    });
    expect(recon).toBeTruthy();
    expect(recon!.status).toBe('OPEN');

    const refund = await prisma.refund.findFirst({ where: { paymentId: altPayment.id } });
    expect(refund).toBeTruthy();
    expect(refund!.status).toBe('PENDING');
  });

  it('serializes concurrent early-event retries with FOR UPDATE so retryCount is never lost', async () => {
    const [r1, r2] = await Promise.all([
      sendWebhook({
        event: 'payment.captured',
        eventId: 'evt_early_concurrent',
        paymentId: 'pay_early_conc',
        orderId: 'order_does_not_exist_yet',
        amount: 5000,
      }),
      sendWebhook({
        event: 'payment.captured',
        eventId: 'evt_early_concurrent',
        paymentId: 'pay_early_conc',
        orderId: 'order_does_not_exist_yet',
        amount: 5000,
      }),
    ]);

    expect(r1.statusCode).toBe(503);
    expect(r2.statusCode).toBe(503);

    const evt = await prisma.webhookEvent.findUnique({ where: { eventId: 'evt_early_concurrent' } });
    expect(evt!.retryCount).toBe(2); // Zero lost updates!
  });
});
