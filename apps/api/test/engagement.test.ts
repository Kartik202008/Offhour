import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp, db } from '../src/index.js';

describe('Engagement APIs (Reviews, Newsletter, Contact)', () => {
  const app = buildApp();
  const email = `eng-test-${Date.now()}@offhour.test`;
  const password = 'StrongPassword123!';
  let cookie = '';
  let userId = '';
  let productSlug = '';
  let productId = '';
  let categoryId = '';

  beforeAll(async () => {
    await app.ready();

    const cat = await db.category.create({
      data: {
        slug: `eng-cat-${Date.now()}`,
        name: 'Engagement Test Category',
      },
    });
    categoryId = cat.id;

    const prod = await db.product.create({
      data: {
        slug: `eng-prod-${Date.now()}`,
        name: 'Engagement Test Shirt',
        price: 499900,
        currency: 'INR',
        categoryId: cat.id,
        isActive: true,
      },
    });
    productSlug = prod.slug;
    productId = prod.id;

    const signupRes = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-up/email',
      payload: {
        name: 'Riya Sharma',
        email,
        password,
      },
    });
    expect(signupRes.statusCode).toBe(200);
    const setCookies = signupRes.headers['set-cookie'];
    cookie = (Array.isArray(setCookies) ? setCookies : [setCookies ?? ''])
      .map((c) => c.split(';')[0])
      .join('; ');

    const user = await db.user.findUnique({ where: { email } });
    expect(user).toBeTruthy();
    userId = user!.id;
  });

  afterAll(async () => {
    if (productId) {
      await db.productReview.deleteMany({ where: { productId } });
      await db.product.deleteMany({ where: { id: productId } });
    }
    if (categoryId) {
      await db.category.deleteMany({ where: { id: categoryId } });
    }
    if (userId) {
      await db.user.deleteMany({ where: { id: userId } });
    }
    await db.newsletterSubscriber.deleteMany({ where: { email: `news-${email}` } });
    await db.contactMessage.deleteMany({ where: { email: `contact-${email}` } });
    await app.close();
  });

  it('rejects unauthenticated review creation', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `/api/v1/products/${productSlug}/reviews`,
      payload: { rating: 5, comment: 'Excellent fabric and stitching.' },
    });
    expect(res.statusCode).toBe(401);
  });

  it('creates, updates, lists, and deletes a product review', async () => {
    const createRes = await app.inject({
      method: 'POST',
      url: `/api/v1/products/${productSlug}/reviews`,
      headers: { cookie },
      payload: { rating: 4, title: 'Great fit', comment: 'Loved the crisp linen texture.' },
    });
    expect(createRes.statusCode).toBe(200);
    const created = createRes.json().review;
    expect(created.rating).toBe(4);
    expect(created.isVerifiedPurchase).toBe(false);
    expect(created.authorName).toBe('Riya Sharma');

    // Update same user's review (upsert)
    const updateRes = await app.inject({
      method: 'POST',
      url: `/api/v1/products/${productSlug}/reviews`,
      headers: { cookie },
      payload: { rating: 5, title: 'Even better after wash', comment: 'Holds drape really well.' },
    });
    expect(updateRes.statusCode).toBe(200);
    expect(updateRes.json().review.id).toBe(created.id);
    expect(updateRes.json().review.rating).toBe(5);

    // Public list returns summary
    const listRes = await app.inject({
      method: 'GET',
      url: `/api/v1/products/${productSlug}/reviews`,
    });
    expect(listRes.statusCode).toBe(200);
    const listBody = listRes.json();
    expect(listBody.summary.totalReviews).toBe(1);
    expect(listBody.summary.averageRating).toBe(5);
    expect(listBody.items[0].email).toBeUndefined();

    // Owner deletes review
    const delRes = await app.inject({
      method: 'DELETE',
      url: `/api/v1/products/${productSlug}/reviews/${created.id}`,
      headers: { cookie },
    });
    expect(delRes.statusCode).toBe(204);
  });

  it('subscribes to newsletter idempotently', async () => {
    const subEmail = `news-${email}`;
    const first = await app.inject({
      method: 'POST',
      url: '/api/v1/newsletter',
      payload: { email: subEmail },
    });
    expect(first.statusCode).toBe(201);
    expect(first.json().alreadySubscribed).toBe(false);

    const second = await app.inject({
      method: 'POST',
      url: '/api/v1/newsletter',
      payload: { email: subEmail.toUpperCase() },
    });
    expect(second.statusCode).toBe(200);
    expect(second.json().alreadySubscribed).toBe(true);
  });

  it('persists a validated contact inquiry', async () => {
    const bad = await app.inject({
      method: 'POST',
      url: '/api/v1/contact',
      payload: { name: 'A', email: 'not-an-email', subject: 'Hi', message: 'Short' },
    });
    expect(bad.statusCode).toBe(400);

    const ok = await app.inject({
      method: 'POST',
      url: '/api/v1/contact',
      payload: {
        name: 'Riya Sharma',
        email: `contact-${email}`,
        subject: 'Sizing assistance for Oxford Shirt',
        message: 'Could you share the shoulder width measurement for size M?',
      },
    });
    expect(ok.statusCode).toBe(201);
    expect(ok.json().id).toBeTruthy();
  });
});
