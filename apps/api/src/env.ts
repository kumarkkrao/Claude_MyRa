import { z } from 'zod';

const EnvSchema = z.object({
  APP_ENV: z.enum(['development', 'test', 'staging', 'production']).default('development'),
  /** On a local PC only (APP_ENV development): show test accounts' reviews on the public website. */
  MERA_PUBLIC_SHOW_TEST: z.string().optional(),
  /** Where password-reset links open (local sign-in): the app in a browser, and the console. */
  APP_WEB_URL: z.string().default('http://localhost:3001/app'),
  CONSOLE_URL: z.string().default('http://localhost:3000'),
  PORT: z.coerce.number().int().default(8787),
  DATABASE_URL: z.string().min(1),
  /** HS256 secret (Supabase legacy JWT secret or local dev). */
  SUPABASE_JWT_SECRET: z.string().optional(),
  /** Supabase project URL; its JWKS is used for asymmetric signing keys. */
  SUPABASE_URL: z.string().url().optional(),
  JWT_AUDIENCE: z.string().default('authenticated'),
  CORS_ORIGINS: z.string().default('http://localhost:3000,http://localhost:3001,http://localhost:8081'),
  PUBLIC_API_URL: z.string().default('http://localhost:8787'),
  /**
   * Shared secret the inbound mail service sends (header x-mera-inbound-secret) with each recall
   * email it forwards. Unset: the inbound-email hook is off.
   */
  INBOUND_EMAIL_SECRET: z.string().min(24).optional(),
  /** Folder for private photos (product photos, kept receipts). Default: `.media` at the repo top. */
  MEDIA_DIR: z.string().optional(),
  /** Signs the short-lived photo links. Unset: a random one per start (old links stop working). */
  MEDIA_URL_SECRET: z.string().min(16).optional(),
});
export type Env = z.infer<typeof EnvSchema>;

export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  const env = EnvSchema.parse(source);
  if (!env.SUPABASE_JWT_SECRET && !env.SUPABASE_URL) {
    throw new Error('Set SUPABASE_URL (JWKS) or SUPABASE_JWT_SECRET so the API can verify sign-ins');
  }
  return env;
}
