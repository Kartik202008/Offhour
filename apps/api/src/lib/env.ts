import crypto from 'node:crypto';
import { z } from 'zod';

const EnvSchema = z
  .object({
    NODE_ENV: z.string().default('development'),
    PORT: z.coerce.number().default(4000),
    DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
    API_URL: z.string().url().default('http://localhost:4000'),
    WEB_URL: z.string().url().default('http://localhost:3000'),
    BETTER_AUTH_URL: z.string().url().optional(),
    BETTER_AUTH_SECRET: z.string().min(32).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.NODE_ENV === 'production' && !data.BETTER_AUTH_SECRET) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['BETTER_AUTH_SECRET'],
        message: 'BETTER_AUTH_SECRET (min 32 chars) is required in production',
      });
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
