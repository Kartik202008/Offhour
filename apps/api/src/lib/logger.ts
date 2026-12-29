import type { FastifyLoggerOptions } from 'fastify';
import type { PinoLoggerOptions } from 'fastify/types/logger.js';

export const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-razorpay-signature"]',
  'req.headers["x-cron-secret"]',
  'req.headers["api-key"]',
  'res.headers["set-cookie"]',
  'password',
  'passwordHash',
  'token',
  'accessToken',
  'refreshToken',
  'idToken',
  'secret',
  'keySecret',
  'webhookSecret',
  'internalCronSecret',
  'INTERNAL_CRON_SECRET',
  'ADMIN_OWNER_EMAIL',
  'BREVO_API_KEY',
  'RESEND_API_KEY',
  'signature',
  'providerSignature',
  'phone',
  'addressSnapshot',
  'line1',
  'line2',
  'postalCode',
  '*.password',
  '*.passwordHash',
  '*.token',
  '*.accessToken',
  '*.refreshToken',
  '*.idToken',
  '*.secret',
  '*.keySecret',
  '*.webhookSecret',
  '*.internalCronSecret',
  '*.signature',
  '*.providerSignature',
  '*.phone',
  '*.addressSnapshot',
  '*.line1',
  '*.line2',
  '*.postalCode',
] as const;

export function buildLoggerOptions(
  overrides: Partial<FastifyLoggerOptions & PinoLoggerOptions> = {}
): FastifyLoggerOptions & PinoLoggerOptions {
  return {
    level: process.env.LOG_LEVEL ?? 'info',
    redact: {
      paths: [...REDACT_PATHS],
      censor: '[REDACTED]',
    },
    ...overrides,
  };
}
