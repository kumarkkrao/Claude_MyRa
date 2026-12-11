import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose';
import type { Env } from './env.js';
import type { AuthInfo } from './types.js';

export type TokenVerifier = (token: string) => Promise<AuthInfo>;

/** Verify Supabase access tokens: JWKS (asymmetric keys) when SUPABASE_URL is set, else HS256 secret. */
export function createVerifier(env: Env): TokenVerifier {
  const jwks = env.SUPABASE_URL
    ? createRemoteJWKSet(new URL('/auth/v1/.well-known/jwks.json', env.SUPABASE_URL))
    : null;
  const secret = env.SUPABASE_JWT_SECRET ? new TextEncoder().encode(env.SUPABASE_JWT_SECRET) : null;

  return async (token) => {
    let payload: JWTPayload | undefined;
    let lastError: unknown;
    if (jwks) {
      try {
        payload = (await jwtVerify(token, jwks, { audience: env.JWT_AUDIENCE })).payload;
      } catch (e) {
        lastError = e;
      }
    }
    if (!payload && secret) {
      try {
        payload = (await jwtVerify(token, secret, { audience: env.JWT_AUDIENCE, algorithms: ['HS256'] }))
          .payload;
      } catch (e) {
        lastError = e;
      }
    }
    if (!payload) throw lastError ?? new Error('invalid token');
    if (!payload.sub) throw new Error('token has no subject');
    return {
      userId: payload.sub,
      email: typeof payload.email === 'string' ? payload.email : null,
      phone: typeof payload.phone === 'string' && payload.phone ? payload.phone : null,
      aal: typeof payload.aal === 'string' ? payload.aal : 'aal1',
    };
  };
}
