import { Writable } from 'node:stream';
import { describe, it, expect, vi } from 'vitest';
import { buildApp, createGracefulShutdown } from '../src/index.js';
import { FakeRazorpayClient } from './helpers/fake-razorpay.js';

describe('Backend Phase 3B.4 — Production Security, Observability & Readiness', () => {
  it('sets Helmet security headers on responses', async () => {
    const app = buildApp();
    await app.ready();
    try {
      const res = await app.inject({ method: 'GET', url: '/health' });
      expect(res.statusCode).toBe(200);
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['x-frame-options']).toBe('SAMEORIGIN');
      expect(res.headers['cross-origin-resource-policy']).toBe('cross-origin');
      expect(res.headers['x-dns-prefetch-control']).toBe('off');
    } finally {
      await app.close();
    }
  });

  it('enforces configurable JSON body-size limit with 413', async () => {
    const app = buildApp({ bodyLimit: 1024 });
    await app.ready();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/sign-in/email',
        headers: { 'content-type': 'application/json' },
        payload: JSON.stringify({ data: 'x'.repeat(2048) }),
      });
      expect(res.statusCode).toBe(413);
    } finally {
      await app.close();
    }
  });

  it('applies per-route rate limiting while exempting /health, /ready, and keeping webhooks generous', async () => {
    const fakeRazorpay = new FakeRazorpayClient();
    const app = buildApp({
      razorpayClient: fakeRazorpay,
      rateLimit: {
        enabled: true,
        windowMs: 60_000,
        authMax: 2,
        checkoutMax: 2,
        paymentMax: 2,
        webhookMax: 10,
      },
    });
    await app.ready();
    try {
      // /health & /ready stay exempt even after many calls
      for (let i = 0; i < 5; i++) {
        expect((await app.inject({ method: 'GET', url: '/health' })).statusCode).toBe(200);
        expect((await app.inject({ method: 'GET', url: '/ready' })).statusCode).toBe(200);
      }

      // Auth limited to 2 requests
      const a1 = await app.inject({ method: 'GET', url: '/api/auth/get-session' });
      const a2 = await app.inject({ method: 'GET', url: '/api/auth/get-session' });
      const a3 = await app.inject({ method: 'GET', url: '/api/auth/get-session' });
      expect(a1.statusCode).not.toBe(429);
      expect(a2.statusCode).not.toBe(429);
      expect(a3.statusCode).toBe(429);
      expect(a3.json().error.code).toBe('RATE_LIMITED');

      // Checkout limited to 2 requests
      const c1 = await app.inject({ method: 'POST', url: '/api/v1/orders' });
      const c2 = await app.inject({ method: 'POST', url: '/api/v1/orders' });
      const c3 = await app.inject({ method: 'POST', url: '/api/v1/orders' });
      expect(c1.statusCode).not.toBe(429);
      expect(c2.statusCode).not.toBe(429);
      expect(c3.statusCode).toBe(429);

      // Webhooks stay generous (6 consecutive retries allowed past authMax=2)
      for (let i = 0; i < 6; i++) {
        const w = await app.inject({
          method: 'POST',
          url: '/api/v1/webhooks/razorpay',
          headers: { 'content-type': 'application/json' },
          payload: JSON.stringify({ event: 'payment.captured' }),
        });
        expect(w.statusCode).not.toBe(429);
      }
    } finally {
      await app.close();
    }
  });

  it('redacts sensitive headers and fields in Pino logs', async () => {
    const lines: string[] = [];
    const stream = new Writable({
      write(chunk, _enc, cb) {
        lines.push(chunk.toString('utf8'));
        cb();
      },
    });

    const app = buildApp({ loggerOptions: { stream } });
    await app.ready();
    try {
      app.log.info({
        req: {
          headers: {
            authorization: 'Bearer super-secret-jwt',
            cookie: 'better-auth.session_token=secret-cookie',
            'x-razorpay-signature': 'hmac-sig-secret',
          },
        },
        res: {
          headers: {
            'set-cookie': ['session=secret; HttpOnly'],
          },
        },
        password: 'PlainPassword123',
        passwordHash: '$2b$10$hash',
        token: 'raw-token',
        secret: 'key-secret',
        phone: '+919876543210',
        addressSnapshot: { line1: '10 Secret Lane' },
      });

      const joined = lines.join('\n');
      expect(joined).not.toContain('super-secret-jwt');
      expect(joined).not.toContain('secret-cookie');
      expect(joined).not.toContain('hmac-sig-secret');
      expect(joined).not.toContain('PlainPassword123');
      expect(joined).not.toContain('$2b$10$hash');
      expect(joined).not.toContain('raw-token');
      expect(joined).not.toContain('key-secret');
      expect(joined).not.toContain('+919876543210');
      expect(joined).not.toContain('10 Secret Lane');
      expect(joined).toContain('[REDACTED]');
    } finally {
      await app.close();
    }
  });

  it('returns 200 on /ready when DB is reachable and safe 503 when DB is unavailable', async () => {
    const okApp = buildApp();
    await okApp.ready();
    try {
      const res = await okApp.inject({ method: 'GET', url: '/ready' });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({
        status: 'ready',
        service: 'offhour-api',
        checks: { database: 'ok' },
      });
    } finally {
      await okApp.close();
    }

    const downApp = buildApp({
      checkDatabase: async () => {
        throw new Error('postgresql://admin:supersecret@db.internal:5432/prod connection refused');
      },
    });
    await downApp.ready();
    try {
      const res = await downApp.inject({ method: 'GET', url: '/ready' });
      expect(res.statusCode).toBe(503);
      expect(res.json()).toEqual({
        status: 'not_ready',
        service: 'offhour-api',
        checks: { database: 'unavailable' },
      });
      expect(res.body).not.toContain('supersecret');
      expect(res.body).not.toContain('db.internal');
    } finally {
      await downApp.close();
    }
  });

  it('executes graceful shutdown once, stopping workers before closing app and disconnecting DB', async () => {
    const app = buildApp();
    await app.ready();

    const order: string[] = [];
    const stopWorkers = vi.fn(async () => {
      order.push('workers');
    });
    const disconnectDb = vi.fn(async () => {
      order.push('db');
    });
    const closeSpy = vi.spyOn(app, 'close').mockImplementation((() => {
      order.push('app');
      return Promise.resolve();
    }) as typeof app.close);

    const controller = createGracefulShutdown({ app, stopWorkers, disconnectDb });
    await Promise.all([controller.shutdown('SIGTERM'), controller.shutdown('SIGINT')]);

    expect(controller.hasRun()).toBe(true);
    expect(stopWorkers).toHaveBeenCalledTimes(1);
    expect(closeSpy).toHaveBeenCalledTimes(1);
    expect(disconnectDb).toHaveBeenCalledTimes(1);
    expect(order).toEqual(['workers', 'app', 'db']);

    closeSpy.mockRestore();
    await app.close();
  });
});
