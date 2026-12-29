import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/index.js';
import { resetEnvCache } from '../src/lib/env.js';
import {
  EmailNotificationProvider,
  renderOrderNotificationEmail,
} from '../src/lib/email-notifications.js';
import { dispatchNotifications } from '../src/lib/jobs.js';
import { REDACT_PATHS } from '../src/lib/logger.js';
import { escapeCsvCell } from '../src/routes/admin-operations.js';
import { cleanupTestDb, prisma } from './setup.js';

function cookieHeader(headers: Record<string, string | string[] | number | undefined>): string {
  const raw = headers['set-cookie'];
  const list = !raw ? [] : Array.isArray(raw) ? raw : [String(raw)];
  return list.map((c) => c.split(';')[0]).join('; ');
}

async function signUp(
  app: Awaited<ReturnType<typeof buildApp>>,
  email: string,
  name: string,
  role: 'CUSTOMER' | 'ADMIN' = 'CUSTOMER',
  emailVerified = false
) {
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/sign-up/email',
    headers: { origin: 'http://localhost:3000', 'content-type': 'application/json' },
    payload: { email, password: 'StrongPassword!123', name },
  });
  expect(res.statusCode).toBe(200);
  const userId = res.json().user.id as string;
  if (role !== 'CUSTOMER' || emailVerified) {
    await prisma.user.update({ where: { id: userId }, data: { role, emailVerified } });
  }
  return { cookie: cookieHeader(res.headers), userId };
}

describe('Admin Operations (Inbox, Newsletter, Notifications) & Real Email Provider', () => {
  const ownerEmail = 'ops-owner@offhour.test';
  const prevOwner = process.env.ADMIN_OWNER_EMAIL;
  const prevBrevoKey = process.env.BREVO_API_KEY;
  const prevBrevoFrom = process.env.BREVO_FROM_EMAIL;
  const prevResendKey = process.env.RESEND_API_KEY;
  const prevEmailFrom = process.env.EMAIL_FROM;
  const prevCronSecret = process.env.INTERNAL_CRON_SECRET;

  let app!: Awaited<ReturnType<typeof buildApp>>;
  let ownerCookie = '';
  let customerCookie = '';
  let fakeAdminCookie = '';

  beforeAll(async () => {
    await cleanupTestDb();
    process.env.ADMIN_OWNER_EMAIL = ownerEmail;
    resetEnvCache();
    app = buildApp();
    await app.ready();

    ownerCookie = (await signUp(app, ownerEmail, 'Ops Owner', 'ADMIN', true)).cookie;
    customerCookie = (await signUp(app, 'ops-cust@offhour.test', 'Ops Customer')).cookie;
    fakeAdminCookie = (await signUp(app, 'ops-fakeadmin@offhour.test', 'Fake Admin', 'ADMIN', true))
      .cookie;
  });

  beforeEach(async () => {
    await prisma.contactMessage.deleteMany();
    await prisma.newsletterSubscriber.deleteMany();
    await prisma.notificationOutbox.deleteMany();
    delete process.env.BREVO_API_KEY;
    delete process.env.BREVO_FROM_EMAIL;
    delete process.env.RESEND_API_KEY;
    delete process.env.EMAIL_FROM;
    resetEnvCache();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await app.close();
    if (prevOwner === undefined) delete process.env.ADMIN_OWNER_EMAIL;
    else process.env.ADMIN_OWNER_EMAIL = prevOwner;
    if (prevBrevoKey === undefined) delete process.env.BREVO_API_KEY;
    else process.env.BREVO_API_KEY = prevBrevoKey;
    if (prevBrevoFrom === undefined) delete process.env.BREVO_FROM_EMAIL;
    else process.env.BREVO_FROM_EMAIL = prevBrevoFrom;
    if (prevResendKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = prevResendKey;
    if (prevEmailFrom === undefined) delete process.env.EMAIL_FROM;
    else process.env.EMAIL_FROM = prevEmailFrom;
    if (prevCronSecret === undefined) delete process.env.INTERNAL_CRON_SECRET;
    else process.env.INTERNAL_CRON_SECRET = prevCronSecret;
    resetEnvCache();
    await cleanupTestDb();
  });

  it('redacts email notification content and recipient fields in Pino REDACT_PATHS', () => {
    expect(REDACT_PATHS).toContain('htmlContent');
    expect(REDACT_PATHS).toContain('*.htmlContent');
    expect(REDACT_PATHS).toContain('resetUrl');
    expect(REDACT_PATHS).toContain('verificationUrl');
    expect(REDACT_PATHS).toContain('recipient');
    expect(REDACT_PATHS).toContain('*.recipient');
  });

  it('blocks unauthenticated (401), CUSTOMER (403), and non-owner ADMIN (403) across all operations endpoints', async () => {
    const fakeId = '11111111-1111-4111-8111-111111111111';
    const routes: Array<{ method: 'GET' | 'DELETE' | 'POST'; url: string }> = [
      { method: 'GET', url: '/api/v1/admin/contact-messages' },
      { method: 'GET', url: `/api/v1/admin/contact-messages/${fakeId}` },
      { method: 'DELETE', url: `/api/v1/admin/contact-messages/${fakeId}` },
      { method: 'GET', url: '/api/v1/admin/newsletter' },
      { method: 'GET', url: '/api/v1/admin/newsletter/export' },
      { method: 'DELETE', url: `/api/v1/admin/newsletter/${fakeId}` },
      { method: 'GET', url: '/api/v1/admin/notifications' },
      { method: 'POST', url: `/api/v1/admin/notifications/${fakeId}/retry` },
    ];

    for (const r of routes) {
      expect((await app.inject({ method: r.method, url: r.url })).statusCode).toBe(401);
      expect(
        (await app.inject({ method: r.method, url: r.url, headers: { cookie: customerCookie } }))
          .statusCode
      ).toBe(403);
      expect(
        (await app.inject({ method: r.method, url: r.url, headers: { cookie: fakeAdminCookie } }))
          .statusCode
      ).toBe(403);
    }
  });

  it('supports owner-only Contact Inbox list, search, detail, and delete', async () => {
    const m1 = await prisma.contactMessage.create({
      data: {
        name: 'Aarav Rao',
        email: 'aarav@offhour.test',
        subject: 'Custom sleeve alteration',
        message: 'Can I request a 1cm sleeve shortening?',
      },
    });
    await prisma.contactMessage.create({
      data: {
        name: 'Meera Nair',
        email: 'meera@offhour.test',
        subject: 'Bulk order inquiry',
        message: 'Interested in 5 oxford shirts.',
      },
    });

    const listAll = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/contact-messages?page=1&pageSize=10',
      headers: { cookie: ownerCookie },
    });
    expect(listAll.statusCode).toBe(200);
    expect(listAll.json().total).toBe(2);

    const search = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/contact-messages?search=alteration',
      headers: { cookie: ownerCookie },
    });
    expect(search.statusCode).toBe(200);
    expect(search.json().total).toBe(1);
    expect(search.json().items[0].id).toBe(m1.id);

    const detail = await app.inject({
      method: 'GET',
      url: `/api/v1/admin/contact-messages/${m1.id}`,
      headers: { cookie: ownerCookie },
    });
    expect(detail.statusCode).toBe(200);
    expect(detail.json().item.subject).toBe('Custom sleeve alteration');

    const badId = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/contact-messages/not-a-uuid',
      headers: { cookie: ownerCookie },
    });
    expect(badId.statusCode).toBe(400);

    const del = await app.inject({
      method: 'DELETE',
      url: `/api/v1/admin/contact-messages/${m1.id}`,
      headers: { cookie: ownerCookie },
    });
    expect(del.statusCode).toBe(204);

    const missing = await app.inject({
      method: 'DELETE',
      url: `/api/v1/admin/contact-messages/${m1.id}`,
      headers: { cookie: ownerCookie },
    });
    expect(missing.statusCode).toBe(404);
  });

  it('manages newsletter subscribers, neutralizes CSV formula injection, and allows unsubscribe', async () => {
    expect(escapeCsvCell('=CMD|"/c calc"!A0')).toBe('"\'=CMD|""/c calc""!A0"');
    expect(escapeCsvCell('+1234')).toBe('"\'+1234"');
    expect(escapeCsvCell('safe@offhour.test')).toBe('"safe@offhour.test"');

    const s1 = await prisma.newsletterSubscriber.create({ data: { email: 'vip@offhour.test' } });
    await prisma.newsletterSubscriber.create({ data: { email: '=evil@offhour.test' } });

    const list = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/newsletter?search=vip',
      headers: { cookie: ownerCookie },
    });
    expect(list.statusCode).toBe(200);
    expect(list.json().total).toBe(1);
    expect(list.json().items[0].status).toBe('SUBSCRIBED');

    const csv = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/newsletter/export',
      headers: { cookie: ownerCookie },
    });
    expect(csv.statusCode).toBe(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.headers['x-content-type-options']).toBe('nosniff');
    expect(csv.headers['cache-control']).toBe('no-store');
    expect(csv.body).toContain('"\'=evil@offhour.test"');
    expect(csv.body).toContain('"vip@offhour.test"');

    const unsub = await app.inject({
      method: 'DELETE',
      url: `/api/v1/admin/newsletter/${s1.id}`,
      headers: { cookie: ownerCookie },
    });
    expect(unsub.statusCode).toBe(204);
    expect(await prisma.newsletterSubscriber.count()).toBe(1);
  });

  it('enforces safe HTML escaping, never marks SENT on failure/unconfigured, and delivers strictly on provider success', async () => {
    const rendered = renderOrderNotificationEmail({
      id: 'n1',
      dedupeKey: 'k1',
      type: 'ORDER_FULFILLED',
      channel: 'EMAIL',
      recipient: 'buyer@offhour.test',
      payload: {
        orderNumber: '<script>alert(1)</script>',
        carrier: 'BlueDart',
        trackingNumber: 'BD123',
        trackingUrl: 'javascript:alert(1)',
      },
    });
    expect(rendered.html).not.toContain('<script>');
    expect(rendered.html).toContain('&lt;script&gt;');
    expect(rendered.html).not.toContain('javascript:');

    // Unconfigured provider -> MUST NOT mark SENT
    const row = await prisma.notificationOutbox.create({
      data: {
        dedupeKey: 'ops-unconfigured-1',
        type: 'ORDER_CREATED',
        recipient: 'buyer@offhour.test',
        payload: { orderNumber: 'OH-UNCONF', totalAmount: 10000, paymentMethod: 'ONLINE' },
        maxRetries: 3,
      },
    });

    const unconfProvider = new EmailNotificationProvider(async () => ({
      sent: false,
      provider: 'unconfigured',
    }));
    const r1 = await dispatchNotifications({ provider: unconfProvider, backoffBaseMs: 10 });
    expect(r1.sent).toBe(0);
    expect(r1.retried).toBe(1);
    expect((await prisma.notificationOutbox.findUniqueOrThrow({ where: { id: row.id } })).status).toBe(
      'PENDING'
    );

    // Unsupported SMS channel -> MUST NOT mark SENT
    const smsRow = await prisma.notificationOutbox.create({
      data: {
        dedupeKey: 'ops-sms-unsupported',
        type: 'ORDER_CREATED',
        channel: 'SMS',
        recipient: '+919876543210',
        payload: { orderNumber: 'OH-SMS' },
        maxRetries: 1,
      },
    });
    const okSender = vi.fn(async () => ({
      sent: true,
      provider: 'brevo' as const,
      providerMessageId: 'brevo-msg-123',
    }));
    const emailProvider = new EmailNotificationProvider(okSender);
    await prisma.notificationOutbox.update({
      where: { id: row.id },
      data: { nextAttemptAt: new Date(Date.now() - 1000) },
    });

    const r2 = await dispatchNotifications({ provider: emailProvider, backoffBaseMs: 10 });
    expect(r2.sent).toBe(1);
    expect(r2.failed).toBe(1);
    expect(okSender).toHaveBeenCalledTimes(1);

    const sentEmail = await prisma.notificationOutbox.findUniqueOrThrow({ where: { id: row.id } });
    expect(sentEmail.status).toBe('SENT');
    expect(sentEmail.sentAt).not.toBeNull();
    const failedSms = await prisma.notificationOutbox.findUniqueOrThrow({ where: { id: smsRow.id } });
    expect(failedSms.status).toBe('FAILED');

    // Admin notifications list + manual retry on FAILED row
    const listRes = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/notifications',
      headers: { cookie: ownerCookie },
    });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json().summary.sent).toBe(1);
    expect(listRes.json().summary.failed).toBe(1);
    expect(listRes.json().summary.providerConfigured).toBe(false);

    // Cannot retry SENT row (409)
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/v1/admin/notifications/${row.id}/retry`,
          headers: { cookie: ownerCookie },
        })
      ).statusCode
    ).toBe(409);

    // Can retry FAILED row -> resets cleanly to PENDING (never faked SENT)
    const retryRes = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/notifications/${smsRow.id}/retry`,
      headers: { cookie: ownerCookie },
    });
    expect(retryRes.statusCode).toBe(200);
    expect(retryRes.json().notification.status).toBe('PENDING');

    // Already-retried row (now PENDING) returns 409
    const repeatRetry = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/notifications/${smsRow.id}/retry`,
      headers: { cookie: ownerCookie },
    });
    expect(repeatRetry.statusCode).toBe(409);

    // Non-existent ID still returns 404
    const missingRetry = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/notifications/22222222-2222-4222-8222-222222222222/retry',
      headers: { cookie: ownerCookie },
    });
    expect(missingRetry.statusCode).toBe(404);
  });

  it('allows strictly one concurrent retry request to claim a FAILED notification', async () => {
    const failedRow = await prisma.notificationOutbox.create({
      data: {
        dedupeKey: 'ops-concurrent-retry-1',
        type: 'PAYMENT_CONFIRMED',
        recipient: 'race@offhour.test',
        payload: { orderNumber: 'OH-RACE' },
        status: 'FAILED',
        retryCount: 5,
        maxRetries: 5,
        lastError: 'Temporary failure',
      },
    });

    const responses = await Promise.all(
      Array.from({ length: 5 }, () =>
        app.inject({
          method: 'POST',
          url: `/api/v1/admin/notifications/${failedRow.id}/retry`,
          headers: { cookie: ownerCookie },
        })
      )
    );

    const statuses = responses.map((r) => r.statusCode).sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409, 409, 409, 409]);

    const after = await prisma.notificationOutbox.findUniqueOrThrow({ where: { id: failedRow.id } });
    expect(after.status).toBe('PENDING');
    expect(after.retryCount).toBe(0);
    expect(after.lastError).toBeNull();
  });

  it('skips notification_dispatch in internal cron route when unconfigured instead of faking SENT', async () => {
    const secret = 's'.repeat(40);
    process.env.INTERNAL_CRON_SECRET = secret;
    resetEnvCache();

    const pendingRow = await prisma.notificationOutbox.create({
      data: {
        dedupeKey: 'ops-cron-skip-1',
        type: 'PAYMENT_CONFIRMED',
        recipient: 'buyer@offhour.test',
        payload: { orderNumber: 'OH-CRON', amount: 50000 },
      },
    });

    const cronRes = await app.inject({
      method: 'POST',
      url: '/api/v1/internal/jobs/run',
      headers: { 'x-cron-secret': secret },
    });
    expect(cronRes.statusCode).toBe(200);
    expect(cronRes.json().jobs.notification_dispatch.status).toBe('skipped');

    const stillPending = await prisma.notificationOutbox.findUniqueOrThrow({
      where: { id: pendingRow.id },
    });
    expect(stillPending.status).toBe('PENDING');
    expect(stillPending.retryCount).toBe(0);
  });

  it('rate-limits public contact and newsletter endpoints to 10 req/min', async () => {
    const rlApp = buildApp({
      rateLimit: { enabled: true, windowMs: 60_000 },
    });
    await rlApp.ready();
    try {
      for (let i = 0; i < 10; i++) {
        const res = await rlApp.inject({
          method: 'POST',
          url: '/api/v1/newsletter',
          payload: { email: `rl-${i}@offhour.test` },
        });
        expect(res.statusCode).toBeLessThan(429);
      }
      const eleventh = await rlApp.inject({
        method: 'POST',
        url: '/api/v1/newsletter',
        payload: { email: 'rl-11@offhour.test' },
      });
      expect(eleventh.statusCode).toBe(429);
    } finally {
      await rlApp.close();
    }
  });
});
