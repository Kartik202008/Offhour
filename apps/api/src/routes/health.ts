import { FastifyPluginAsync } from 'fastify';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { HealthResponseSchema, jsonSchema } from '@offhour/shared';
import { db } from '../lib/db.js';

const healthRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.get(
    '/',
    {
      schema: {
        response: {
          200: jsonSchema(HealthResponseSchema),
        },
      },
    },
    async (_request, reply) => {
      const response: z.infer<typeof HealthResponseSchema> = {
        status: 'ok',
        service: 'offhour-api',
        version: '0.1.0',
      };
      return reply.send(response);
    }
  );
};

export interface ReadyRoutesOptions {
  checkDatabase?: () => Promise<unknown>;
}

const readyRoutes: FastifyPluginAsync<ReadyRoutesOptions> = async (fastify, options) => {
  const checkDb = options.checkDatabase ?? (() => db.$queryRaw(Prisma.sql`SELECT 1`));

  fastify.get('/', async (_request, reply) => {
    try {
      await checkDb();
      return reply.status(200).send({
        status: 'ready',
        service: 'offhour-api',
        checks: { database: 'ok' },
      });
    } catch {
      return reply.status(503).send({
        status: 'not_ready',
        service: 'offhour-api',
        checks: { database: 'unavailable' },
      });
    }
  });
};

export { healthRoutes, readyRoutes };
export default healthRoutes;
