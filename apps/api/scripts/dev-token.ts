/**
 * Mint a local development access token (HS256) that the API accepts when SUPABASE_JWT_SECRET is set.
 * Usage: pnpm --filter @mera/api dev-token [user-uuid] [email] [--aal2]
 * Never usable against staging/production, which verify Supabase-issued tokens.
 */
import { SignJWT } from 'jose';
import { randomUUID } from 'node:crypto';

const secret = process.env.SUPABASE_JWT_SECRET;
if (!secret) throw new Error('SUPABASE_JWT_SECRET is not set');
const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const sub = args[0] ?? randomUUID();
const email = args[1] ?? `${sub.slice(0, 8)}@example.test`;
const token = await new SignJWT({
  email,
  role: 'authenticated',
  aal: process.argv.includes('--aal2') ? 'aal2' : 'aal1',
})
  .setProtectedHeader({ alg: 'HS256' })
  .setSubject(sub)
  .setAudience('authenticated')
  .setIssuedAt()
  .setExpirationTime('12h')
  .sign(new TextEncoder().encode(secret));
console.log(JSON.stringify({ user_id: sub, email, token }, null, 2));
