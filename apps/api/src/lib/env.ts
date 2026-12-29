import crypto from 'node:crypto';
import { z } from 'zod';

const EnvSchema = z
  .object({
    NODE_ENV: z.string().default('development'),
    PORT: z.coerce.number().default(4000),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
    API_URL: z.string().url().default('http://localhost:4000'),
    WEB_URL: z.string().url().default('http://localhost:3000'),
    BETTER_AUTH_URL: z.string().url().optional(),
    BETTER_AUTH_SECRET: z.string().min(32).optional(),
    ADMIN_OWNER_EMAIL: z.string().email().optional(),
    INTERNAL_CRON_SECRET: z.string().min(32).optional(),
    GOOGLE_CLIENT_ID: z.string().min(1).optional(),
    GOOGLE_CLIENT_SECRET: z.string().min(1).optional(),
    RESEND_API_KEY: z.string().min(1).optional(),
    EMAIL_FROM: z.string().min(1).optional(),
    BREVO_API_KEY: z.string().min(1).optional(),
    BREVO_FROM_EMAIL: z.string().email().optional(),
    BREVO_FROM_NAME: z.string().min(1).optional(),
    RAZORPAY_MODE: z.enum(['test']).default('test'),
    RAZORPAY_KEY_ID: z.string().min(1).optional(),
    RAZORPAY_KEY_SECRET: z.string().min(1).optional(),
    RAZORPAY_WEBHOOK_SECRET: z.string().min(1).optional(),
    JOB_RESERVATION_EXPIRY_MS: z.coerce.number().int().min(1000).default(60_000),
    JOB_NOTIFICATION_DISPATCH_MS: z.coerce.number().int().min(1000).default(10_000),
    JOB_WEBHOOK_RETRY_MS: z.coerce.number().int().min(1000).default(30_000),
    JOB_REFUND_RECONCILE_MS: z.coerce.number().int().min(1000).default(60_000),
    JOB_BACKOFF_BASE_MS: z.coerce.number().int().min(10).default(1_000),
    JOB_STALE_LOCK_MS: z.coerce.number().int().min(1000).default(120_000),
    BODY_LIMIT_BYTES: z.coerce.number().int().min(1024).max(10 * 1024 * 1024).default(1_048_576),
    TRUST_PROXY: z
      .enum(['true', 'false', '0', '1'])
      .optional()
      .transform((v) => v === 'true' || v === '1'),
    RATE_LIMIT_ENABLED: z
      .enum(['true', 'false'])
      .optional(),
    RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).default(60_000),
    RATE_LIMIT_AUTH_MAX: z.coerce.number().int().min(1).default(20),
    RATE_LIMIT_CHECKOUT_MAX: z.coerce.number().int().min(1).default(30),
    RATE_LIMIT_PAYMENT_MAX: z.coerce.number().int().min(1).default(30),
    RATE_LIMIT_WEBHOOK_MAX: z.coerce.number().int().min(1).default(600),
    RATE_LIMIT_INTERNAL_MAX: z.coerce.number().int().min(1).default(6),
  })
  .superRefine((data, ctx) => {
    if (data.NODE_ENV === 'production' && !data.BETTER_AUTH_SECRET) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['BETTER_AUTH_SECRET'],
        message: 'BETTER_AUTH_SECRET (min 32 chars) is required in production',
      });
    }

    // Strictly reject live Razorpay keys in ALL environments during Phase 3A TEST MODE
    if (data.RAZORPAY_KEY_ID) {
      if (data.RAZORPAY_KEY_ID.startsWith('rzp_live_')) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['RAZORPAY_KEY_ID'],
          message: 'Live Razorpay keys (rzp_live_*) are strictly forbidden in all environments',
        });
      } else if (!data.RAZORPAY_KEY_ID.startsWith('rzp_test_')) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['RAZORPAY_KEY_ID'],
          message: 'RAZORPAY_KEY_ID must be a TEST MODE key starting with rzp_test_',
        });
      }
    }
  });

export type Env = z.infer<typeof EnvSchema> & {
  BETTER_AUTH_URL: string;
  BETTER_AUTH_SECRET: string;
};

let env: Env | undefined;
let ephemeralDevSecret: string | undefined;

export function getEnv(): Env {
  if (env) return env;
  const parsed = EnvSchema.parse(process.env);

  let secret = parsed.BETTER_AUTH_SECRET;
  if (!secret) {
    if (!ephemeralDevSecret) {
      ephemeralDevSecret = crypto.randomBytes(32).toString('hex');
    }
    secret = ephemeralDevSecret;
  }

  env = {
    ...parsed,
    BETTER_AUTH_URL: parsed.BETTER_AUTH_URL ?? parsed.API_URL,
    BETTER_AUTH_SECRET: secret,
  };
  return env;
}

export function validateEnv(): void {
  getEnv();
}

export function resetEnvCache(): void {
  env = undefined;
}
