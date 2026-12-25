import { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { HealthResponseSchema, jsonSchema } from '@offhour/shared';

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

export { healthRoutes };
export default healthRoutes;
