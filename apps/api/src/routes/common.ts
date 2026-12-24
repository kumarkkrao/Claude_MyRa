import { z } from '@hono/zod-openapi';
import { canWriteConfig, DomainError, ensureUser, getSetting, getStaffRoles, type Actor } from '@mera/domain';
import type { Context } from 'hono';
import { requireAuth } from '../middleware/core.js';
import type { AppDeps, AppEnv } from '../types.js';

export const ErrorBody = z
  .object({
    error: z.object({ code: z.string(), message: z.string(), details: z.unknown().optional() }),
    trace_id: z.string(),
  })
  .openapi('Error');

export const errorResponses = {
  400: { description: 'Bad request', content: { 'application/json': { schema: ErrorBody } } },
  401: { description: 'Not signed in', content: { 'application/json': { schema: ErrorBody } } },
  403: { description: 'Not allowed', content: { 'application/json': { schema: ErrorBody } } },
  422: { description: 'Validation failed', content: { 'application/json': { schema: ErrorBody } } },
} as const;

export const json = <T extends z.ZodType>(schema: T, description: string) => ({
  description,
  content: { 'application/json': { schema } },
});

export const AnyObject = z.record(z.string(), z.unknown()).openapi('Object');

export const IdempotencyHeader = z.object({
  'idempotency-key': z
    .string()
    .min(8)
    .max(128)
    .openapi({ description: 'Unique key per write; retries reuse it.' }),
});

export const bearer = [{ bearerAuth: [] }];

/** Signed-in user as an actor, creating their profile on first use. */
export async function userActor(c: Context<AppEnv>, deps: AppDeps): Promise<Actor> {
  const auth = requireAuth(c);
  await ensureUser(deps.sql, { userId: auth.userId, email: auth.email, phone: auth.phone }, c.get('traceId'));
  return { type: 'user', id: auth.userId, traceId: c.get('traceId') };
}

/**
 * Staff guard: any staff role may read; config writers may write. Two-factor sessions (aal2)
 * are required when app_setting admin.require_mfa is true.
 */
export async function staffActor(c: Context<AppEnv>, deps: AppDeps, write: boolean): Promise<Actor> {
  const auth = requireAuth(c);
  const roles = await getStaffRoles(deps.sql, auth.userId);
  c.set('staffRoles', roles);
  if (roles.length === 0) throw new DomainError('forbidden', 'Staff access required');
  const requireMfa = await getSetting<boolean>(deps.sql, 'admin.require_mfa', true);
  if (requireMfa && auth.aal !== 'aal2')
    throw new DomainError('forbidden', 'Two-factor sign-in is required for the admin console');
  if (write && !canWriteConfig(roles))
    throw new DomainError('forbidden', 'Your role cannot change configuration');
  return { type: 'staff', id: auth.userId, traceId: c.get('traceId') };
}

/**
 * Staff with one of the given roles (super_admin always passes). Moderation and support work does
 * not need configuration rights, so moderators handle reviews and support staff handle feedback.
 */
export async function staffWithRole(
  c: Context<AppEnv>,
  deps: AppDeps,
  roles: readonly string[],
): Promise<Actor> {
  const actor = await staffActor(c, deps, false);
  const mine = c.get('staffRoles');
  if (!mine.some((r) => r === 'super_admin' || roles.includes(r)))
    throw new DomainError('forbidden', `This needs one of these roles: ${roles.join(', ')}`);
  return actor;
}
