import type { Sql } from '@mera/db';
import { createHash, randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { getSetting } from './config.js';
import { DomainError } from './errors.js';
import { getStaffRoles } from './users.js';

/**
 * Local sign-in: the same sign-in screens as on live servers (email and password, "Remember me",
 * forgot password, Google, Microsoft, a code step for staff), for a developer's or tester's own PC
 * where there is no Supabase project. The API offers it only with APP_ENV=development; live
 * servers use Supabase Auth. Passwords are kept only as scrypt hashes; reset links and codes only as
 * SHA-256 hashes.
 */

export interface AuthSettings {
  password_min_length: number;
  remember_me_days: number;
  session_hours: number;
  providers: string[];
  max_failed_attempts: number;
  lockout_minutes: number;
  reset_link_minutes: number;
}

export const loadAuthSettings = (sql: Sql) =>
  getSetting<AuthSettings>(sql, 'auth', {
    password_min_length: 8,
    remember_me_days: 30,
    session_hours: 12,
    providers: ['google', 'microsoft'],
    max_failed_attempts: 5,
    lockout_minutes: 15,
    reset_link_minutes: 60,
  });

export interface LocalUser {
  id: string;
  email: string;
  display_name: string | null;
}

const scryptAsync = promisify(scrypt) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const normEmail = (e: string) => e.trim().toLowerCase();
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scryptAsync(password, salt, 64);
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}

export async function verifyPassword(password: string, stored: string | null): Promise<boolean> {
  const [kind, salt, hash] = (stored ?? '').split('$');
  if (kind !== 'scrypt' || !salt || !hash) return false;
  const want = Buffer.from(hash, 'base64');
  const got = await scryptAsync(password, Buffer.from(salt, 'base64'), want.length);
  return timingSafeEqual(want, got);
}

async function checkPassword(sql: Sql, password: string, email: string) {
  const { password_min_length: min } = await loadAuthSettings(sql);
  if (password.length < min)
    throw new DomainError('validation_failed', `Use at least ${min} characters for the password`, {
      field: 'password',
    });
  if (password.length > 200) throw new DomainError('validation_failed', 'The password is too long');
  if (normEmail(password) === normEmail(email))
    throw new DomainError('validation_failed', 'The password cannot be your email address', {
      field: 'password',
    });
}

function checkEmail(email: string) {
  if (!EMAIL.test(email.trim()) || email.length > 254)
    throw new DomainError('validation_failed', 'Enter a valid email address', { field: 'email' });
}

/** A person who already used MERA keeps their data: their sign-in gets their existing id. */
async function idFor(sql: Sql, email: string): Promise<string | null> {
  const [u] = await sql<
    { id: string }[]
  >`select id from public.app_user where lower(email) = ${normEmail(email)}`;
  return u?.id ?? null;
}

export async function localSignUp(
  sql: Sql,
  input: { email: string; password: string; display_name?: string | null },
): Promise<LocalUser> {
  checkEmail(input.email);
  await checkPassword(sql, input.password, input.email);
  const email = normEmail(input.email);
  const [existing] = await sql<{ id: string; password_hash: string | null }[]>`
    select id, password_hash from public.local_auth_user where lower(email) = ${email}`;
  if (existing?.password_hash)
    throw new DomainError('conflict', 'An account with this email already exists. Sign in instead.', {
      field: 'email',
    });
  const hash = await hashPassword(input.password);
  const name = input.display_name?.trim().slice(0, 100) || null;
  if (existing) {
    // Signed up with Google or Microsoft before: add a password to the same account.
    const [u] = await sql<LocalUser[]>`
      update public.local_auth_user
         set password_hash = ${hash}, providers = array_append(providers, 'password'),
             display_name = coalesce(display_name, ${name})
       where id = ${existing.id} returning id, email, display_name`;
    return u!;
  }
  const id = await idFor(sql, email);
  const [u] = await sql<LocalUser[]>`
    insert into public.local_auth_user (id, email, password_hash, display_name, providers)
    values (coalesce(${id}::uuid, public.uuid_v7()), ${email}, ${hash}, ${name}, '{password}')
    returning id, email, display_name`;
  return u!;
}

export async function localSignIn(sql: Sql, input: { email: string; password: string }): Promise<LocalUser> {
  const s = await loadAuthSettings(sql);
  const email = normEmail(input.email);
  const [u] = await sql<
    (LocalUser & { password_hash: string | null; failed_attempts: number; locked_until: Date | null })[]
  >`select id, email, display_name, password_hash, failed_attempts, locked_until
      from public.local_auth_user where lower(email) = ${email}`;
  if (u?.locked_until && u.locked_until > new Date())
    throw new DomainError(
      'rate_limited',
      `Too many wrong passwords. Try again in ${Math.ceil((u.locked_until.getTime() - Date.now()) / 60000)} minutes, or reset your password.`,
    );
  // Same answer whether the email is unknown or the password wrong: it does not reveal accounts.
  const wrong = new DomainError('unauthenticated', 'Wrong email or password');
  if (!u) throw wrong;
  if (!u.password_hash)
    throw new DomainError(
      'unauthenticated',
      'This account signs in with Google or Microsoft. Use that button, or set a password with "Forgot password".',
    );
  if (!(await verifyPassword(input.password, u.password_hash))) {
    const failed = u.failed_attempts + 1;
    const lock = failed >= s.max_failed_attempts;
    await sql`
      update public.local_auth_user
         set failed_attempts = ${lock ? 0 : failed},
             locked_until = ${lock ? new Date(Date.now() + s.lockout_minutes * 60000) : null}
       where id = ${u.id}`;
    throw wrong;
  }
  await sql`update public.local_auth_user set failed_attempts = 0, locked_until = null, last_sign_in_at = now()
             where id = ${u.id}`;
  return { id: u.id, email: u.email, display_name: u.display_name };
}

/**
 * Stand-in for "Continue with Google / Microsoft" on a local PC: the screen asks which account to
 * use (as Google's own chooser would) and MERA signs that email in, creating the account if new.
 */
export async function localSocialSignIn(
  sql: Sql,
  input: { provider: string; email: string; display_name?: string | null },
): Promise<LocalUser> {
  const s = await loadAuthSettings(sql);
  if (!s.providers.includes(input.provider))
    throw new DomainError('validation_failed', `Sign-in with ${input.provider} is not turned on`);
  checkEmail(input.email);
  const email = normEmail(input.email);
  const name = input.display_name?.trim().slice(0, 100) || null;
  const id = await idFor(sql, email);
  const [u] = await sql<LocalUser[]>`
    insert into public.local_auth_user (id, email, display_name, providers, last_sign_in_at)
    values (coalesce(${id}::uuid, public.uuid_v7()), ${email}, ${name}, ${[input.provider]}, now())
    on conflict (lower(email)) do update
      set providers = case when ${input.provider} = any(local_auth_user.providers) then local_auth_user.providers
                           else array_append(local_auth_user.providers, ${input.provider}) end,
          display_name = coalesce(local_auth_user.display_name, excluded.display_name),
          last_sign_in_at = now()
    returning id, email, display_name`;
  return u!;
}

/** Staff signing in to the console need a second step (setting admin.require_mfa). */
export async function needsTwoStep(sql: Sql, userId: string): Promise<boolean> {
  const roles = await getStaffRoles(sql, userId);
  return roles.length > 0 && (await getSetting<boolean>(sql, 'admin.require_mfa', true));
}

/**
 * Starts the second step. On live servers the code comes from the person's authenticator app; on a
 * local PC there is no app, so the code is returned to show on screen (marked as a test code).
 */
export async function startTwoStep(sql: Sql, userId: string): Promise<{ challenge: string; code: string }> {
  const challenge = randomBytes(24).toString('hex');
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  await sql`
    insert into public.local_auth_token (token_hash, user_id, kind, code_hash, expires_at)
    values (${sha256(challenge)}, ${userId}, 'two_step', ${sha256(code)}, now() + interval '10 minutes')`;
  return { challenge, code };
}

export async function finishTwoStep(
  sql: Sql,
  input: { challenge: string; code: string },
): Promise<LocalUser> {
  const [t] = await sql<{ user_id: string; code_hash: string; expired: boolean; used: boolean }[]>`
    select user_id, code_hash, expires_at < now() as expired, used_at is not null as used
      from public.local_auth_token where token_hash = ${sha256(input.challenge)} and kind = 'two_step'`;
  if (!t || t.expired || t.used)
    throw new DomainError('unauthenticated', 'This sign-in has expired. Sign in again.');
  if (sha256(input.code.replace(/\s/g, '')) !== t.code_hash)
    throw new DomainError('validation_failed', 'That code is not right', { field: 'code' });
  await sql`update public.local_auth_token set used_at = now() where token_hash = ${sha256(input.challenge)}`;
  const [u] = await sql<LocalUser[]>`
    update public.local_auth_user set last_sign_in_at = now() where id = ${t.user_id}
    returning id, email, display_name`;
  return u!;
}

/**
 * "Forgot password": when the email has an account, a one-time link is "emailed". On a local PC the
 * email is kept for the console (Test → Sign-in emails). The answer never says whether the account
 * exists.
 */
export async function requestPasswordReset(sql: Sql, input: { email: string; linkBase: string }) {
  const s = await loadAuthSettings(sql);
  const email = normEmail(input.email);
  const [u] = await sql<
    { id: string }[]
  >`select id from public.local_auth_user where lower(email) = ${email}`;
  if (!u) return;
  const token = randomBytes(24).toString('hex');
  await sql`
    insert into public.local_auth_token (token_hash, user_id, kind, expires_at)
    values (${sha256(token)}, ${u.id}, 'reset', now() + make_interval(mins => ${s.reset_link_minutes}))`;
  const link = `${input.linkBase}${input.linkBase.includes('?') ? '&' : '?'}token=${token}`;
  await sql`
    insert into public.local_auth_email (to_email, subject, body, link)
    values (${email}, 'Reset your MERA password',
            ${`Someone asked to reset the password of your MERA account. Open this link within ${s.reset_link_minutes} minutes to choose a new password:\n\n${link}\n\nIf it was not you, ignore this email: your password stays the same.`},
            ${link})`;
}

export async function resetPassword(
  sql: Sql,
  input: { token: string; password: string },
): Promise<LocalUser> {
  const [t] = await sql<{ user_id: string; email: string; ok: boolean }[]>`
    select t.user_id, u.email, (t.expires_at > now() and t.used_at is null) as ok
      from public.local_auth_token t join public.local_auth_user u on u.id = t.user_id
     where t.token_hash = ${sha256(input.token)} and t.kind = 'reset'`;
  if (!t?.ok)
    throw new DomainError(
      'validation_failed',
      'This link has expired or was already used. Ask for a new one.',
    );
  await checkPassword(sql, input.password, t.email);
  await sql`update public.local_auth_token set used_at = now() where token_hash = ${sha256(input.token)}`;
  const [u] = await sql<LocalUser[]>`
    update public.local_auth_user
       set password_hash = ${await hashPassword(input.password)}, failed_attempts = 0, locked_until = null,
           providers = case when 'password' = any(providers) then providers else array_append(providers, 'password') end
     where id = ${t.user_id} returning id, email, display_name`;
  return u!;
}

export async function listLocalAuthEmails(sql: Sql, limit = 50) {
  return sql<
    { id: string; to_email: string; subject: string; body: string; link: string | null; created_at: Date }[]
  >`
    select id, to_email, subject, body, link, created_at from public.local_auth_email
     order by created_at desc limit ${limit}`;
}
