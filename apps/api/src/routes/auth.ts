import { FastifyPluginAsync } from 'fastify';
import { fromNodeHeaders } from 'better-auth/node';
import {
  ErrorCode,
  ErrorResponseSchema,
  MeResponseSchema,
  jsonSchema,
} from '@offhour/shared';
import { getAuth, isGoogleOAuthConfigured } from '../lib/auth.js';
import { db } from '../lib/db.js';
import { isTransactionalEmailConfigured } from '../lib/email.js';
import { getEnv } from '../lib/env.js';
import { requireAuth } from '../lib/guards.js';

const SENSITIVE_KEYS = new Set([
  'token',
  'password',
  'passwordHash',
  'accessToken',
  'refreshToken',
  'idToken',
]);

function stripSensitiveFields(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(stripSensitiveFields);
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEYS.has(key)) continue;
      out[key] = stripSensitiveFields(v);
    }
    return out;
  }
  return value;
}

const authBridgeRoutes: FastifyPluginAsync = async (fastify) => {
  const auth = getAuth();
  const env = getEnv();
  const authOrigin = new URL(env.BETTER_AUTH_URL).origin;

  // Public capability flag (exposes zero secrets)
  fastify.get('/providers', async (_request, reply) => {
    return reply.send({
      emailEnabled: true,
      googleEnabled: isGoogleOAuthConfigured(),
      passwordResetEnabled: isTransactionalEmailConfigured(),
    });
  });

  fastify.route({
    method: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    url: '/*',
    async handler(request, reply) {
      try {
        // Anchor reconstructed URL strictly to configured BETTER_AUTH_URL origin (never trust Host header)
        const url = new URL(request.url, authOrigin);
        const headers = fromNodeHeaders(request.headers);

        const hasBody = !['GET', 'HEAD'].includes(request.method.toUpperCase());
        let body: string | undefined;
        if (hasBody && request.body !== undefined && request.body !== null) {
          body =
            typeof request.body === 'string'
              ? request.body
              : JSON.stringify(request.body);
          if (!headers.has('content-type')) {
            headers.set('content-type', 'application/json');
          }
        }

        const webRequest = new Request(url.toString(), {
          method: request.method,
          headers,
          ...(body !== undefined ? { body } : {}),
        });

        const response = await auth.handler(webRequest);

        reply.status(response.status);

        // Forward all headers, preserving multi-value Set-Cookie headers cleanly
        const setCookies = response.headers.getSetCookie();
        response.headers.forEach((value, key) => {
          if (key.toLowerCase() === 'set-cookie') return;
          if (key.toLowerCase() === 'content-length') return;
          reply.header(key, value);
        });
        if (setCookies.length > 0) {
          reply.header('set-cookie', setCookies);
        }

        if (response.status === 204) {
          return reply.send();
        }

        const contentType = response.headers.get('content-type') ?? '';
        const rawText = await response.text();
        if (!rawText) {
          return reply.send();
        }

        if (contentType.includes('application/json')) {
          try {
            const parsed = JSON.parse(rawText) as unknown;
            return reply.send(stripSensitiveFields(parsed));
          } catch {
            return reply.send(rawText);
          }
        }

        return reply.send(rawText);
      } catch (err) {
        request.log.error({ err }, 'Better Auth handler error');
        return reply.status(500).send({
          error: {
            code: ErrorCode.INTERNAL,
            message: 'Authentication service error',
          },
          requestId: request.id,
        });
      }
    },
  });
};

const meRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.get(
    '/',
    {
      preHandler: [requireAuth],
      schema: {
        response: {
          200: jsonSchema(MeResponseSchema),
          401: jsonSchema(ErrorResponseSchema),
        },
      },
    },
    async (request, reply) => {
      return reply.send({
        user: request.authUser,
        session: request.authSession,
      });
    }
  );

  // Authenticated list of linked sign-in providers (no tokens, secrets, or passwords exposed)
  fastify.get(
    '/accounts',
    {
      preHandler: [requireAuth],
    },
    async (request, reply) => {
      const accounts = await db.account.findMany({
        where: { userId: request.authUser!.id },
        select: {
          providerId: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'asc' },
      });
      return reply.send({
        items: accounts.map((a) => ({
          providerId: a.providerId,
          createdAt: a.createdAt.toISOString(),
        })),
      });
    }
  );
};

export { authBridgeRoutes, meRoutes };
export default authBridgeRoutes;
