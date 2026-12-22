/**
 * Mint a local development access token (HS256) that the API accepts when SUPABASE_JWT_SECRET is set.
 * Usage: pnpm --filter @mera/api dev-token [user-uuid] [email] [--aal2] [--days=N]
 * Tokens last 12 hours, or N days (at most 30) with --days.
 * Never usable against staging/production, which verify Supabase-issued tokens.
 */
import { SignJWT } from 'jose';
import { randomUUID } from 'node:crypto';

const secret = process.env.SUPABASE_JWT_SECRET;
if (!secret) throw new Error('SUPABASE_JWT_SECRET is not set');
const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const sub = args[0] ?? randomUUID();
const email = args[1] ?? `${sub.slice(0, 8)}@example.test`;
const daysArg = process.argv.find((a) => a.startsWith('--days='));
const days = daysArg ? Number(daysArg.slice('--days='.length)) : 0;
if (daysArg && !(Number.isInteger(days) && days >= 1 && days <= 30))
  throw new Error('--days must be a whole number from 1 to 30');
const token = await new SignJWT({
  email,
  role: 'authenticated',
  aal: process.argv.includes('--aal2') ? 'aal2' : 'aal1',
})
  .setProtectedHeader({ alg: 'HS256' })
  .setSubject(sub)
  .setAudience('authenticated')
  .setIssuedAt()
  .setExpirationTime(days ? `${days}d` : '12h')
  .sign(new TextEncoder().encode(secret));
console.log(JSON.stringify({ user_id: sub, email, token }, null, 2));
