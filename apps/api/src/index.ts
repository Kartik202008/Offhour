import fastify, { FastifyInstance, FastifyLoggerOptions } from 'fastify';
import type { PinoLoggerOptions } from 'fastify/types/logger.js';
import fastifyCors from '@fastify/cors';
import fastifyHelmet from '@fastify/helmet';
import fastifyRateLimit from '@fastify/rate-limit';
import fastifySensible from '@fastify/sensible';
import fastifySwagger from '@fastify/swagger';
import { getEnv, validateEnv } from './lib/env.js';
import { db } from './lib/db.js';
import { buildLoggerOptions } from './lib/logger.js';
import { healthRoutes, readyRoutes } from './routes/health.js';
import { productRoutes } from './routes/products.js';
import { categoryRoutes } from './routes/categories.js';
import { authBridgeRoutes, meRoutes } from './routes/auth.js';
import { adminRoutes } from './routes/admin.js';
import { addressRoutes } from './routes/addresses.js';
import { wishlistRoutes } from './routes/wishlist.js';
import { cartRoutes } from './routes/cart.js';
import { orderRoutes } from './routes/orders.js';
import { paymentRoutes } from './routes/payments.js';
import { webhookRoutes } from './routes/webhooks.js';
import { adminRefundRoutes } from './routes/refunds.js';
import { adminOrderRoutes } from './routes/admin-orders.js';
import { adminCatalogRoutes } from './routes/admin-catalog.js';
import { adminCustomerRoutes } from './routes/admin-customers.js';
import { adminOperationsRoutes } from './routes/admin-operations.js';
import { voucherRoutes } from './routes/vouchers.js';
import { engagementRoutes } from './routes/engagement.js';
import { internalJobRoutes, type InternalJobRoutesOptions } from './routes/internal-jobs.js';
import type { RazorpayClient } from './lib/razorpay.js';

export interface RateLimitOverrides {
  enabled?: boolean;
  windowMs?: number;
  authMax?: number;
  checkoutMax?: number;
  paymentMax?: number;
  internalMax?: number;
  webhookMax?: number;
}

export interface BuildAppOptions {
  razorpayClient?: RazorpayClient;
  internalJobs?: InternalJobRoutesOptions;
  bodyLimit?: number;
  trustProxy?: boolean | number | string;
  rateLimit?: RateLimitOverrides;
  checkDatabase?: () => Promise<unknown>;
  loggerOptions?: Partial<FastifyLoggerOptions & PinoLoggerOptions>;
}

export interface GracefulShutdownController {
  shutdown(signal: string): Promise<void>;
  hasRun(): boolean;
}

export function createGracefulShutdown(params: {
  app: FastifyInstance;
  stopWorkers?: () => Promise<void>;
  disconnectDb?: () => Promise<void>;
}): GracefulShutdownController {
  let promise: Promise<void> | null = null;
  let ran = false;

  const shutdown = (signal: string): Promise<void> => {
    if (promise) return promise;
    ran = true;
    promise = (async () => {
      params.app.log.info({ signal }, 'Received shutdown signal');
      if (params.stopWorkers) {
        await params.stopWorkers();
      }
      await params.app.close();
      if (params.disconnectDb) {
        await params.disconnectDb();
      }
    })();
    return promise;
  };

  return {
    shutdown,
    hasRun: () => ran,
  };
}

export function buildApp(options: BuildAppOptions = {}): FastifyInstance {
  validateEnv();
  const env = getEnv();

  const app = fastify({
    logger: buildLoggerOptions(options.loggerOptions),
    bodyLimit: options.bodyLimit ?? env.BODY_LIMIT_BYTES,
    trustProxy: options.trustProxy ?? env.TRUST_PROXY ?? false,
    requestIdHeader: 'x-request-id',
    genReqId: () => crypto.randomUUID(),
  });

  const allowedOrigins = Array.from(new Set([env.WEB_URL, env.API_URL]));

  void app.register(fastifyHelmet, {
    contentSecurityPolicy: false,
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  });

  void app.register(fastifyCors, {
    origin: allowedOrigins,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['content-type', 'authorization', 'x-request-id'],
    credentials: true,
  });

  const rateLimitEnabled =
    options.rateLimit?.enabled ??
    (env.RATE_LIMIT_ENABLED !== undefined
      ? env.RATE_LIMIT_ENABLED === 'true'
      : env.NODE_ENV !== 'test');

  if (rateLimitEnabled) {
    const windowMs = options.rateLimit?.windowMs ?? env.RATE_LIMIT_WINDOW_MS;
    const authMax = options.rateLimit?.authMax ?? env.RATE_LIMIT_AUTH_MAX;
    const checkoutMax = options.rateLimit?.checkoutMax ?? env.RATE_LIMIT_CHECKOUT_MAX;
    const paymentMax = options.rateLimit?.paymentMax ?? env.RATE_LIMIT_PAYMENT_MAX;
    const webhookMax = options.rateLimit?.webhookMax ?? env.RATE_LIMIT_WEBHOOK_MAX;
    const internalMax = options.rateLimit?.internalMax ?? env.RATE_LIMIT_INTERNAL_MAX;

    void app.register(fastifyRateLimit, {
      global: true,
      timeWindow: windowMs,
      keyGenerator: (request) => {
        const path = request.url.split('?')[0] ?? '';
        let bucket = 'global';
        if (path.startsWith('/api/v1/internal')) bucket = 'internal';
        else if (path.startsWith('/api/v1/webhooks')) bucket = 'webhook';
        else if (path.startsWith('/api/auth')) bucket = 'auth';
        else if (request.method === 'POST' && (path === '/api/v1/contact' || path === '/api/v1/newsletter')) bucket = 'engagement';
        else if (request.method === 'POST' && path === '/api/v1/orders') bucket = 'checkout';
        else if (/^\/api\/v1\/orders\/[^/]+\/payment(\/|$)/.test(path)) bucket = 'payment';
        return `${bucket}:${request.ip}`;
      },
      max: (request) => {
        const path = request.url.split('?')[0] ?? '';
        if (path === '/health' || path === '/ready') return 10_000;
        if (path.startsWith('/api/v1/internal')) return internalMax;
        if (path.startsWith('/api/v1/webhooks')) return webhookMax;
        if (path.startsWith('/api/auth')) return authMax;
        if (request.method === 'POST' && (path === '/api/v1/contact' || path === '/api/v1/newsletter')) return 10;
        if (request.method === 'POST' && path === '/api/v1/orders') return checkoutMax;
        if (/^\/api\/v1\/orders\/[^/]+\/payment(\/|$)/.test(path)) return paymentMax;
        return 300;
      },
      allowList: (request) => {
        const path = request.url.split('?')[0] ?? '';
        return request.method === 'OPTIONS' || path === '/health' || path === '/ready';
      },
      errorResponseBuilder: (request) => ({
        statusCode: 429,
        error: {
          code: 'RATE_LIMITED',
          message: 'Too many requests, please try again later',
        },
        requestId: request.id,
      }),
    });
  }

  void app.register(fastifySensible);

  void app.register(fastifySwagger, {
    openapi: {
      info: {
        title: 'OFFHOUR API',
        description: 'Premium fashion e-commerce platform API',
        version: '0.1.0',
      },
      servers: [{ url: env.API_URL }],
    },
  });

  void app.register(healthRoutes, { prefix: '/health' });
  void app.register(readyRoutes, {
    prefix: '/ready',
    checkDatabase: options.checkDatabase,
  });
  void app.register(authBridgeRoutes, { prefix: '/api/auth' });
  void app.register(meRoutes, { prefix: '/api/v1/me' });
  void app.register(adminRoutes, { prefix: '/api/v1/admin' });
  void app.register(adminOrderRoutes, { prefix: '/api/v1/admin' });
  void app.register(adminCatalogRoutes, { prefix: '/api/v1/admin' });
  void app.register(adminCustomerRoutes, { prefix: '/api/v1/admin' });
  void app.register(adminOperationsRoutes, { prefix: '/api/v1/admin' });
  void app.register(adminRefundRoutes, {
    prefix: '/api/v1/admin',
    razorpayClient: options.razorpayClient,
  });
  void app.register(addressRoutes, { prefix: '/api/v1/addresses' });
  void app.register(wishlistRoutes, { prefix: '/api/v1/wishlist' });
  void app.register(cartRoutes, { prefix: '/api/v1/cart' });
  void app.register(orderRoutes, { prefix: '/api/v1/orders' });
  void app.register(voucherRoutes, { prefix: '/api/v1/vouchers' });
  void app.register(internalJobRoutes, {
    prefix: '/api/v1/internal',
    razorpayClient: options.razorpayClient,
    ...options.internalJobs,
  });
  void app.register(engagementRoutes, { prefix: '/api/v1' });
  void app.register(paymentRoutes, {
    prefix: '/api/v1',
    razorpayClient: options.razorpayClient,
  });
  void app.register(webhookRoutes, {
    prefix: '/api/v1/webhooks',
    razorpayClient: options.razorpayClient,
  });
  void app.register(productRoutes, { prefix: '/api/v1/products' });
  void app.register(categoryRoutes, { prefix: '/api/v1/categories' });

  // Global error handler — standardized JSON envelope
  app.setErrorHandler((error: Error & { statusCode?: number; validation?: unknown }, request, reply) => {
    const requestId = request.id;
    const statusCode = error.statusCode ?? 500;
    const isServerError = statusCode >= 500;
    const isProduction = env.NODE_ENV === 'production';

    if (isServerError) {
      app.log.error(
        { err: { message: error.message, stack: error.stack }, requestId, path: request.url },
        'Unhandled server error'
      );
    }

    const isValidation = statusCode === 400 && error.validation;
    const isRateLimited = statusCode === 429;

    reply.status(statusCode).send({
      error: {
        code: isRateLimited ? 'RATE_LIMITED' : isValidation ? 'VALIDATION_ERROR' : 'INTERNAL',
        message: isRateLimited
          ? 'Too many requests, please try again later'
          : isValidation
          ? 'Request validation failed'
          : isServerError && isProduction
          ? 'Internal server error'
          : error.message ?? 'Internal server error',
        details: isValidation ? { validation: error.validation } : undefined,
      },
      requestId,
    });
  });

  return app;
}

if (require.main === module) {
  const app = buildApp();
  const controller = createGracefulShutdown({
    app,
    disconnectDb: () => db.$disconnect(),
  });

  const signals = ['SIGINT', 'SIGTERM'] as const;
  for (const signal of signals) {
    process.on(signal, () => {
      void controller.shutdown(signal).then(
        () => process.exit(0),
        (err) => {
          app.log.error({ err }, 'Error during graceful shutdown');
          process.exit(1);
        }
      );
    });
  }

  const port = getEnv().PORT;
  const host = '0.0.0.0';

  void app.listen({ port, host }, (err) => {
    if (err) {
      app.log.error(err, 'Failed to start server');
      process.exit(1);
    }
    app.log.info({ port, host }, 'OFFHOUR API listening');
  });
}

export { db };
