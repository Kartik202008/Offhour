import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { PrismaClient } from '@prisma/client';
import { buildApp } from '../src/index.js';
import { resetEnvCache } from '../src/lib/env.js';

describe('Admin Product Image Manager API', () => {
  let app: FastifyInstance;
  let prisma: PrismaClient;
  let adminCookie = '';
  let customerCookie = '';
  let categoryId = '';
  let productId = '';
  let otherProductId = '';

  const suffix = `${Date.now()}`;
  const adminEmail = `img-admin-${suffix}@offhour.test`;
  const customerEmail = `img-cust-${suffix}@offhour.test`;
  const password = 'StrongPassword!123';

  async function signUp(email: string, name: string) {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-up/email',
      payload: { email, name, password },
    });
    expect(res.statusCode).toBe(200);
    const setCookie = res.headers['set-cookie'];
    const cookie = Array.isArray(setCookie)
      ? setCookie.map((c) => c.split(';')[0]).join('; ')
      : String(setCookie ?? '').split(';')[0];
    return { userId: (res.json() as { user: { id: string } }).user.id, cookie };
  }

  beforeAll(async () => {
    prisma = new PrismaClient();
    app = buildApp({ rateLimit: { enabled: false } });
    await app.ready();

    const admin = await signUp(adminEmail, 'Img Admin');
    await prisma.user.update({ where: { id: admin.userId }, data: { role: 'ADMIN', emailVerified: true } });
    process.env.ADMIN_OWNER_EMAIL = adminEmail;
    resetEnvCache();
    adminCookie = admin.cookie;

    const cust = await signUp(customerEmail, 'Img Customer');
    customerCookie = cust.cookie;

    const cat = await prisma.category.create({
      data: { slug: `img-cat-${suffix}`, name: 'Image Test Category' },
    });
    categoryId = cat.id;

    const prod = await prisma.product.create({
      data: {
        slug: `img-prod-${suffix}`,
        name: 'Image Test Garment',
        price: 450000,
        currency: 'INR',
        categoryId,
      },
    });
    productId = prod.id;

    const other = await prisma.product.create({
      data: {
        slug: `img-other-${suffix}`,
        name: 'Other Garment',
        price: 350000,
        currency: 'INR',
        categoryId,
      },
    });
    otherProductId = other.id;
  });

  afterAll(async () => {
    delete process.env.ADMIN_OWNER_EMAIL;
    resetEnvCache();
    await prisma.product.deleteMany({ where: { id: { in: [productId, otherProductId] } } });
    await prisma.category.deleteMany({ where: { id: categoryId } });
    await prisma.user.deleteMany({ where: { email: { in: [adminEmail, customerEmail] } } });
    await app.close();
    await prisma.$disconnect();
  });

  it('enforces 401 unauthenticated and 403 CUSTOMER across all image mutation endpoints', async () => {
    const fakeId = '00000000-0000-4000-8000-000000000000';
    const cases: Array<{ method: 'POST' | 'PATCH' | 'DELETE'; url: string; payload?: Record<string, unknown> }> = [
      { method: 'POST', url: `/api/v1/admin/products/${productId}/images`, payload: { url: '/images/cutouts/oxford-shirt.png' } },
      { method: 'PATCH', url: `/api/v1/admin/products/${productId}/images/${fakeId}`, payload: { alt: 'Test' } },
      { method: 'POST', url: `/api/v1/admin/products/${productId}/images/reorder`, payload: { imageIds: [fakeId] } },
      { method: 'DELETE', url: `/api/v1/admin/products/${productId}/images/${fakeId}` },
    ];
    for (const c of cases) {
      const unauth = await app.inject({ method: c.method, url: c.url, payload: c.payload });
      expect(unauth.statusCode).toBe(401);

      const forbidden = await app.inject({
        method: c.method,
        url: c.url,
        headers: { cookie: customerCookie },
        payload: c.payload,
      });
      expect(forbidden.statusCode).toBe(403);
    }
  });

  it('rejects unsafe image protocols and traversal paths', async () => {
    const unsafeUrls = [
      'javascript:alert(1)',
      'data:image/png;base64,abc',
      'http://insecure.example.com/a.jpg',
      '//evil.example.com/a.jpg',
      '/images/../secret.env',
      'https://user:pass@cdn.example.com/a.jpg',
      'ftp://cdn.example.com/a.jpg',
    ];
    for (const url of unsafeUrls) {
      const res = await app.inject({
        method: 'POST',
        url: `/api/v1/admin/products/${productId}/images`,
        headers: { cookie: adminCookie },
        payload: { url },
      });
      expect(res.statusCode, `Expected 400 for unsafe URL: ${url}`).toBe(400);
    }
  });

  it('adds, edits, prevents duplicates/cross-product edits, reorders, and removes images while maintaining primary invariant', async () => {
    // 1. Add primary image (position 0)
    const add1 = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/products/${productId}/images`,
      headers: { cookie: adminCookie },
      payload: { url: '/images/cutouts/oxford-shirt.png', alt: 'Primary cutout' },
    });
    expect(add1.statusCode).toBe(201);
    const img1 = (add1.json() as { image: { id: string; position: number } }).image;
    expect(img1.position).toBe(0);

    // 2. Reject duplicate URL
    const dup = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/products/${productId}/images`,
      headers: { cookie: adminCookie },
      payload: { url: '/images/cutouts/oxford-shirt.png' },
    });
    expect(dup.statusCode).toBe(409);

    // 3. Add second image (https) — preserves position 0 as primary
    const add2 = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/products/${productId}/images`,
      headers: { cookie: adminCookie },
      payload: { url: 'https://cdn.offhour.test/editorial-1.jpg', alt: 'Editorial' },
    });
    expect(add2.statusCode).toBe(201);
    const img2 = (add2.json() as { image: { id: string; position: number } }).image;
    expect(img2.position).toBe(1);

    // 4. Edit alt text
    const edit = await app.inject({
      method: 'PATCH',
      url: `/api/v1/admin/products/${productId}/images/${img2.id}`,
      headers: { cookie: adminCookie },
      payload: { alt: 'Editorial Updated' },
    });
    expect(edit.statusCode).toBe(200);
    expect((edit.json() as { image: { alt: string } }).image.alt).toBe('Editorial Updated');

    // 5. Block cross-product edit/delete (404)
    const cross = await app.inject({
      method: 'PATCH',
      url: `/api/v1/admin/products/${otherProductId}/images/${img2.id}`,
      headers: { cookie: adminCookie },
      payload: { alt: 'Hijack' },
    });
    expect(cross.statusCode).toBe(404);

    // 6. Reject partial reorder
    const badReorder = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/products/${productId}/images/reorder`,
      headers: { cookie: adminCookie },
      payload: { imageIds: [img2.id] },
    });
    expect(badReorder.statusCode).toBe(400);

    // 7. Reorder so img2 becomes primary (position 0)
    const reorder = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/products/${productId}/images/reorder`,
      headers: { cookie: adminCookie },
      payload: { imageIds: [img2.id, img1.id] },
    });
    expect(reorder.statusCode).toBe(200);
    const reordered = (reorder.json() as { images: Array<{ id: string; position: number }> }).images;
    expect(reordered.map((i) => i.id)).toEqual([img2.id, img1.id]);
    expect(reordered.map((i) => i.position)).toEqual([0, 1]);

    // 8. Delete primary image (img2) — img1 is promoted back to position 0
    const del = await app.inject({
      method: 'DELETE',
      url: `/api/v1/admin/products/${productId}/images/${img2.id}`,
      headers: { cookie: adminCookie },
    });
    expect(del.statusCode).toBe(200);
    const after = (del.json() as { deleted: boolean; images: Array<{ id: string; position: number }> });
    expect(after.deleted).toBe(true);
    expect(after.images.length).toBe(1);
    expect(after.images[0]?.id).toBe(img1.id);
    expect(after.images[0]?.position).toBe(0);
  });
});
