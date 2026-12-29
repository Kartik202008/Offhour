import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { buildApp } from '../src/index.js';
import { resetEnvCache } from '../src/lib/env.js';
import { expireReservations } from '../src/routes/orders.js';
import { FakeRazorpayClient } from './helpers/fake-razorpay.js';
import { prisma, cleanupTestDb } from './setup.js';

function cookieHeader(headers: Record<string, string | string[] | number | undefined>): string {
  const raw = headers['set-cookie'];
  const list = !raw ? [] : Array.isArray(raw) ? raw : [String(raw)];
  return list.map((c) => c.split(';')[0]).join('; ');
}

async function signUp(
  app: Awaited<ReturnType<typeof buildApp>>,
  email: string,
  name: string,
  makeAdmin = false
) {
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
  return { cookie: cookieHeader(res.headers), userId };
}

describe('Cash on Delivery (COD), Reward Vouchers & Zero-Total Order Security', () => {
  let app!: Awaited<ReturnType<typeof buildApp>>;
  let fakeRazorpay!: FakeRazorpayClient;
  let adminCookie = '';
  let aliceCookie = '';
  let aliceUserId = '';
  let bobCookie = '';
  let aliceAddrId = '';
  let variantId = '';
  let cheapVariantId = '';

  beforeAll(async () => {
    await cleanupTestDb();
    fakeRazorpay = new FakeRazorpayClient();
    app = buildApp({ razorpayClient: fakeRazorpay });
    await app.ready();

    const admin = await signUp(app, 'cod-admin@offhour.test', 'Admin COD', true);
    const alice = await signUp(app, 'cod-alice@offhour.test', 'Alice COD', false);
    const bob = await signUp(app, 'cod-bob@offhour.test', 'Bob COD', false);
    adminCookie = admin.cookie;
    aliceCookie = alice.cookie;
    aliceUserId = alice.userId;
    bobCookie = bob.cookie;

    const cat = await prisma.category.create({ data: { slug: 'cod-cat', name: 'COD Cat' } });
    const prod = await prisma.product.create({
      data: {
        slug: 'cod-shirt',
        name: 'COD Oxford Shirt',
        price: 10000,
        currency: 'INR',
        categoryId: cat.id,
        isActive: true,
      },
    });
    const v = await prisma.productVariant.create({
      data: { sku: 'COD-OXF-M', size: 'M', color: 'White', stock: 10, productId: prod.id },
    });
    variantId = v.id;

    const cheapProd = await prisma.product.create({
      data: {
        slug: 'cod-pocket-square',
        name: 'Pocket Square',
        price: 700,
        currency: 'INR',
        categoryId: cat.id,
        isActive: true,
      },
    });
    const cv = await prisma.productVariant.create({
      data: { sku: 'COD-PS-OS', size: 'OS', color: 'Ivory', stock: 5, productId: cheapProd.id },
    });
    cheapVariantId = cv.id;

    const addr = await prisma.address.create({
      data: {
        userId: alice.userId,
        recipientName: 'Alice COD',
        phone: '+919876543210',
        line1: '10 Atelier Way',
        city: 'Mumbai',
        state: 'Maharashtra',
        postalCode: '400001',
        country: 'IN',
        isDefault: true,
      },
    });
    aliceAddrId = addr.id;
  });

  afterAll(async () => {
    await app.close();
    await cleanupTestDb();
  });

  it('does NOT issue a voucher at COD creation, does NOT auto-expire COD, decrements stock exactly once at fulfill, and issues voucher strictly after fulfill', async () => {
    // 1. Place first COD order (subtotal 10000 paise)
    await app.inject({
      method: 'POST',
      url: '/api/v1/cart/items',
      headers: { cookie: aliceCookie, 'content-type': 'application/json' },
      payload: { variantId, quantity: 2 },
    });

    const firstOrder = await app.inject({
      method: 'POST',
      url: '/api/v1/orders',
      headers: { cookie: aliceCookie, 'content-type': 'application/json' },
      payload: { addressId: aliceAddrId, idempotencyKey: 'cod-order-1', paymentMethod: 'COD' },
    });
    expect(firstOrder.statusCode).toBe(200);
    const firstOrderId = firstOrder.json().order.id as string;
    expect(firstOrder.json().order.paymentMethod).toBe('COD');
    expect(firstOrder.json().order.subtotalAmount).toBe(20000);
    expect(firstOrder.json().order.totalAmount).toBe(20000);
    // CRITICAL: No voucher before COD fulfillment!
    expect(firstOrder.json().issuedVoucher).toBeUndefined();
    expect(await prisma.voucher.findUnique({ where: { sourceOrderId: firstOrderId } })).toBeNull();

    // Physical stock untouched while PENDING, ACTIVE reservation held > 15 minutes
    const resBefore = await prisma.inventoryReservation.findFirst({ where: { orderId: firstOrderId } });
    expect(resBefore?.status).toBe('ACTIVE');
    expect(resBefore!.expiresAt.getTime()).toBeGreaterThan(Date.now() + 20 * 24 * 60 * 60 * 1000);
    expect((await prisma.productVariant.findUniqueOrThrow({ where: { id: variantId } })).stock).toBe(10);

    // Force expiresAt into the past and run expireReservations — COD order MUST NOT be cancelled!
    await prisma.inventoryReservation.updateMany({
      where: { orderId: firstOrderId },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });
    const sweep = await expireReservations();
    expect(sweep.cancelledOrderCount).toBe(0);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: firstOrderId } })).status).toBe('PENDING');
    expect(
      (await prisma.inventoryReservation.findFirstOrThrow({ where: { orderId: firstOrderId } })).status
    ).toBe('ACTIVE');

    // 2. Concurrent double-fulfill decrements stock STRICTLY ONCE and issues exactly one voucher
    const [fulfillA, fulfillB] = await Promise.all([
      app.inject({
        method: 'PATCH',
        url: `/api/v1/admin/orders/${firstOrderId}/fulfill`,
        headers: { cookie: adminCookie, 'content-type': 'application/json' },
        payload: { carrier: 'Delhivery', trackingNumber: 'DLV-COD-1' },
      }),
      app.inject({
        method: 'PATCH',
        url: `/api/v1/admin/orders/${firstOrderId}/fulfill`,
        headers: { cookie: adminCookie, 'content-type': 'application/json' },
        payload: { carrier: 'Delhivery', trackingNumber: 'DLV-COD-1B' },
      }),
    ]);
    expect(fulfillA.statusCode).toBe(200);
    expect(fulfillB.statusCode).toBe(200);
    expect(fulfillA.json().order.status).toBe('FULFILLED');
    expect((await prisma.productVariant.findUniqueOrThrow({ where: { id: variantId } })).stock).toBe(8);
    expect(
      (await prisma.inventoryReservation.findFirstOrThrow({ where: { orderId: firstOrderId } })).status
    ).toBe('CONSUMED');

    // Tracking update on already-FULFILLED order must NOT decrement stock again
    const trackingUpdate = await app.inject({
      method: 'PATCH',
      url: `/api/v1/admin/orders/${firstOrderId}/fulfill`,
      headers: { cookie: adminCookie, 'content-type': 'application/json' },
      payload: { carrier: 'BlueDart', trackingNumber: 'BD-COD-2' },
    });
    expect(trackingUpdate.statusCode).toBe(200);
    expect((await prisma.productVariant.findUniqueOrThrow({ where: { id: variantId } })).stock).toBe(8);

    // 3. Now owner sees & validates the issued 7% reward voucher (20000 * 0.07 = 1400 paise); Bob gets 404
    const listRes = await app.inject({
      method: 'GET',
      url: '/api/v1/vouchers',
      headers: { cookie: aliceCookie },
    });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json().items).toHaveLength(1);
    const voucher = listRes.json().items[0];
    expect(voucher.code).toMatch(/^OFF7-/);
    expect(voucher.amount).toBe(1400);

    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/v1/vouchers/validate',
          headers: { cookie: bobCookie, 'content-type': 'application/json' },
          payload: { code: voucher.code },
        })
      ).statusCode
    ).toBe(404);

    // 4. Apply voucher on an unpaid order, then CANCEL it -> legitimate redeemed voucher is restored
    await app.inject({
      method: 'POST',
      url: '/api/v1/cart/items',
      headers: { cookie: aliceCookie, 'content-type': 'application/json' },
      payload: { variantId, quantity: 1 },
    });
    const cancelledOrder = await app.inject({
      method: 'POST',
      url: '/api/v1/orders',
      headers: { cookie: aliceCookie, 'content-type': 'application/json' },
      payload: {
        addressId: aliceAddrId,
        idempotencyKey: 'cod-order-cancel-restore',
        paymentMethod: 'COD',
        voucherCode: voucher.code,
      },
    });
    expect(cancelledOrder.statusCode).toBe(200);
    expect(cancelledOrder.json().order.totalAmount).toBe(8600);
    expect(cancelledOrder.json().issuedVoucher).toBeUndefined();

    const cancelRes = await app.inject({
      method: 'POST',
      url: `/api/v1/orders/${cancelledOrder.json().order.id}/cancel`,
      headers: { cookie: aliceCookie, 'content-type': 'application/json' },
      payload: { reason: 'Changed mind' },
    });
    expect(cancelRes.statusCode).toBe(200);
    // Voucher is restored and valid again
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/v1/vouchers/validate',
          headers: { cookie: aliceCookie, 'content-type': 'application/json' },
          payload: { code: voucher.code },
        })
      ).statusCode
    ).toBe(200);

    // 5. Zero-total order covered completely by voucher -> immediately PAYMENT_CONFIRMED, stock decremented, NO reward voucher issued
    await app.inject({
      method: 'POST',
      url: '/api/v1/cart/items',
      headers: { cookie: aliceCookie, 'content-type': 'application/json' },
      payload: { variantId: cheapVariantId, quantity: 1 },
    });
    const zeroOrder = await app.inject({
      method: 'POST',
      url: '/api/v1/orders',
      headers: { cookie: aliceCookie, 'content-type': 'application/json' },
      payload: {
        addressId: aliceAddrId,
        idempotencyKey: 'zero-total-voucher-order',
        paymentMethod: 'ONLINE',
        voucherCode: voucher.code,
      },
    });
    expect(zeroOrder.statusCode).toBe(200);
    const zeroOrderId = zeroOrder.json().order.id as string;
    expect(zeroOrder.json().order.totalAmount).toBe(0);
    expect(zeroOrder.json().order.discountAmount).toBe(700);
    expect(zeroOrder.json().order.status).toBe('PAYMENT_CONFIRMED');
    expect(zeroOrder.json().order.paymentStatus).toBe('SUCCESS');
    expect(zeroOrder.json().issuedVoucher).toBeUndefined();
    expect(await prisma.voucher.findUnique({ where: { sourceOrderId: zeroOrderId } })).toBeNull();
    expect((await prisma.productVariant.findUniqueOrThrow({ where: { id: cheapVariantId } })).stock).toBe(4);
    expect(
      (await prisma.inventoryReservation.findFirstOrThrow({ where: { orderId: zeroOrderId } })).status
    ).toBe('CONSUMED');

    // Calling /payment on already-confirmed zero-total order returns 409 (not stuck PENDING)
    const payZero = await app.inject({
      method: 'POST',
      url: `/api/v1/orders/${zeroOrderId}/payment`,
      headers: { cookie: aliceCookie },
    });
    expect(payZero.statusCode).toBe(409);

    // Used voucher returns 409
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/v1/vouchers/validate',
          headers: { cookie: aliceCookie, 'content-type': 'application/json' },
          payload: { code: voucher.code },
        })
      ).statusCode
    ).toBe(409);
  });

  it('issues reward voucher strictly on ONLINE payment.captured, rejects legacy pre-payment vouchers, and revokes voucher on full refund', async () => {
    // 1. Place ONLINE order -> NO voucher before payment capture
    await app.inject({
      method: 'POST',
      url: '/api/v1/cart/items',
      headers: { cookie: aliceCookie, 'content-type': 'application/json' },
      payload: { variantId, quantity: 1 },
    });
    const onlineOrder = await app.inject({
      method: 'POST',
      url: '/api/v1/orders',
      headers: { cookie: aliceCookie, 'content-type': 'application/json' },
      payload: { addressId: aliceAddrId, idempotencyKey: 'online-voucher-1', paymentMethod: 'ONLINE' },
    });
    expect(onlineOrder.statusCode).toBe(200);
    const orderId = onlineOrder.json().order.id as string;
    expect(await prisma.voucher.findUnique({ where: { sourceOrderId: orderId } })).toBeNull();

    // 2. Simulate a legacy pre-payment voucher row in DB -> MUST be rejected by validate & checkout
    const legacyCode = 'OFF7-LEG999';
    await prisma.voucher.create({
      data: {
        code: legacyCode,
        userId: aliceUserId,
        sourceOrderId: orderId,
        amount: 700,
        currency: 'INR',
        expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      },
    });
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/v1/vouchers/validate',
          headers: { cookie: aliceCookie, 'content-type': 'application/json' },
          payload: { code: legacyCode },
        })
      ).statusCode
    ).toBe(409);
    // Clean up legacy voucher so webhook issues a fresh eligible one
    await prisma.voucher.delete({ where: { code: legacyCode } });

    // 3. Init payment & deliver signed payment.captured webhook -> voucher issued!
    const payInit = await app.inject({
      method: 'POST',
      url: `/api/v1/orders/${orderId}/payment`,
      headers: { cookie: aliceCookie },
    });
    expect(payInit.statusCode).toBe(200);
    const rzpOrderId = payInit.json().razorpayOrder.id as string;
    const rzpPaymentId = 'pay_voucher_capture_1';

    const capturePayload = JSON.stringify({
      event: 'payment.captured',
      created_at: Math.floor(Date.now() / 1000),
      payload: {
        payment: {
          entity: {
            id: rzpPaymentId,
            order_id: rzpOrderId,
            amount: 10000,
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
        'x-razorpay-signature': fakeRazorpay.signWebhookPayload(capturePayload),
        'x-razorpay-event-id': 'evt_voucher_cap_1',
      },
      payload: capturePayload,
    });
    expect(capRes.statusCode).toBe(200);

    const issued = await prisma.voucher.findUnique({ where: { sourceOrderId: orderId } });
    expect(issued).toBeTruthy();
    expect(issued!.amount).toBe(700);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/v1/vouchers/validate',
          headers: { cookie: aliceCookie, 'content-type': 'application/json' },
          payload: { code: issued!.code },
        })
      ).statusCode
    ).toBe(200);

    // 4. Full refund revokes the unused issued voucher immediately
    fakeRazorpay.nextRefundStatus = 'processed';
    const refundRes = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/orders/${orderId}/refunds`,
      headers: { cookie: adminCookie, 'content-type': 'application/json' },
      payload: { idempotencyKey: 'ref-voucher-revoke-1', amount: 10000, reason: 'Returned' },
    });
    expect(refundRes.statusCode).toBe(200);
    expect(refundRes.json().refund.status).toBe('SUCCESS');

    const afterRefundVoucher = await prisma.voucher.findUniqueOrThrow({ where: { id: issued!.id } });
    expect(afterRefundVoucher.expiresAt.getTime()).toBe(0);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/v1/vouchers/validate',
          headers: { cookie: aliceCookie, 'content-type': 'application/json' },
          payload: { code: issued!.code },
        })
      ).statusCode
    ).toBe(409);
  });

  it('hides legacy unused reward vouchers on ineligible orders in order detail and idempotent replay', async () => {
    await app.inject({
      method: 'POST',
      url: '/api/v1/cart/items',
      headers: { cookie: aliceCookie, 'content-type': 'application/json' },
      payload: { variantId, quantity: 1 },
    });

    const idempKey = 'legacy-vis-order-1';
    const created = await app.inject({
      method: 'POST',
      url: '/api/v1/orders',
      headers: { cookie: aliceCookie, 'content-type': 'application/json' },
      payload: { addressId: aliceAddrId, idempotencyKey: idempKey, paymentMethod: 'ONLINE' },
    });
    expect(created.statusCode).toBe(200);
    const orderId = created.json().order.id as string;

    // Insert a legacy unused voucher with future expiresAt on an unpaid PENDING order
    const legacyCode = 'OFF7-VIS001';
    const legacyVoucher = await prisma.voucher.create({
      data: {
        code: legacyCode,
        userId: aliceUserId,
        sourceOrderId: orderId,
        amount: 700,
        currency: 'INR',
        expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      },
    });

    // 1. Unpaid PENDING order: hidden on GET detail AND idempotent replay
    const detailPending = await app.inject({
      method: 'GET',
      url: `/api/v1/orders/${orderId}`,
      headers: { cookie: aliceCookie },
    });
    expect(detailPending.statusCode).toBe(200);
    expect(detailPending.json().issuedVoucher).toBeUndefined();

    const replayPending = await app.inject({
      method: 'POST',
      url: '/api/v1/orders',
      headers: { cookie: aliceCookie, 'content-type': 'application/json' },
      payload: { addressId: aliceAddrId, idempotencyKey: idempKey, paymentMethod: 'ONLINE' },
    });
    expect(replayPending.statusCode).toBe(200);
    expect(replayPending.json().issuedVoucher).toBeUndefined();

    // 2. Cancelled order with unrevoked future expiresAt: hidden on detail and replay
    await prisma.order.update({ where: { id: orderId }, data: { status: 'CANCELLED' } });
    const detailCancelled = await app.inject({
      method: 'GET',
      url: `/api/v1/orders/${orderId}`,
      headers: { cookie: aliceCookie },
    });
    expect(detailCancelled.json().issuedVoucher).toBeUndefined();

    const replayCancelled = await app.inject({
      method: 'POST',
      url: '/api/v1/orders',
      headers: { cookie: aliceCookie, 'content-type': 'application/json' },
      payload: { addressId: aliceAddrId, idempotencyKey: idempKey, paymentMethod: 'ONLINE' },
    });
    expect(replayCancelled.json().issuedVoucher).toBeUndefined();

    // 3. Refunded order with unrevoked future expiresAt: hidden on detail
    await prisma.order.update({
      where: { id: orderId },
      data: { status: 'REFUNDED', paymentStatus: 'REFUNDED' },
    });
    const detailRefunded = await app.inject({
      method: 'GET',
      url: `/api/v1/orders/${orderId}`,
      headers: { cookie: aliceCookie },
    });
    expect(detailRefunded.json().issuedVoucher).toBeUndefined();

    // 4. Eligible PAYMENT_CONFIRMED order: exposed normally
    await prisma.order.update({
      where: { id: orderId },
      data: { status: 'PAYMENT_CONFIRMED', paymentStatus: 'SUCCESS' },
    });
    const detailEligible = await app.inject({
      method: 'GET',
      url: `/api/v1/orders/${orderId}`,
      headers: { cookie: aliceCookie },
    });
    expect(detailEligible.json().issuedVoucher?.code).toBe(legacyCode);

    // 5. Already-redeemed voucher remains visible for historical record even if order later refunded
    await prisma.voucher.update({
      where: { id: legacyVoucher.id },
      data: { isUsed: true, usedAt: new Date() },
    });
    await prisma.order.update({
      where: { id: orderId },
      data: { status: 'REFUNDED', paymentStatus: 'REFUNDED' },
    });
    const detailUsed = await app.inject({
      method: 'GET',
      url: `/api/v1/orders/${orderId}`,
      headers: { cookie: aliceCookie },
    });
    expect(detailUsed.json().issuedVoucher?.code).toBe(legacyCode);
  });

  it('Option A: revokes entire unused voucher on partial or full refund, stays idempotent on repeated events, and never revokes redeemed vouchers', async () => {
    async function placeAndCaptureOnline(key: string, payId: string, eventId: string) {
      await app.inject({
        method: 'POST',
        url: '/api/v1/cart/items',
        headers: { cookie: aliceCookie, 'content-type': 'application/json' },
        payload: { variantId, quantity: 1 },
      });
      const ord = await app.inject({
        method: 'POST',
        url: '/api/v1/orders',
        headers: { cookie: aliceCookie, 'content-type': 'application/json' },
        payload: { addressId: aliceAddrId, idempotencyKey: key, paymentMethod: 'ONLINE' },
      });
      expect(ord.statusCode).toBe(200);
      const orderId = ord.json().order.id as string;

      const payInit = await app.inject({
        method: 'POST',
        url: `/api/v1/orders/${orderId}/payment`,
        headers: { cookie: aliceCookie },
      });
      expect(payInit.statusCode).toBe(200);
      const rzpOrderId = payInit.json().razorpayOrder.id as string;

      const payload = JSON.stringify({
        event: 'payment.captured',
        created_at: Math.floor(Date.now() / 1000),
        payload: {
          payment: {
            entity: {
              id: payId,
              order_id: rzpOrderId,
              amount: 10000,
              currency: 'INR',
              status: 'captured',
            },
          },
        },
      });
      const cap = await app.inject({
        method: 'POST',
        url: '/api/v1/webhooks/razorpay',
        headers: {
          'content-type': 'application/json',
          'x-razorpay-signature': fakeRazorpay.signWebhookPayload(payload),
          'x-razorpay-event-id': eventId,
        },
        payload,
      });
      expect(cap.statusCode).toBe(200);
      const voucher = await prisma.voucher.findUniqueOrThrow({ where: { sourceOrderId: orderId } });
      return { orderId, payId, voucher };
    }

    // --- Case 1: Partial refund (via admin API) revokes entire unused voucher ---
    const c1 = await placeAndCaptureOnline('optA-partial-1', 'pay_optA_1', 'evt_optA_cap_1');
    fakeRazorpay.nextRefundStatus = 'processed';
    const partialRef = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/orders/${c1.orderId}/refunds`,
      headers: { cookie: adminCookie, 'content-type': 'application/json' },
      payload: { idempotencyKey: 'optA-part-ref-1', amount: 2000, reason: 'Partial goodwill refund' },
    });
    expect(partialRef.statusCode).toBe(200);
    expect(partialRef.json().refund.status).toBe('SUCCESS');

    const v1After = await prisma.voucher.findUniqueOrThrow({ where: { id: c1.voucher.id } });
    expect(v1After.expiresAt.getTime()).toBe(0);
    expect(v1After.isUsed).toBe(false);

    // Order remains PAYMENT_CONFIRMED (partial refund), yet voucher is hidden & rejected everywhere
    const c1Order = await prisma.order.findUniqueOrThrow({ where: { id: c1.orderId } });
    expect(c1Order.status).toBe('PAYMENT_CONFIRMED');
    const c1Detail = await app.inject({
      method: 'GET',
      url: `/api/v1/orders/${c1.orderId}`,
      headers: { cookie: aliceCookie },
    });
    expect(c1Detail.json().issuedVoucher).toBeUndefined();
    const listAfterPartial = await app.inject({
      method: 'GET',
      url: '/api/v1/vouchers',
      headers: { cookie: aliceCookie },
    });
    expect(listAfterPartial.json().items.some((v: { code: string }) => v.code === c1.voucher.code)).toBe(
      false
    );
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/v1/vouchers/validate',
          headers: { cookie: aliceCookie, 'content-type': 'application/json' },
          payload: { code: c1.voucher.code },
        })
      ).statusCode
    ).toBe(409);

    // --- Case 2: Repeated partial refund & refund.processed webhook stay idempotent ---
    const pendingPart = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/orders/${c1.orderId}/refunds`,
      headers: { cookie: adminCookie, 'content-type': 'application/json' },
      payload: { idempotencyKey: 'optA-part-ref-2', amount: 1000, reason: 'Second partial refund' },
    });
    expect(pendingPart.statusCode).toBe(200);
    const secondRefundId = pendingPart.json().refund.id as string;

    const whBody = JSON.stringify({
      event: 'refund.processed',
      created_at: Math.floor(Date.now() / 1000),
      payload: {
        refund: {
          entity: {
            id: 'rfnd_optA_wh_2',
            payment_id: c1.payId,
            amount: 1000,
            currency: 'INR',
            status: 'processed',
            notes: { offhour_refund_id: secondRefundId },
          },
        },
      },
    });
    const wh1 = await app.inject({
      method: 'POST',
      url: '/api/v1/webhooks/razorpay',
      headers: {
        'content-type': 'application/json',
        'x-razorpay-signature': fakeRazorpay.signWebhookPayload(whBody),
        'x-razorpay-event-id': 'evt_optA_ref_2',
      },
      payload: whBody,
    });
    expect(wh1.statusCode).toBe(200);
    const whDup = await app.inject({
      method: 'POST',
      url: '/api/v1/webhooks/razorpay',
      headers: {
        'content-type': 'application/json',
        'x-razorpay-signature': fakeRazorpay.signWebhookPayload(whBody),
        'x-razorpay-event-id': 'evt_optA_ref_2',
      },
      payload: whBody,
    });
    expect(whDup.statusCode).toBe(200);
    expect(whDup.json().status).toBe('duplicate');
    expect((await prisma.voucher.findUniqueOrThrow({ where: { id: c1.voucher.id } })).expiresAt.getTime()).toBe(
      0
    );

    // --- Case 3: Partial refund via webhook also revokes unused voucher ---
    const c2 = await placeAndCaptureOnline('optA-wh-partial', 'pay_optA_2', 'evt_optA_cap_2');
    fakeRazorpay.nextRefundStatus = 'pending';
    const c2Pend = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/orders/${c2.orderId}/refunds`,
      headers: { cookie: adminCookie, 'content-type': 'application/json' },
      payload: { idempotencyKey: 'optA-wh-ref-1', amount: 2500, reason: 'Webhook partial refund' },
    });
    expect(c2Pend.statusCode).toBe(200);
    const c2Wh = JSON.stringify({
      event: 'refund.processed',
      created_at: Math.floor(Date.now() / 1000),
      payload: {
        refund: {
          entity: {
            id: c2Pend.json().refund.providerRefundId ?? 'rfnd_optA_c2_wh',
            payment_id: c2.payId,
            amount: 2500,
            currency: 'INR',
            status: 'processed',
            notes: { offhour_refund_id: c2Pend.json().refund.id as string },
          },
        },
      },
    });
    const c2WhRes = await app.inject({
      method: 'POST',
      url: '/api/v1/webhooks/razorpay',
      headers: {
        'content-type': 'application/json',
        'x-razorpay-signature': fakeRazorpay.signWebhookPayload(c2Wh),
        'x-razorpay-event-id': 'evt_optA_c2_ref',
      },
      payload: c2Wh,
    });
    expect(c2WhRes.statusCode).toBe(200);
    expect((await prisma.voucher.findUniqueOrThrow({ where: { id: c2.voucher.id } })).expiresAt.getTime()).toBe(
      0
    );

    // --- Case 4: Already-redeemed voucher is NEVER revoked on partial or full refund ---
    const c3 = await placeAndCaptureOnline('optA-redeemed', 'pay_optA_3', 'evt_optA_cap_3');
    const originalExpiryMs = c3.voucher.expiresAt.getTime();
    await prisma.voucher.update({
      where: { id: c3.voucher.id },
      data: { isUsed: true, usedAt: new Date() },
    });

    fakeRazorpay.nextRefundStatus = 'processed';
    const c3Partial = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/orders/${c3.orderId}/refunds`,
      headers: { cookie: adminCookie, 'content-type': 'application/json' },
      payload: { idempotencyKey: 'optA-red-part', amount: 3000, reason: 'Partial after redeem' },
    });
    expect(c3Partial.statusCode).toBe(200);
    const v3Mid = await prisma.voucher.findUniqueOrThrow({ where: { id: c3.voucher.id } });
    expect(v3Mid.isUsed).toBe(true);
    expect(v3Mid.expiresAt.getTime()).toBe(originalExpiryMs);

    fakeRazorpay.nextRefundStatus = 'processed';
    const c3Full = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/orders/${c3.orderId}/refunds`,
      headers: { cookie: adminCookie, 'content-type': 'application/json' },
      payload: { idempotencyKey: 'optA-red-full', amount: 7000, reason: 'Remainder full refund' },
    });
    expect(c3Full.statusCode).toBe(200);
    const v3End = await prisma.voucher.findUniqueOrThrow({ where: { id: c3.voucher.id } });
    expect(v3End.isUsed).toBe(true);
    expect(v3End.expiresAt.getTime()).toBe(originalExpiryMs);
    const c3Detail = await app.inject({
      method: 'GET',
      url: `/api/v1/orders/${c3.orderId}`,
      headers: { cookie: aliceCookie },
    });
    expect(c3Detail.json().issuedVoucher?.code).toBe(c3.voucher.code);
  });

  it('restores redeemed vouchers on cancel ONLY when the source order remains eligible', async () => {
    async function createOrderForSource(key: string, status: 'PAYMENT_CONFIRMED' | 'CANCELLED' | 'REFUNDED') {
      const ord = await prisma.order.create({
        data: {
          userId: aliceUserId,
          orderNumber: `OH-REST-${key}`,
          status,
          paymentStatus:
            status === 'REFUNDED' ? 'REFUNDED' : status === 'PAYMENT_CONFIRMED' ? 'SUCCESS' : 'PENDING',
          paymentMethod: 'ONLINE',
          subtotalAmount: 10000,
          discountAmount: 0,
          totalAmount: 10000,
          currency: 'INR',
          addressSnapshot: {
            recipientName: 'Alice COD',
            phone: '+919876543210',
            line1: '10 Atelier Way',
            line2: null,
            city: 'Mumbai',
            state: 'Maharashtra',
            postalCode: '400001',
            country: 'IN',
          },
          idempotencyKey: `rest-src-${key}`,
        },
      });
      return ord;
    }

    async function createOrderApplyingVoucher(key: string, voucherId: string, voucherCode: string) {
      await app.inject({
        method: 'POST',
        url: '/api/v1/cart/items',
        headers: { cookie: aliceCookie, 'content-type': 'application/json' },
        payload: { variantId, quantity: 1 },
      });
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/orders',
        headers: { cookie: aliceCookie, 'content-type': 'application/json' },
        payload: {
          addressId: aliceAddrId,
          idempotencyKey: `rest-use-${key}`,
          paymentMethod: 'COD',
          voucherCode,
        },
      });
      expect(res.statusCode).toBe(200);
      const orderId = res.json().order.id as string;
      const v = await prisma.voucher.findUniqueOrThrow({ where: { id: voucherId } });
      expect(v.isUsed).toBe(true);
      expect(v.usedOrderId).toBe(orderId);
      return orderId;
    }

    // 1. Eligible source order -> redeemed voucher IS restored on cancel
    const eligibleSrc = await createOrderForSource('ELIG1', 'PAYMENT_CONFIRMED');
    const eligibleVoucher = await prisma.voucher.create({
      data: {
        code: 'OFF7-ELIG01',
        userId: aliceUserId,
        sourceOrderId: eligibleSrc.id,
        amount: 700,
        currency: 'INR',
        expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      },
    });
    const orderUsingEligible = await createOrderApplyingVoucher(
      'ELIG1',
      eligibleVoucher.id,
      eligibleVoucher.code
    );
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/v1/orders/${orderUsingEligible}/cancel`,
          headers: { cookie: aliceCookie, 'content-type': 'application/json' },
          payload: { reason: 'Cancel unpaid order' },
        })
      ).statusCode
    ).toBe(200);
    const restored = await prisma.voucher.findUniqueOrThrow({ where: { id: eligibleVoucher.id } });
    expect(restored.isUsed).toBe(false);
    expect(restored.usedAt).toBeNull();
    expect(restored.usedOrderId).toBeNull();

    // 2. Source order becomes REFUNDED while voucher is used on another order -> NOT restored, revoked!
    const refSrc = await createOrderForSource('REF1', 'PAYMENT_CONFIRMED');
    const refVoucher = await prisma.voucher.create({
      data: {
        code: 'OFF7-REF001',
        userId: aliceUserId,
        sourceOrderId: refSrc.id,
        amount: 700,
        currency: 'INR',
        expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      },
    });
    const orderUsingRef = await createOrderApplyingVoucher('REF1', refVoucher.id, refVoucher.code);
    await prisma.order.update({
      where: { id: refSrc.id },
      data: { status: 'REFUNDED', paymentStatus: 'REFUNDED' },
    });
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/v1/orders/${orderUsingRef}/cancel`,
          headers: { cookie: aliceCookie, 'content-type': 'application/json' },
          payload: { reason: 'Cancel order' },
        })
      ).statusCode
    ).toBe(200);
    const afterRefCancel = await prisma.voucher.findUniqueOrThrow({ where: { id: refVoucher.id } });
    expect(afterRefCancel.isUsed).toBe(true);
    expect(afterRefCancel.expiresAt.getTime()).toBe(0);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/v1/vouchers/validate',
          headers: { cookie: aliceCookie, 'content-type': 'application/json' },
          payload: { code: refVoucher.code },
        })
      ).statusCode
    ).toBe(409);

    // 3. Source order becomes CANCELLED while voucher is used on another order -> NOT restored, revoked!
    const canSrc = await createOrderForSource('CAN1', 'PAYMENT_CONFIRMED');
    const canVoucher = await prisma.voucher.create({
      data: {
        code: 'OFF7-CAN001',
        userId: aliceUserId,
        sourceOrderId: canSrc.id,
        amount: 700,
        currency: 'INR',
        expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      },
    });
    const orderUsingCan = await createOrderApplyingVoucher('CAN1', canVoucher.id, canVoucher.code);
    await prisma.order.update({
      where: { id: canSrc.id },
      data: { status: 'CANCELLED', paymentStatus: 'PENDING' },
    });
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/v1/orders/${orderUsingCan}/cancel`,
          headers: { cookie: aliceCookie, 'content-type': 'application/json' },
          payload: { reason: 'Cancel order' },
        })
      ).statusCode
    ).toBe(200);
    const afterCanCancel = await prisma.voucher.findUniqueOrThrow({ where: { id: canVoucher.id } });
    expect(afterCanCancel.isUsed).toBe(true);
    expect(afterCanCancel.expiresAt.getTime()).toBe(0);
  });
});
