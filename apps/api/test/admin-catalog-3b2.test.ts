import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { buildApp } from '../src/index.js';
import { resetEnvCache } from '../src/lib/env.js';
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

describe('Backend Milestone 3B.2 — Admin Catalog, Inventory & Operations', () => {
  let app!: Awaited<ReturnType<typeof buildApp>>;
  let fakeRazorpay!: FakeRazorpayClient;

  let adminCookie = '';
  let custCookie = '';
  let custAddressId = '';

  beforeAll(async () => {
    await cleanupTestDb();
    fakeRazorpay = new FakeRazorpayClient();
    app = buildApp({ razorpayClient: fakeRazorpay });
    await app.ready();

    const admin = await signUp(app, 'cat3b2-admin@offhour.test', 'Admin Cat', true);
    const cust = await signUp(app, 'cat3b2-cust@offhour.test', 'Cust Cat', false);
    adminCookie = admin.cookie;
    custCookie = cust.cookie;

    const addr = await prisma.address.create({
      data: {
        userId: cust.userId,
        recipientName: 'Cust Cat',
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

  beforeEach(() => {
    fakeRazorpay.reset();
  });

  afterAll(async () => {
    await app.close();
    await cleanupTestDb();
  });

  it('enforces ADMIN RBAC across catalog and inventory endpoints', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/v1/admin/categories' })).statusCode).toBe(401);
    expect(
      (await app.inject({ method: 'GET', url: '/api/v1/admin/categories', headers: { cookie: custCookie } }))
        .statusCode
    ).toBe(403);
    expect(
      (await app.inject({ method: 'GET', url: '/api/v1/admin/products', headers: { cookie: custCookie } }))
        .statusCode
    ).toBe(403);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/v1/admin/categories',
          headers: { cookie: custCookie, 'content-type': 'application/json' },
          payload: { slug: 'unauth-cat', name: 'Nope' },
        })
      ).statusCode
    ).toBe(403);
  });

  it('supports Category CRUD, duplicate slug 409, and prevents deleting category with products', async () => {
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/categories',
      headers: { cookie: adminCookie, 'content-type': 'application/json' },
      payload: { slug: 'tailoring-3b2', name: 'Tailoring' },
    });
    expect(createRes.statusCode).toBe(201);
    const catId = createRes.json().category.id as string;

    // Duplicate slug -> 409
    const dupRes = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/categories',
      headers: { cookie: adminCookie, 'content-type': 'application/json' },
      payload: { slug: 'tailoring-3b2', name: 'Tailoring Dup' },
    });
    expect(dupRes.statusCode).toBe(409);

    // Update name
    const patchRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/admin/categories/${catId}`,
      headers: { cookie: adminCookie, 'content-type': 'application/json' },
      payload: { name: 'Atelier Tailoring' },
    });
    expect(patchRes.statusCode).toBe(200);
    expect(patchRes.json().category.name).toBe('Atelier Tailoring');

    // Add a product referencing this category -> delete must return 409
    const prodRes = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/products',
      headers: { cookie: adminCookie, 'content-type': 'application/json' },
      payload: {
        slug: 'atelier-blazer-3b2',
        name: 'Atelier Blazer',
        price: 1200000,
        currency: 'INR',
        categoryId: catId,
      },
    });
    expect(prodRes.statusCode).toBe(201);
    const blockedDel = await app.inject({
      method: 'DELETE',
      url: `/api/v1/admin/categories/${catId}`,
      headers: { cookie: adminCookie },
    });
    expect(blockedDel.statusCode).toBe(409);

    // Delete empty category -> 204
    const emptyCat = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/categories',
      headers: { cookie: adminCookie, 'content-type': 'application/json' },
      payload: { slug: 'empty-3b2', name: 'Empty' },
    });
    expect(
      (
        await app.inject({
          method: 'DELETE',
          url: `/api/v1/admin/categories/${emptyCat.json().category.id}`,
          headers: { cookie: adminCookie },
        })
      ).statusCode
    ).toBe(204);
  });

  it('supports Product/Variant CRUD, soft-deactivation, and blocks deactivated variants from storefront & cart', async () => {
    const cat = await prisma.category.create({ data: { slug: 'knitwear-3b2', name: 'Knitwear' } });

    const prodRes = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/products',
      headers: { cookie: adminCookie, 'content-type': 'application/json' },
      payload: {
        slug: 'merino-knit-3b2',
        name: 'Merino Knit',
        price: 450000,
        categoryId: cat.id,
      },
    });
    expect(prodRes.statusCode).toBe(201);
    const productId = prodRes.json().product.id as string;

    // Create two variants (initial stock logged as INITIAL_STOCK adjustment)
    const v1Res = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/products/${productId}/variants`,
      headers: { cookie: adminCookie, 'content-type': 'application/json' },
      payload: { sku: 'MER-3B2-S', size: 'S', color: 'Obsidian', stock: 5, priceAdj: 0 },
    });
    expect(v1Res.statusCode).toBe(201);
    const v1Id = v1Res.json().variant.id as string;

    const v2Res = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/products/${productId}/variants`,
      headers: { cookie: adminCookie, 'content-type': 'application/json' },
      payload: { sku: 'MER-3B2-L', size: 'L', color: 'Alabaster', stock: 3, priceAdj: 20000 },
    });
    expect(v2Res.statusCode).toBe(201);
    const v2Id = v2Res.json().variant.id as string;

    // Duplicate SKU -> 409
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/v1/admin/products/${productId}/variants`,
          headers: { cookie: adminCookie, 'content-type': 'application/json' },
          payload: { sku: 'MER-3B2-S', size: 'M', color: 'Black', stock: 1 },
        })
      ).statusCode
    ).toBe(409);

    // Check INITIAL_STOCK adjustment record
    const initAdj = await app.inject({
      method: 'GET',
      url: `/api/v1/admin/variants/${v1Id}/adjustments`,
      headers: { cookie: adminCookie },
    });
    expect(initAdj.statusCode).toBe(200);
    expect(initAdj.json().items).toHaveLength(1);
    expect(initAdj.json().items[0].reason).toBe('INITIAL_STOCK');
    expect(initAdj.json().items[0].newStock).toBe(5);

    // Soft-deactivate v2 -> hidden from public product detail, blocked from cart add
    const deactRes = await app.inject({
      method: 'DELETE',
      url: `/api/v1/admin/variants/${v2Id}`,
      headers: { cookie: adminCookie },
    });
    expect(deactRes.statusCode).toBe(200);
    expect(deactRes.json().variant.isActive).toBe(false);

    const pubProd = await app.inject({ method: 'GET', url: '/api/v1/products/merino-knit-3b2' });
    expect(pubProd.statusCode).toBe(200);
    expect(pubProd.json().product.variants.map((v: { id: string }) => v.id)).toEqual([v1Id]);

    const cartAdd = await app.inject({
      method: 'POST',
      url: '/api/v1/cart/items',
      headers: { cookie: custCookie, 'content-type': 'application/json' },
      payload: { variantId: v2Id, quantity: 1 },
    });
    expect(cartAdd.statusCode).toBe(400);

    // Soft-deactivate product -> still visible in admin listing, hidden from public
    const softDelProd = await app.inject({
      method: 'DELETE',
      url: `/api/v1/admin/products/${productId}`,
      headers: { cookie: adminCookie },
    });
    expect(softDelProd.statusCode).toBe(200);
    expect(softDelProd.json().product.isActive).toBe(false);
    expect((await app.inject({ method: 'GET', url: '/api/v1/products/merino-knit-3b2' })).statusCode).toBe(404);
    const adminDetail = await app.inject({
      method: 'GET',
      url: `/api/v1/admin/products/${productId}`,
      headers: { cookie: adminCookie },
    });
    expect(adminDetail.statusCode).toBe(200);
    expect(adminDetail.json().product.isActive).toBe(false);
  });

  it('performs atomic stock adjustments, blocks falling below active reservations, and serializes concurrency', async () => {
    const cat = await prisma.category.create({ data: { slug: 'shirts-3b2', name: 'Shirts' } });
    const prod = await prisma.product.create({
      data: { slug: 'poplin-3b2', name: 'Poplin Shirt', price: 300000, categoryId: cat.id, isActive: true },
    });
    const variant = await prisma.productVariant.create({
      data: { sku: 'POP-3B2-M', size: 'M', color: 'White', stock: 5, productId: prod.id },
    });

    // Customer reserves 3 units
    await app.inject({ method: 'DELETE', url: '/api/v1/cart', headers: { cookie: custCookie } });
    await app.inject({
      method: 'POST',
      url: '/api/v1/cart/items',
      headers: { cookie: custCookie, 'content-type': 'application/json' },
      payload: { variantId: variant.id, quantity: 3 },
    });
    const orderRes = await app.inject({
      method: 'POST',
      url: '/api/v1/orders',
      headers: { cookie: custCookie, 'content-type': 'application/json' },
      payload: { addressId: custAddressId, idempotencyKey: 'adj-floor-chk' },
    });
    expect(orderRes.statusCode).toBe(200);

    // Reducing by -3 (5 -> 2) violates activeReserved (3) -> 409
    const belowRes = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/variants/${variant.id}/adjust-stock`,
      headers: { cookie: adminCookie, 'content-type': 'application/json' },
      payload: { delta: -3, reason: 'DAMAGE', note: 'Water damage' },
    });
    expect(belowRes.statusCode).toBe(409);
    expect(belowRes.json().error.details.activeReserved).toBe(3);

    // Reducing by -6 (below 0) -> 409
    const negRes = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/variants/${variant.id}/adjust-stock`,
      headers: { cookie: adminCookie, 'content-type': 'application/json' },
      payload: { delta: -6, reason: 'DAMAGE' },
    });
    expect(negRes.statusCode).toBe(409);

    // Concurrent +2 and +3 adjustments -> exact final stock = 10 with 2 audit rows
    const [a1, a2] = await Promise.all([
      app.inject({
        method: 'POST',
        url: `/api/v1/admin/variants/${variant.id}/adjust-stock`,
        headers: { cookie: adminCookie, 'content-type': 'application/json' },
        payload: { delta: 2, reason: 'RETURN', note: 'Batch 1' },
      }),
      app.inject({
        method: 'POST',
        url: `/api/v1/admin/variants/${variant.id}/adjust-stock`,
        headers: { cookie: adminCookie, 'content-type': 'application/json' },
        payload: { delta: 3, reason: 'MANUAL_ADJUSTMENT', note: 'Batch 2' },
      }),
    ]);
    expect(a1.statusCode).toBe(200);
    expect(a2.statusCode).toBe(200);

    const dbVariant = await prisma.productVariant.findUniqueOrThrow({ where: { id: variant.id } });
    expect(dbVariant.stock).toBe(10);

    const adjs = await prisma.inventoryAdjustment.findMany({ where: { variantId: variant.id } });
    expect(adjs).toHaveLength(2);
    expect(adjs.reduce((sum, a) => sum + a.delta, 0)).toBe(5);
  });

  it('explicitly and idempotently restocks consumed inventory on confirmed refunds and updates admin overview', async () => {
    const cat = await prisma.category.create({ data: { slug: 'denim-3b2', name: 'Denim' } });
    const prod = await prisma.product.create({
      data: { slug: 'selvedge-3b2', name: 'Selvedge Denim', price: 650000, categoryId: cat.id, isActive: true },
    });
    const variant = await prisma.productVariant.create({
      data: { sku: 'SLV-3B2-32', size: '32', color: 'Indigo', stock: 4, productId: prod.id },
    });

    await app.inject({ method: 'DELETE', url: '/api/v1/cart', headers: { cookie: custCookie } });
    await app.inject({
      method: 'POST',
      url: '/api/v1/cart/items',
      headers: { cookie: custCookie, 'content-type': 'application/json' },
      payload: { variantId: variant.id, quantity: 2 },
    });
    const orderRes = await app.inject({
      method: 'POST',
      url: '/api/v1/orders',
      headers: { cookie: custCookie, 'content-type': 'application/json' },
      payload: { addressId: custAddressId, idempotencyKey: 'restock-chk-3b2' },
    });
    const orderId = orderRes.json().order.id as string;
    const totalAmount = orderRes.json().order.totalAmount as number;

    const payInit = await app.inject({
      method: 'POST',
      url: `/api/v1/orders/${orderId}/payment`,
      headers: { cookie: custCookie },
    });
    const rzpOrderId = payInit.json().razorpayOrder.id as string;
    const paymentId = payInit.json().payment.id as string;

    // Capture webhook consumes 2 units (stock 4 -> 2)
    const capBody = JSON.stringify({
      event: 'payment.captured',
      created_at: Math.floor(Date.now() / 1000),
      payload: {
        payment: {
          entity: {
            id: 'pay_restock_3b2',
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
        'x-razorpay-signature': fakeRazorpay.signWebhookPayload(capBody),
        'x-razorpay-event-id': 'evt_restock_cap_3b2',
      },
      payload: capBody,
    });
    expect(capRes.statusCode).toBe(200);
    expect((await prisma.productVariant.findUniqueOrThrow({ where: { id: variant.id } })).stock).toBe(2);

    // PENDING refund cannot be restocked -> 409
    const pendingRefund = await prisma.refund.create({
      data: {
        paymentId,
        idempotencyKey: 'restock-ref-3b2',
        requestFingerprint: 'fp-restock-3b2',
        amount: totalAmount,
        status: 'PENDING',
      },
    });
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/v1/admin/refunds/${pendingRefund.id}/restock`,
          headers: { cookie: adminCookie },
        })
      ).statusCode
    ).toBe(409);

    // Confirm refund -> SUCCESS
    await prisma.refund.update({
      where: { id: pendingRefund.id },
      data: { status: 'SUCCESS', providerRefundId: 'rfnd_restock_3b2' },
    });
    await prisma.payment.update({ where: { id: paymentId }, data: { status: 'REFUNDED' } });
    await prisma.order.update({ where: { id: orderId }, data: { status: 'REFUNDED', paymentStatus: 'REFUNDED' } });

    // Concurrent restock calls -> stock restored ONCE (2 -> 4)
    const [rs1, rs2] = await Promise.all([
      app.inject({
        method: 'POST',
        url: `/api/v1/admin/refunds/${pendingRefund.id}/restock`,
        headers: { cookie: adminCookie, 'content-type': 'application/json' },
        payload: { note: 'Returned unworn' },
      }),
      app.inject({
        method: 'POST',
        url: `/api/v1/admin/refunds/${pendingRefund.id}/restock`,
        headers: { cookie: adminCookie, 'content-type': 'application/json' },
        payload: { note: 'Returned unworn' },
      }),
    ]);
    expect(rs1.statusCode).toBe(200);
    expect(rs2.statusCode).toBe(200);
    expect([rs1.json().replayed, rs2.json().replayed].sort()).toEqual([false, true]);
    expect((await prisma.productVariant.findUniqueOrThrow({ where: { id: variant.id } })).stock).toBe(4);

    const restockEvents = await prisma.orderEvent.findMany({
      where: { orderId, eventType: 'REFUND_RESTOCKED' },
    });
    expect(restockEvents).toHaveLength(1);

    // Create an OPEN reconciliation and verify accurate /api/v1/admin/overview aggregates
    await prisma.paymentReconciliation.create({
      data: {
        orderId,
        paymentId,
        amount: totalAmount,
        reason: 'LATE_CAPTURE_ON_CANCELLED_ORDER',
        status: 'OPEN',
      },
    });

    const overviewRes = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/overview',
      headers: { cookie: adminCookie },
    });
    expect(overviewRes.statusCode).toBe(200);
    const ov = overviewRes.json();
    expect(ov.orders.total).toBeGreaterThanOrEqual(1);
    expect(ov.orders.byStatus.REFUNDED).toBeGreaterThanOrEqual(1);
    expect(ov.reconciliations.open).toBeGreaterThanOrEqual(1);
    expect(ov.refunds.confirmedCount).toBeGreaterThanOrEqual(1);
    expect(ov.refunds.confirmedTotalPaise).toBeGreaterThanOrEqual(totalAmount);
  });
});
