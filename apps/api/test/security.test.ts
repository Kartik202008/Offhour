import { describe, it, expect, afterAll } from 'vitest';
import { buildApp } from '../src/index.js';
import { resetEnvCache } from '../src/lib/env.js';

describe('Production Error Security', () => {
  const originalNodeEnv = process.env.NODE_ENV;

  afterAll(() => {
    process.env.NODE_ENV = originalNodeEnv;
    resetEnvCache();
  });

  it('hides internal error messages and Prisma details on 500 responses in production while keeping requestId', async () => {
    process.env.NODE_ENV = 'production';
    resetEnvCache();

    const app = buildApp();
    app.get('/__test-internal-error', async () => {
      throw new Error('PrismaClientKnownRequestError: leaked column passwordHash on table User');
    });
    await app.ready();

    try {
      const res = await app.inject({
        method: 'GET',
        url: '/__test-internal-error',
      });

      expect(res.statusCode).toBe(500);
      const body = res.json();
      expect(body.error.code).toBe('INTERNAL');
      expect(body.error.message).toBe('Internal server error');
      expect(body.error.details).toBeUndefined();
      expect(body.requestId).toBeTruthy();
      expect(res.body).not.toContain('PrismaClient');
      expect(res.body).not.toContain('passwordHash');
    } finally {
      await app.close();
    }
  });
});
