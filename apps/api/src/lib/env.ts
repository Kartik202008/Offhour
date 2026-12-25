import { z } from 'zod';

const EnvSchema = z.object({
  NODE_ENV: z.string().default('development'),
  PORT: z.coerce.number().default(4000),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  API_URL: z.string().url().default('http://localhost:4000'),
});

export type Env = z.infer<typeof EnvSchema>;

let env: Env;

export function getEnv(): Env {
  if (env) return env;
  env = EnvSchema.parse(process.env);
  return env;
}

export function validateEnv(): void {
  getEnv();
}
