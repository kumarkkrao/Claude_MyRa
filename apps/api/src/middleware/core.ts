import { authenticatePartnerKey, DomainError, getSetting } from '@mera/domain';
import type { Context, MiddlewareHandler } from 'hono';
import { createHash, randomUUID } from 'node:crypto';
import type { TokenVerifier } from '../auth.js';
import type { AppDeps, AppEnv } from '../types.js';

/** Trace id follows a request (and later its jobs) through logs and rows. */
export const trace: MiddlewareHandler<AppEnv> = async (c, next) => {
  const incoming = c.req.header('x-trace-id');
  const traceId = incoming && /^[A-Za-z0-9._-]{8,64}$/.test(incoming) ? incoming : randomUUID();
  c.set('traceId', traceId);
  c.set('staffRoles', []);
  c.header('x-trace-id', traceId);
  const start = performance.now();
  await next();
  const ms = Math.round(performance.now() - start);
  if (process.env.APP_ENV !== 'test') {
    console.log(
      JSON.stringify({
        level: 'info',
        msg: 'request',
        method: c.req.method,
        path: c.req.path,
        status: c.res.status,
        ms,
        traceId,
      }),
    );
  }
};

/**
 * Attach auth info when a bearer token is present. Routes decide whether auth is required.
 * A token with no dots is a manufacturer API key (sign-in tokens are JWTs, which have two).
 */
export function authenticate(verify: TokenVerifier, deps?: AppDeps): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const header = c.req.header('authorization');
    c.set('partner', undefined);
    if (header?.startsWith('Bearer ') && deps && !header.slice(7).includes('.')) {
      const partner = await authenticatePartnerKey(deps.sql, header.slice(7));
      if (!partner) throw new DomainError('unauthenticated', 'Invalid or revoked API key');
      c.set('auth', undefined);
      c.set('partner', partner);
      c.set('principal', `partner:${partner.credentialId}`);
    } else if (header?.startsWith('Bearer ')) {
      try {
        const auth = await verify(header.slice(7));
        c.set('auth', auth);
        c.set('principal', `user:${auth.userId}`);
      } catch {
        throw new DomainError('unauthenticated', 'Invalid or expired token');
      }
    } else {
      c.set('auth', undefined);
      c.set('principal', `ip:${c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ?? 'local'}`);
    }
    await next();
  };
}

export function requireAuth(c: Context<AppEnv>) {
  const auth = c.get('auth');
  if (!auth) throw new DomainError('unauthenticated', 'Sign in required');
  return auth;
}

/**
 * Token-bucket rate limiting per principal. Limits come from app_setting `api.rate_limit`.
 * In-memory per instance (Phase 1); moves to a shared store when the API scales out.
 */
export function rateLimit(deps: AppDeps): MiddlewareHandler<AppEnv> {
  const buckets = new Map<string, { tokens: number; at: number }>();
  let limits = { per_minute: 120, burst: 60 };
  let loadedAt = 0;
  return async (c, next) => {
    const now = Date.now();
    if (now - loadedAt > 60_000) {
      loadedAt = now;
      limits = await getSetting(deps.sql, 'api.rate_limit', limits).catch(() => limits);
    }
    const key = c.get('principal');
    const rate = limits.per_minute / 60_000;
    const b = buckets.get(key) ?? { tokens: limits.burst, at: now };
    b.tokens = Math.min(limits.burst, b.tokens + (now - b.at) * rate);
    b.at = now;
    if (b.tokens < 1) {
      c.header('retry-after', String(Math.ceil((1 - b.tokens) / rate / 1000)));
      throw new DomainError('rate_limited', 'Too many requests');
    }
    b.tokens -= 1;
    buckets.set(key, b);
    if (buckets.size > 100_000) buckets.clear();
    await next();
  };
}

/**
 * Idempotency for every write: POST/PUT/PATCH/DELETE must carry an Idempotency-Key header.
 * A retry with the same key and body gets the stored response; a different body is rejected.
 */
export function idempotency(deps: AppDeps): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    // Sign-in answers carry tokens: they are never stored, and signing in twice is harmless.
    if (
      !['POST', 'PUT', 'PATCH', 'DELETE'].includes(c.req.method) ||
      c.req.path.startsWith('/webhooks/') ||
      c.req.path.startsWith('/v1/auth/')
    )
      return next();
    const key = c.req.header('idempotency-key');
    if (!key || key.length < 8 || key.length > 128) {
      throw new DomainError(
        'validation_failed',
        'An Idempotency-Key header (8-128 characters) is required for writes',
      );
    }
    const body = await c.req.raw.clone().text();
    const hash = createHash('sha256').update(`${c.req.method} ${c.req.path}\n${body}`).digest('hex');
    const principal = c.get('principal');
    const [row] = await deps.sql<
      { inserted: boolean; request_hash: string; response_status: number | null; response_body: unknown }[]
    >`
      with ins as (
        insert into public.idempotency_key (principal_id, key, method, path, request_hash)
        values (${principal}, ${key}, ${c.req.method}, ${c.req.path}, ${hash})
        on conflict (principal_id, key) do nothing
        returning true as inserted, request_hash, response_status, response_body)
      select * from ins
      union all
      select false, request_hash, response_status, response_body from public.idempotency_key
       where principal_id = ${principal} and key = ${key} and not exists (select 1 from ins)`;
    if (!row) throw new Error('idempotency lookup failed');
    if (!row.inserted) {
      if (row.request_hash !== hash)
        throw new DomainError(
          'validation_failed',
          'Idempotency-Key was already used with a different request',
        );
      if (row.response_status === null)
        throw new DomainError('conflict', 'A request with this Idempotency-Key is still in progress');
      c.header('idempotent-replay', 'true');
      return c.json(row.response_body as object, row.response_status as 200);
    }
    try {
      await next();
    } catch (e) {
      await deps.sql`delete from public.idempotency_key where principal_id = ${principal} and key = ${key}`;
      throw e;
    }
    if (c.res.status >= 500) {
      await deps.sql`delete from public.idempotency_key where principal_id = ${principal} and key = ${key}`;
      return;
    }
    const text = await c.res.clone().text();
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = { raw: text };
    }
    await deps.sql`update public.idempotency_key set response_status = ${c.res.status}, response_body = ${deps.sql.json(json as never)}
                   where principal_id = ${principal} and key = ${key}`;
  };
}
