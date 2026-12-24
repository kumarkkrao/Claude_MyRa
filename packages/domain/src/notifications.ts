import type { Sql, TxSql } from '@mera/db';
import { can } from '@mera/config-engine';
import { z } from 'zod';
import { getSetting, loadFlags, loadPlans, loadTrial } from './config.js';
import { type Actor, withTx } from './context.js';
import { DomainError } from './errors.js';

export const CHANNELS = ['inapp', 'push', 'email', 'sms'] as const;
export type Channel = (typeof CHANNELS)[number];

export interface EventInput {
  type: string;
  dedupeKey: string;
  householdId: string | null;
  /** Variables for the templates plus what the app needs to open the right screen. */
  payload: Record<string, unknown>;
  priority?: number;
  isTest?: boolean;
  traceId?: string | null;
  /** Send only to these users (default: every active member of the household). */
  userIds?: string[];
  /** Force these channels (channel tests), ignoring preferences. */
  channels?: Channel[];
}

/** Replace {{name}} with the payload's values. Unknown variables become empty. */
export function renderTemplate(text: string | null, vars: Record<string, unknown>): string | null {
  if (text == null) return null;
  return text.replace(/\{\{\s*([a-z0-9_]+)\s*\}\}/gi, (_m, k: string) => {
    const v = vars[k];
    return v == null ? '' : String(v);
  });
}

interface Recipient {
  user_id: string;
  email: string | null;
  language: string;
  country: string;
  is_test: boolean;
  plan_key: string;
  has_push: boolean;
}

/**
 * Record an event and plan its notifications in one go: the event row (unique by dedupe key, so
 * the same alert is never planned twice), then one notification per recipient and channel.
 * In-app notifications are delivered at once; push, email and SMS are queued for the worker.
 * Returns the event id, or null when this event was already recorded.
 */
export async function emitEvent(tx: TxSql, e: EventInput): Promise<string | null> {
  const [ev] = await tx<{ id: string }[]>`
    insert into public.notification_event (event_type, dedupe_key, household_id, payload, priority, trace_id, is_test)
    values (${e.type}, ${e.dedupeKey}, ${e.householdId}, ${tx.json(e.payload as never)}, ${e.priority ?? 5},
            ${e.traceId ?? null}, ${e.isTest ?? false})
    on conflict (dedupe_key) do nothing returning id`;
  if (!ev) return null;
  await planEvent(tx, ev.id, e);
  return ev.id;
}

async function planEvent(tx: TxSql, eventId: string, e: EventInput): Promise<void> {
  const recipients = await tx<Recipient[]>`
    select u.id as user_id, u.email, u.language, coalesce(h.country, u.country) as country, u.is_test,
           coalesce((select p.key from public.subscription s join public.plan p on p.id = s.plan_id
                      where s.household_id = h.id and s.status in ('trialing', 'active', 'grace', 'billing_retry')
                      order by p.sort_order desc limit 1),
                    (select key from public.plan where is_default limit 1), 'free') as plan_key,
           exists (select 1 from public.push_token t where t.user_id = u.id and t.invalidated_at is null) as has_push
      from public.app_user u
      left join public.household h on h.id = ${e.householdId}
     where u.deleted_at is null
       and (${e.userIds ?? null}::uuid[] is not null and u.id = any(${e.userIds ?? null}::uuid[])
            or ${e.userIds ?? null}::uuid[] is null and exists (
              select 1 from public.household_member m
               where m.household_id = ${e.householdId} and m.user_id = u.id and m.invite_status = 'active'))`;
  if (!recipients.length) return;
  const [defaults, flags, plans, trial, prefs, optOuts, templates] = await Promise.all([
    getSetting<Record<string, Channel[]>>(tx, 'notify.default_channels', {}),
    loadFlags(tx),
    loadPlans(tx),
    loadTrial(tx),
    tx<{ user_id: string; channel: Channel; enabled: boolean }[]>`
      select user_id, channel, enabled from public.notification_preference
       where event_type = ${e.type} and user_id in ${tx(recipients.map((r) => r.user_id))}`,
    tx<{ address: string }[]>`select address from public.opt_out where channel = 'email'`,
    tx<
      {
        id: string;
        channel: Channel;
        language: string;
        country: string | null;
        subject: string | null;
        body: string;
        body_html: string | null;
        version: number;
      }[]
    >`
      select id, channel, language, country, subject, body, body_html, version from public.notification_template
       where event_type = ${e.type} and is_active`,
  ]);
  const optedOut = new Set(optOuts.map((o) => o.address.toLowerCase()));
  for (const r of recipients) {
    const chosen = new Set<Channel>(e.channels ?? defaults[e.type] ?? ['inapp']);
    if (!e.channels) {
      for (const p of prefs.filter((x) => x.user_id === r.user_id)) {
        if (p.enabled) chosen.add(p.channel);
        else chosen.delete(p.channel);
      }
      chosen.add('inapp'); // the bell inbox is always on
    }
    const subject = { userId: r.user_id, country: r.country, planKey: r.plan_key, isTest: r.is_test };
    for (const channel of chosen) {
      const tpl =
        templates.find(
          (t) => t.channel === channel && t.language === r.language && t.country === r.country,
        ) ??
        templates.find((t) => t.channel === channel && t.language === r.language && !t.country) ??
        templates.find((t) => t.channel === channel && t.language === 'en' && !t.country);
      let status: 'queued' | 'sent' | 'suppressed' = channel === 'inapp' ? 'sent' : 'queued';
      let error: string | null = null;
      if (!tpl) [status, error] = ['suppressed', `no ${channel} template for ${e.type}`];
      else if (!can(subject, `channel.${channel}`, { flags, plans, trial }).allowed)
        [status, error] = ['suppressed', 'not in plan'];
      else if (channel === 'push' && !r.has_push) [status, error] = ['suppressed', 'no registered device'];
      else if (channel === 'email' && !r.email) [status, error] = ['suppressed', 'no email address'];
      else if (channel === 'email' && optedOut.has(r.email!.toLowerCase()))
        [status, error] = ['suppressed', 'unsubscribed'];
      else if (channel === 'sms') [status, error] = ['suppressed', 'SMS arrives in Phase 4'];
      const rendered = tpl
        ? {
            subject: renderTemplate(tpl.subject, e.payload),
            body: renderTemplate(tpl.body, e.payload),
            body_html: renderTemplate(tpl.body_html, e.payload),
            data: e.payload,
          }
        : { data: e.payload };
      await tx`
        insert into public.notification (event_id, user_id, channel, status, template_id, template_version, rendered,
                                         error, sent_at, delivered_at, trace_id, is_test)
        values (${eventId}, ${r.user_id}, ${channel}, ${status}, ${tpl?.id ?? null}, ${tpl?.version ?? null},
                ${tx.json(rendered as never)}, ${error}, ${status === 'sent' ? new Date() : null},
                ${status === 'sent' ? new Date() : null}, ${e.traceId ?? null}, ${e.isTest ?? r.is_test})
        on conflict (user_id, event_id, channel) do nothing`;
    }
  }
}

export interface InboxEntry {
  id: string;
  event_type: string;
  title: string | null;
  body: string | null;
  data: Record<string, unknown>;
  queued_at: string;
  read_at: string | null;
}

/** The bell inbox: in-app notifications, newest first. */
export async function listInbox(
  sql: Sql,
  userId: string,
  opts: { unreadOnly?: boolean; type?: string; limit?: number; before?: string } = {},
): Promise<{ entries: InboxEntry[]; unread: number }> {
  const limit = Math.min(opts.limit ?? 50, 100);
  const entries = await sql<InboxEntry[]>`
    select n.id, e.event_type, n.rendered ->> 'subject' as title, n.rendered ->> 'body' as body,
           coalesce(n.rendered -> 'data', '{}') as data, n.queued_at, n.read_at
      from public.notification n join public.notification_event e on e.id = n.event_id
     where n.user_id = ${userId} and n.channel = 'inapp'
       and (${!!opts.unreadOnly} = false or n.read_at is null)
       and (${opts.type ?? null}::text is null or e.event_type like ${(opts.type ?? '') + '%'})
       and (${opts.before ?? null}::timestamptz is null or n.queued_at < ${opts.before ?? null})
     order by n.queued_at desc limit ${limit}`;
  return { entries, unread: await unreadCount(sql, userId) };
}

export async function unreadCount(sql: Sql, userId: string): Promise<number> {
  const [r] = await sql<{ n: number }[]>`
    select count(*)::int as n from public.notification where user_id = ${userId} and channel = 'inapp' and read_at is null`;
  return r?.n ?? 0;
}

export const MarkReadInput = z.union([
  z.object({ ids: z.array(z.uuid()).min(1).max(200) }),
  z.object({ all: z.literal(true) }),
]);

export async function markRead(sql: Sql, actor: Actor, raw: unknown): Promise<number> {
  if (!actor.id) throw new DomainError('unauthenticated', 'Sign in required');
  const parsed = MarkReadInput.safeParse(raw);
  if (!parsed.success) throw new DomainError('validation_failed', 'Give ids or all: true');
  const input = parsed.data;
  return withTx(sql, actor, async (tx) => {
    const rows =
      'all' in input
        ? await tx`update public.notification set read_at = now(), opened_at = coalesce(opened_at, now())
                    where user_id = ${actor.id} and channel = 'inapp' and read_at is null returning id`
        : await tx`update public.notification set read_at = now(), opened_at = coalesce(opened_at, now())
                    where user_id = ${actor.id} and channel = 'inapp' and read_at is null and id in ${tx(input.ids)} returning id`;
    return rows.length;
  });
}

export const PushTokenInput = z.object({
  token: z.string().regex(/^(ExponentPushToken|ExpoPushToken)\[[^\]]+\]$/, 'Not an Expo push token'),
  platform: z.enum(['ios', 'android']),
  device_id: z.string().max(200).nullish(),
  app_version: z.string().max(50).nullish(),
});

/** Register this device for push. A token moving to another account leaves the old one. */
export async function registerPushToken(sql: Sql, actor: Actor, raw: unknown): Promise<void> {
  if (!actor.id) throw new DomainError('unauthenticated', 'Sign in required');
  const parsed = PushTokenInput.safeParse(raw);
  if (!parsed.success)
    throw new DomainError('validation_failed', 'Invalid push token', z.flattenError(parsed.error));
  const t = parsed.data;
  await withTx(sql, actor, async (tx) => {
    await tx`
      insert into public.push_token (user_id, expo_token, platform, device_id, app_version)
      values (${actor.id}, ${t.token}, ${t.platform}, ${t.device_id ?? null}, ${t.app_version ?? null})
      on conflict (expo_token) do update set user_id = excluded.user_id, platform = excluded.platform,
        device_id = excluded.device_id, app_version = excluded.app_version, last_seen_at = now(), invalidated_at = null`;
  });
}

export async function unregisterPushToken(sql: Sql, actor: Actor, token: string): Promise<void> {
  if (!actor.id) throw new DomainError('unauthenticated', 'Sign in required');
  await withTx(sql, actor, async (tx) => {
    await tx`update public.push_token set invalidated_at = now() where expo_token = ${token} and user_id = ${actor.id}`;
  });
}

// --- Delivery (used by the worker) ----------------------------------------------------------------

export interface DueNotification {
  id: string;
  user_id: string;
  event_id: string;
  channel: Channel;
  rendered: {
    subject?: string | null;
    body?: string | null;
    body_html?: string | null;
    data?: Record<string, unknown>;
  };
  attempt_count: number;
  is_test: boolean;
  email: string | null;
  event_type: string;
  priority: number;
}

/**
 * Claim queued notifications that are due, oldest and most urgent first. Claimed rows are leased
 * for two minutes, so a crashed worker's batch is retried and two workers never send the same one.
 */
export async function claimDueNotifications(sql: Sql, limit = 50): Promise<DueNotification[]> {
  return sql<DueNotification[]>`
    with due as (
      select n.user_id, n.id from public.notification n
       where n.status = 'queued' and n.next_attempt_at <= now()
       order by n.next_attempt_at limit ${limit} for update of n skip locked)
    update public.notification n set next_attempt_at = now() + interval '2 minutes', attempt_count = n.attempt_count + 1
      from due, public.app_user u, public.notification_event e
     where n.user_id = due.user_id and n.id = due.id and u.id = n.user_id and e.id = n.event_id
    returning n.id, n.user_id, n.event_id, n.channel, n.rendered, n.attempt_count, n.is_test, u.email,
              e.event_type, e.priority`;
}

export async function markNotificationSent(
  sql: Sql,
  n: Pick<DueNotification, 'id' | 'user_id'>,
  providerRef: string | null,
  costMicros?: number,
): Promise<void> {
  await sql`update public.notification set status = 'sent', sent_at = now(), provider_ref = ${providerRef},
              cost_micros = ${costMicros ?? null}, error = null
             where user_id = ${n.user_id} and id = ${n.id}`;
}

export async function markNotificationDelivered(sql: Sql, providerRef: string): Promise<void> {
  await sql`update public.notification set status = 'delivered', delivered_at = now()
             where provider_ref = ${providerRef} and status = 'sent'`;
}

/**
 * Record a failed attempt. Retries with exponential backoff (app_setting notify.retry); after
 * notify.fallback_after_failures failures the next channel in notify.fallback_order is tried;
 * after max_attempts the notification is marked failed. `permanent` skips the retries (for
 * example an invalid push token).
 */
export async function markNotificationFailed(
  sql: Sql,
  n: DueNotification,
  error: string,
  permanent = false,
): Promise<void> {
  const retry = await getSetting(sql, 'notify.retry', {
    max_attempts: 5,
    base_seconds: 30,
    max_seconds: 3600,
  });
  const fallbackAfter = await getSetting<number>(sql, 'notify.fallback_after_failures', 3);
  const order = await getSetting<Channel[]>(sql, 'notify.fallback_order', ['push', 'email', 'sms']);
  const giveUp = permanent || n.attempt_count >= retry.max_attempts;
  const delay = Math.min(retry.max_seconds, retry.base_seconds * 2 ** Math.max(0, n.attempt_count - 1));
  await withTx(sql, { type: 'system', id: null, traceId: n.event_id }, async (tx) => {
    await tx`update public.notification
                set status = ${giveUp ? 'failed' : 'queued'}, error = ${error.slice(0, 1000)},
                    next_attempt_at = now() + ${delay} * interval '1 second'
              where user_id = ${n.user_id} and id = ${n.id}`;
    if (giveUp || n.attempt_count === fallbackAfter) {
      // Fall back to the next channel the user has not already got this event on.
      const [have] = await tx<{ channels: Channel[] }[]>`
        select array_agg(channel) as channels from public.notification where user_id = ${n.user_id} and event_id = ${n.event_id}`;
      const next = order
        .slice(order.indexOf(n.channel) + 1)
        .find((c) => c !== 'sms' && !have?.channels.includes(c));
      if (next) {
        await tx`
          insert into public.notification (event_id, user_id, channel, status, rendered, fallback_of_id, is_test)
          select n.event_id, n.user_id, ${next}, case when ${next} = 'email' and u.email is null then 'suppressed' else 'queued' end,
                 n.rendered, n.id, n.is_test
            from public.notification n join public.app_user u on u.id = n.user_id
           where n.user_id = ${n.user_id} and n.id = ${n.id}
          on conflict (user_id, event_id, channel) do nothing`;
        await tx`update public.notification set status = case when status = 'failed' then 'fallback' else status end
                  where user_id = ${n.user_id} and id = ${n.id}`;
      }
    }
  });
}

export async function invalidatePushToken(sql: Sql, token: string): Promise<void> {
  await sql`update public.push_token set invalidated_at = now() where expo_token = ${token}`;
}

export async function activePushTokens(sql: Sql, userId: string): Promise<string[]> {
  const rows = await sql<{ expo_token: string }[]>`
    select expo_token from public.push_token where user_id = ${userId} and invalidated_at is null order by last_seen_at desc limit 10`;
  return rows.map((r) => r.expo_token);
}

/**
 * Channel test: send a test message to one user on the chosen channels (all by default) and
 * return the notification rows so their delivery status can be followed.
 */
export async function sendTestAlert(sql: Sql, actor: Actor, userId: string, channels?: Channel[]) {
  const sentAt = new Date().toISOString();
  return withTx(sql, actor, async (tx) => {
    const eventId = await emitEvent(tx, {
      type: 'test',
      dedupeKey: `test:${userId}:${sentAt}:${actor.traceId}`,
      householdId: null,
      userIds: [userId],
      channels: channels ?? ['inapp', 'push', 'email'],
      isTest: true,
      traceId: actor.traceId,
      payload: { sent_at: sentAt },
    });
    return tx<{ id: string; channel: string; status: string; error: string | null }[]>`
      select id, channel, status, error from public.notification where user_id = ${userId} and event_id = ${eventId}
       order by channel`;
  });
}

/** The kinds of message a person can choose channels for, in the order the app shows them. */
export const PREFERENCE_EVENTS = [
  'recall.exact',
  'recall.likely',
  'recall.possible',
  'expiry.reminder',
  'import.email',
  'coupon.offer',
  'feedback.reply',
] as const;
/** Channels a person can switch (the in-app inbox is always on; SMS arrives in Phase 4). */
export const PREFERENCE_CHANNELS = ['push', 'email'] as const;

export interface NotificationPreference {
  event_type: (typeof PREFERENCE_EVENTS)[number];
  channel: (typeof PREFERENCE_CHANNELS)[number];
  enabled: boolean;
  /** true when the person has not chosen and the default applies. */
  is_default: boolean;
}

/** Each kind of message × channel: the person's choice, or the default from `notify.default_channels`. */
export async function getNotificationPreferences(sql: Sql, actor: Actor): Promise<NotificationPreference[]> {
  if (actor.type !== 'user' || !actor.id) throw new DomainError('unauthenticated', 'Sign in required');
  const defaults = await getSetting<Record<string, Channel[]>>(sql, 'notify.default_channels', {});
  const rows = await sql<{ event_type: string; channel: string; enabled: boolean }[]>`
    select event_type, channel, enabled from public.notification_preference where user_id = ${actor.id}`;
  return PREFERENCE_EVENTS.flatMap((event_type) =>
    PREFERENCE_CHANNELS.map((channel) => {
      const own = rows.find((r) => r.event_type === event_type && r.channel === channel);
      return {
        event_type,
        channel,
        enabled: own ? own.enabled : (defaults[event_type] ?? ['inapp']).includes(channel),
        is_default: !own,
      };
    }),
  );
}

export const SetPreferencesInput = z.object({
  preferences: z
    .array(
      z.object({
        event_type: z.enum(PREFERENCE_EVENTS),
        channel: z.enum(PREFERENCE_CHANNELS),
        enabled: z.boolean(),
      }),
    )
    .min(1)
    .max(20),
});

export async function setNotificationPreferences(
  sql: Sql,
  actor: Actor,
  raw: unknown,
): Promise<NotificationPreference[]> {
  if (actor.type !== 'user' || !actor.id) throw new DomainError('unauthenticated', 'Sign in required');
  const input = SetPreferencesInput.parse(raw);
  for (const p of input.preferences)
    await sql`
      insert into public.notification_preference (user_id, event_type, channel, enabled)
      values (${actor.id}, ${p.event_type}, ${p.channel}, ${p.enabled})
      on conflict (user_id, event_type, channel) do update set enabled = excluded.enabled, updated_at = now()`;
  return getNotificationPreferences(sql, actor);
}
