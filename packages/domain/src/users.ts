import { can, type CanResult, type Subject } from '@mera/config-engine';
import type { Sql } from '@mera/db';
import { z } from 'zod';
import { loadFlags, loadPlans, loadTrial } from './config.js';
import { type Actor, withTx } from './context.js';
import { DomainError } from './errors.js';

export interface AuthIdentity {
  userId: string;
  email?: string | null | undefined;
  phone?: string | null | undefined;
}

export interface UserProfile {
  id: string;
  display_name: string | null;
  email: string | null;
  phone_e164: string | null;
  phone_verified_at: string | null;
  country: string;
  language: string;
  time_zone: string;
  credits_balance: number;
  is_test: boolean;
  created_at: string;
}

export interface HouseholdSummary {
  id: string;
  name: string;
  role: string;
  is_personal: boolean;
  country: string;
  time_zone: string;
  plan_key: string;
  is_test: boolean;
}

/**
 * Create the profile and personal household on first sign-in. Idempotent: concurrent first
 * requests converge on one profile and one personal household.
 */
export async function ensureUser(sql: Sql, ident: AuthIdentity, traceId: string): Promise<UserProfile> {
  const [existing] = await sql<UserProfile[]>`select * from public.app_user where id = ${ident.userId}`;
  if (existing) return existing;
  const actor: Actor = { type: 'user', id: ident.userId, traceId };
  return withTx(sql, actor, async (tx) => {
    // No conflict target: a concurrent first request may collide on the email index before the
    // id index, and either collision means the profile is (being) created already.
    // example.test is a reserved test domain: those accounts are test users, whose test data
    // (simulated recalls, clock changes) never reaches real users.
    const isTest = /@example\.test$/i.test(ident.email ?? '');
    await tx`insert into public.app_user (id, email, is_test) values (${ident.userId}, ${ident.email ?? null}, ${isTest})
             on conflict do nothing`;
    const [created] = await tx`select 1 from public.app_user where id = ${ident.userId}`;
    if (!created) {
      // The email belongs to a different account; keep this one without it rather than fail.
      await tx`insert into public.app_user (id, email, is_test) values (${ident.userId}, null, ${isTest})
               on conflict (id) do nothing`;
    }
    const [hh] = await tx<{ id: string }[]>`
      insert into public.household (name, owner_user_id, is_personal, is_test)
      values ('My household', ${ident.userId}, true,
              coalesce((select is_test from public.app_user where id = ${ident.userId}), false))
      on conflict (owner_user_id) where is_personal and deleted_at is null do nothing
      returning id`;
    if (hh) {
      await tx`insert into public.household_member (household_id, user_id, role, joined_at)
               values (${hh.id}, ${ident.userId}, 'owner', now()) on conflict do nothing`;
    }
    const [user] = await tx<UserProfile[]>`select * from public.app_user where id = ${ident.userId}`;
    return user!;
  });
}

export const UpdateProfileInput = z
  .object({
    display_name: z.string().trim().min(1).max(100).nullable(),
    language: z.string().min(2).max(10),
    time_zone: z.string().refine((tz) => {
      try {
        new Intl.DateTimeFormat('en-US', { timeZone: tz });
        return true;
      } catch {
        return false;
      }
    }, 'invalid time zone'),
    country: z.string().regex(/^[A-Z]{2}$/),
  })
  .partial()
  .strict();

export async function updateProfile(sql: Sql, actor: Actor, input: unknown): Promise<UserProfile> {
  const parsed = UpdateProfileInput.safeParse(input);
  if (!parsed.success)
    throw new DomainError('validation_failed', 'Invalid profile', z.flattenError(parsed.error));
  if (!actor.id) throw new DomainError('unauthenticated', 'Sign in required');
  const data = parsed.data;
  if (Object.keys(data).length === 0) throw new DomainError('validation_failed', 'Nothing to update');
  if (data.country) {
    const [c] = await sql`select is_enabled from public.country_config where code = ${data.country}`;
    if (!c?.is_enabled)
      throw new DomainError('validation_failed', `Country ${data.country} is not available yet`);
  }
  return withTx(sql, actor, async (tx) => {
    const [u] = await tx<
      UserProfile[]
    >`update public.app_user set ${tx(data)} where id = ${actor.id} returning *`;
    if (!u) throw new DomainError('not_found', 'Profile not found');
    return u;
  });
}

/** Households the user is an active member of, with each household's effective plan key. */
export async function listHouseholds(sql: Sql, userId: string): Promise<HouseholdSummary[]> {
  return sql<HouseholdSummary[]>`
    select h.id, h.name, m.role, h.is_personal, h.country, h.time_zone, h.is_test,
           coalesce((select p.key from public.subscription s join public.plan p on p.id = s.plan_id
                      where s.household_id = h.id and s.status in ('trialing', 'active', 'grace', 'billing_retry')
                      order by p.sort_order desc limit 1),
                    (select key from public.plan where is_default limit 1), 'free') as plan_key
      from public.household h
      join public.household_member m on m.household_id = h.id
     where m.user_id = ${userId} and m.invite_status = 'active' and h.deleted_at is null
     order by h.is_personal desc, h.created_at`;
}

export async function getStaffRoles(sql: Sql, userId: string): Promise<string[]> {
  const rows = await sql<{ role: string }[]>`select role from public.staff_role where user_id = ${userId}`;
  return rows.map((r) => r.role);
}

/** Feature keys evaluated for the entitlement summary shown in the app. */
export async function listFeatureKeys(sql: Sql): Promise<string[]> {
  const rows = await sql<{ k: string }[]>`
    select distinct feature_key as k from public.entitlement
    union select key from public.feature_flag order by 1`;
  return rows.map((r) => r.k);
}

export interface EntitlementSummary {
  household_id: string;
  plan_key: string;
  trial_all_features: boolean;
  usage: { active_items: number };
  features: Record<string, CanResult>;
}

/** Evaluate every feature for a user in one household. The backend is the authority for all checks. */
export async function entitlementSummary(
  sql: Sql,
  user: UserProfile,
  household: HouseholdSummary,
  appVersion?: string,
): Promise<EntitlementSummary> {
  const [flags, plans, trial, keys, [usage]] = await Promise.all([
    loadFlags(sql),
    loadPlans(sql),
    loadTrial(sql),
    listFeatureKeys(sql),
    sql<{ n: number }[]>`select count(*)::int as n from public.user_item
                          where household_id = ${household.id} and deleted_at is null and status = 'active'`,
  ]);
  const subject: Subject = {
    userId: user.id,
    country: household.country,
    planKey: household.plan_key,
    appVersion,
    isTest: user.is_test || household.is_test,
  };
  const activeItems = usage?.n ?? 0;
  const ctx = { flags, plans, trial };
  const features: Record<string, CanResult> = {};
  for (const k of keys) features[k] = can(subject, k, ctx, k.endsWith('.max') ? activeItems : undefined);
  return {
    household_id: household.id,
    plan_key: household.plan_key,
    trial_all_features: !!trial?.enabled,
    usage: { active_items: activeItems },
    features,
  };
}

/** Grant a staff role. Used by the bootstrap script and by super admins. */
export async function grantStaffRole(sql: Sql, actor: Actor, userId: string, role: string): Promise<void> {
  const roles = ['super_admin', 'config_admin', 'moderator', 'support', 'read_only'];
  if (!roles.includes(role)) throw new DomainError('validation_failed', `Unknown role ${role}`);
  await withTx(sql, actor, async (tx) => {
    await tx`insert into public.staff_role (user_id, role, granted_by) values (${userId}, ${role}, ${actor.id})
             on conflict do nothing`;
  });
}
