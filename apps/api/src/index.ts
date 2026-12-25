import fastify, { FastifyInstance } from 'fastify';
import fastifyCors from '@fastify/cors';
import fastifySensible from '@fastify/sensible';
import fastifySwagger from '@fastify/swagger';
import { getEnv, validateEnv } from './lib/env.js';
import { db } from './lib/db.js';
import { healthRoutes } from './routes/health.js';
import { productRoutes } from './routes/products.js';
import { categoryRoutes } from './routes/categories.js';

export function buildApp(): FastifyInstance {
  validateEnv();
  const env = getEnv();

  const app = fastify({
    logger: true,
    requestIdHeader: 'x-request-id',
    genReqId: () => crypto.randomUUID(),
  });

  void app.register(fastifyCors, {
    origin: env.API_URL,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['content-type', 'authorization', 'x-request-id'],
    credentials: true,
  });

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
  void app.register(productRoutes, { prefix: '/api/v1/products' });
  void app.register(categoryRoutes, { prefix: '/api/v1/categories' });

  // Global error handler — standardized JSON envelope
  app.setErrorHandler((error: Error & { statusCode?: number; validation?: unknown }, request, reply) => {
    const requestId = request.id;
    const statusCode = error.statusCode ?? 500;

    if (statusCode >= 500) {
      app.log.error(
        { err: { message: error.message, stack: error.stack }, requestId, path: request.url },
        'Unhandled server error'
      );
    }

    const isValidation = statusCode === 400 && error.validation;

    reply.status(statusCode).send({
      error: {
        code: isValidation ? 'VALIDATION_ERROR' : 'INTERNAL',
        message: isValidation
          ? 'Request validation failed'
          : error.message ?? 'Internal server error',
        details: isValidation
          ? { validation: error.validation }
          : undefined,
      },
      requestId,
    });
  });

  // Graceful shutdown
  const signals = ['SIGINT', 'SIGTERM'] as const;
  for (const signal of signals) {
    process.on(signal, async () => {
      app.log.info({ signal }, 'Received shutdown signal');
      await app.close();
      await db.$disconnect();
      process.exit(0);
    });
  }

  return app;
}

if (require.main === module) {
  const app = buildApp();

  const port = getEnv().PORT;
  const host = '0.0.0.0';

  void app.listen({ port, host }, (err) => {
    if (err) {
      app.log.error(err, 'Failed to start server');
      process.exit(1);
    }
    app.log.info({ port, host }, `OFFHOUR API listening`);
  });
}

export { db };
