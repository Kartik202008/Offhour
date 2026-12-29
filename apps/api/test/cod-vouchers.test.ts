import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { buildApp } from '../src/index.js';
import { resetEnvCache } from '../src/lib/env.js';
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

describe('Cash on Delivery (COD) & 7% Reward Vouchers', () => {
  let app!: Awaited<ReturnType<typeof buildApp>>;
  let adminCookie = '';
  let aliceCookie = '';
  let bobCookie = '';
  let aliceAddrId = '';
  let variantId = '';

  beforeAll(async () => {
    await cleanupTestDb();
    app = buildApp();
    await app.ready();

    const admin = await signUp(app, 'cod-admin@offhour.test', 'Admin COD', true);
    const alice = await signUp(app, 'cod-alice@offhour.test', 'Alice COD', false);
    const bob = await signUp(app, 'cod-bob@offhour.test', 'Bob COD', false);
    adminCookie = admin.cookie;
    aliceCookie = alice.cookie;
    bobCookie = bob.cookie;

    const cat = await prisma.category.create({ data: { slug: 'cod-cat', name: 'COD Cat' } });
    const prod = await prisma.product.create({
      data: { slug: 'cod-shirt', name: 'COD Oxford Shirt', price: 10000, currency: 'INR', categoryId: cat.id, isActive: true },
    });
    const v = await prisma.productVariant.create({
      data: { sku: 'COD-OXF-M', size: 'M', color: 'White', stock: 10, productId: prod.id },
    });
    variantId = v.id;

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

  it('creates COD order, issues 7% reward voucher, enforces ownership, redeems on next order, and allows admin fulfillment', async () => {
    // 1. Place first COD order (subtotal 10000 paise -> 7% voucher = 700 paise)
    await app.inject({
      method: 'POST',
      url: '/api/v1/cart/items',
      headers: { cookie: aliceCookie, 'content-type': 'application/json' },
      payload: { variantId, quantity: 1 },
    });

    const firstOrder = await app.inject({
      method: 'POST',
      url: '/api/v1/orders',
      headers: { cookie: aliceCookie, 'content-type': 'application/json' },
      payload: { addressId: aliceAddrId, idempotencyKey: 'cod-order-1', paymentMethod: 'COD' },
    });
    expect(firstOrder.statusCode).toBe(200);
    expect(firstOrder.json().order.paymentMethod).toBe('COD');
    expect(firstOrder.json().order.subtotalAmount).toBe(10000);
    expect(firstOrder.json().order.discountAmount).toBe(0);
    expect(firstOrder.json().order.totalAmount).toBe(10000);

    const voucher = firstOrder.json().issuedVoucher;
    expect(voucher).toBeTruthy();
    expect(voucher.code).toMatch(/^OFF7-/);
    expect(voucher.amount).toBe(700);
    expect(voucher.isUsed).toBe(false);

    // 2. Owner can see & validate voucher; another user cannot (404)
    const listRes = await app.inject({
      method: 'GET',
      url: '/api/v1/vouchers',
      headers: { cookie: aliceCookie },
    });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json().items).toHaveLength(1);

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

    // 3. Apply 7% voucher on second order (10000 - 700 = 9300 paise)
    await app.inject({
      method: 'POST',
      url: '/api/v1/cart/items',
      headers: { cookie: aliceCookie, 'content-type': 'application/json' },
      payload: { variantId, quantity: 1 },
    });

    const secondOrder = await app.inject({
      method: 'POST',
      url: '/api/v1/orders',
      headers: { cookie: aliceCookie, 'content-type': 'application/json' },
      payload: {
        addressId: aliceAddrId,
        idempotencyKey: 'cod-order-2',
        paymentMethod: 'COD',
        voucherCode: voucher.code,
      },
    });
    expect(secondOrder.statusCode).toBe(200);
    expect(secondOrder.json().order.subtotalAmount).toBe(10000);
    expect(secondOrder.json().order.discountAmount).toBe(700);
    expect(secondOrder.json().order.totalAmount).toBe(9300);
    expect(secondOrder.json().order.appliedVoucherCode).toBe(voucher.code);
    // Second order also earns a fresh 7% voucher
    expect(secondOrder.json().issuedVoucher.code).not.toBe(voucher.code);
    expect(secondOrder.json().issuedVoucher.amount).toBe(700);

    // 4. Re-validating used voucher returns 409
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

    // 5. Admin can fulfill a COD PENDING order directly
    const fulfill = await app.inject({
      method: 'PATCH',
      url: `/api/v1/admin/orders/${firstOrder.json().order.id}/fulfill`,
      headers: { cookie: adminCookie, 'content-type': 'application/json' },
      payload: { carrier: 'Delhivery', trackingNumber: 'DLV-COD-1' },
    });
    expect(fulfill.statusCode).toBe(200);
    expect(fulfill.json().order.status).toBe('FULFILLED');
  });
});
