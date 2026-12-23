import type { Sql } from '@mera/db';
import { getSetting } from './config.js';
import type { Actor } from './context.js';
import { DomainError } from './errors.js';
import { getRecall } from './recalls.js';
import { enqueueTask } from './runs.js';

/** Read models for the console's pipeline and test-tool pages. Staff only (checked by the API). */

export async function adminRecall(sql: Sql, id: string) {
  const recall = await getRecall(sql, id);
  const matches = await sql`
    select m.id, m.match_level as level, m.score, m.matched_fields, m.reason, m.status, m.household_id, m.user_item_id,
           m.recall_revision_notified, m.matched_at, m.rescored_at, h.name as household_name, h.is_test as household_is_test,
           trim(coalesce(p.brand || ' ', '') || p.name) as item_label, i.lot,
           (select json_agg(json_build_object('event', e.event, 'from', e.from_level, 'to', e.to_level, 'at', e.at) order by e.at)
              from public.recall_match_event e where e.match_id = m.id) as history
      from public.recall_match m
      join public.household h on h.id = m.household_id
      join public.user_item i on i.household_id = m.household_id and i.id = m.user_item_id
      join public.catalog_product p on p.id = i.catalog_product_id
     where m.recall_id = ${id}
     order by m.score desc limit 500`;
  return { ...recall, matches };
}

export async function requestRematch(sql: Sql, actor: Actor, recallId: string) {
  const [r] = await sql`select 1 from public.recall where id = ${recallId}`;
  if (!r) throw new DomainError('not_found', 'Recall not found');
  return enqueueTask(sql, 'match.recall', { recallId }, { traceId: actor.traceId, requestedBy: actor.id });
}

export async function listSources(sql: Sql) {
  return sql`
    select s.id, s.key, s.name, s.adapter_key, s.countries, s.is_enabled, s.is_test, s.schedule_cron, s.schedule_tz,
           s.processing_mode, s.trust_level, s.expected_max_quiet_hours, s.config, s.last_run_at, s.last_success_at, s.consecutive_errors,
           (select count(*)::int from public.recall r where r.source_id = s.id) as recall_count,
           (select row_to_json(x) from (select id, trigger, status, error, created_at, completed_at, fetched_count, new_count,
                                               updated_count, matched_count, notified_count
                                          from public.recall_run where source_id = s.id order by created_at desc limit 1) x) as last_run
      from public.recall_source s order by s.is_test, s.key`;
}

export async function listRuns(sql: Sql, opts: { sourceKey?: string; limit?: number } = {}) {
  return sql`
    select r.id, s.key as source_key, r.trigger, r.status, r.error, r.scheduled_for, r.created_at, r.started_at, r.completed_at,
           r.fetched_count, r.new_count, r.updated_count, r.matched_count, r.notified_count, r.trace_id,
           r.payload ? 'backfill' as backfill, r.payload ->> 'until' as until,
           extract(epoch from (r.completed_at - r.created_at))::float as seconds
      from public.recall_run r join public.recall_source s on s.id = r.source_id
     where (${opts.sourceKey ?? null}::text is null or s.key = ${opts.sourceKey ?? null})
     order by r.created_at desc limit ${Math.min(opts.limit ?? 50, 200)}`;
}

export async function listRawRecords(
  sql: Sql,
  opts: { sourceKey?: string; q?: string; limit?: number } = {},
) {
  return sql`
    select r.id, s.key as source_key, r.source_record_id, r.received_via, r.received_at, r.processed_at,
           left(r.payload::text, 300) as preview
      from public.raw_recall_record r join public.recall_source s on s.id = r.source_id
     where not s.is_test
       and (${opts.sourceKey ?? null}::text is null or s.key = ${opts.sourceKey ?? null})
       and (${opts.q ?? null}::text is null or r.source_record_id ilike ${'%' + (opts.q ?? '') + '%'}
            or r.payload::text ilike ${'%' + (opts.q ?? '') + '%'})
     order by r.received_at desc limit ${Math.min(opts.limit ?? 50, 200)}`;
}

/** Test accounts and their households, with each household's moved clock. */
export async function listTestHouseholds(sql: Sql) {
  return sql`
    select h.id, h.name, h.time_zone, (h.clock_offset_seconds / 86400.0)::float8 as clock_offset_days,
           ((now() + h.clock_offset_seconds * interval '1 second') at time zone h.time_zone)::date::text as household_today,
           (select json_agg(json_build_object('user_id', u.id, 'email', u.email, 'role', m.role))
              from public.household_member m join public.app_user u on u.id = m.user_id where m.household_id = h.id) as members,
           (select count(*)::int from public.user_item i where i.household_id = h.id and i.deleted_at is null) as items,
           (select count(*)::int from public.push_token t join public.household_member m on m.user_id = t.user_id
             where m.household_id = h.id and t.invalidated_at is null) as push_devices
      from public.household h where h.is_test and h.deleted_at is null order by h.created_at desc limit 200`;
}

export async function findUserForTest(
  sql: Sql,
  emailOrId: string,
): Promise<{ id: string; is_test: boolean }> {
  const v = emailOrId.trim();
  const [u] = await sql<{ id: string; is_test: boolean }[]>`
    select id, is_test from public.app_user
     where ${/^[0-9a-f-]{36}$/i.test(v) ? sql`id = ${v}::uuid` : sql`lower(email) = lower(${v})`}`;
  if (!u) throw new DomainError('not_found', 'No user with that email or id');
  return u;
}

export async function assertHarness(sql: Sql): Promise<void> {
  if (!(await getSetting<boolean>(sql, 'harness.enabled', false)))
    throw new DomainError('forbidden', 'Test tools are switched off (app setting harness.enabled)');
}

export async function listNotifications(
  sql: Sql,
  opts: { channel?: string; userId?: string; status?: string; limit?: number } = {},
) {
  return sql`
    select n.id, n.user_id, u.email, n.channel, n.status, n.error, n.attempt_count, n.provider_ref, n.rendered,
           n.queued_at, n.sent_at, n.delivered_at, n.read_at, n.is_test, e.event_type, e.dedupe_key, n.fallback_of_id
      from public.notification n join public.notification_event e on e.id = n.event_id join public.app_user u on u.id = n.user_id
     where (${opts.channel ?? null}::text is null or n.channel = ${opts.channel ?? null})
       and (${opts.userId ?? null}::uuid is null or n.user_id = ${opts.userId ?? null})
       and (${opts.status ?? null}::text is null or n.status = ${opts.status ?? null})
     order by n.queued_at desc limit ${Math.min(opts.limit ?? 100, 500)}`;
}

export async function listAdminAlerts(sql: Sql, opts: { open?: boolean } = {}) {
  return sql`
    select id, kind, severity, entity_type, entity_id, message, at, acknowledged_at, acknowledged_by
      from public.admin_alert where (${opts.open ?? false} = false or acknowledged_at is null)
     order by at desc limit 200`;
}

export async function acknowledgeAlert(sql: Sql, actor: Actor, id: string): Promise<void> {
  const [a] = await sql`update public.admin_alert set acknowledged_at = now(), acknowledged_by = ${actor.id}
                         where id = ${id} returning id`;
  if (!a) throw new DomainError('not_found', 'Alert not found');
}

/** Worker queue status: what is waiting, running or failed, and when the worker last finished something. */
export async function workerStatus(sql: Sql) {
  const [counts] = await sql`
    select count(*) filter (where status = 'pending' and run_after <= now())::int as due,
           count(*) filter (where status = 'pending' and run_after > now())::int as scheduled,
           count(*) filter (where status = 'running')::int as running,
           count(*) filter (where status = 'failed' and completed_at > now() - interval '1 day')::int as failed_24h,
           max(completed_at) as last_completed_at
      from public.worker_task`;
  const [delivery] = await sql`
    select count(*) filter (where status = 'queued')::int as queued, min(next_attempt_at) filter (where status = 'queued') as next_due
      from public.notification where queued_at > now() - interval '7 days'`;
  const failures = await sql`
    select id, kind, attempts, last_error, completed_at from public.worker_task
     where status = 'failed' order by completed_at desc limit 20`;
  return { ...counts, delivery: delivery ?? null, failures: [...failures] } as Record<string, unknown>;
}

const pct = (xs: number[], p: number) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return Math.round(s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]! * 10) / 10;
};
const stats = (xs: number[]) => ({
  count: xs.length,
  p50: pct(xs, 50),
  p95: pct(xs, 95),
  max: xs.length ? Math.max(...xs) : null,
});

/**
 * Latency report, in seconds, for the last `hours`:
 * - run_to_push / run_to_inapp: a run being requested (or its schedule firing) until the alert is
 *   sent; the spec's target for a simulated recall is under 2 minutes.
 * - item_to_inapp: an item being saved until its recall alert is in the inbox (target under 60 s).
 * - push_delivery: push accepted until the device receipt says delivered.
 * - by run: each recent run with its slowest push.
 */
export async function latencyReport(sql: Sql, hours = 24) {
  const rows = await sql<{ kind: string; seconds: number }[]>`
    with ev as (
      select e.id, e.payload ->> 'match_id' as match_id, (e.payload ->> 'item_id') as item_id, e.created_at
        from public.notification_event e
       where e.event_type like 'recall.%' and e.created_at > now() - ${hours} * interval '1 hour'),
    m as (
      select ev.id as event_id, r.id as recall_id, i.created_at as item_created_at, i.updated_at as item_updated_at,
             coalesce(rr.scheduled_for, rr.created_at) as run_at, m.matched_at
        from ev join public.recall_match m on m.id::text = ev.match_id
        join public.recall r on r.id = m.recall_id
        join public.user_item i on i.household_id = m.household_id and i.id = m.user_item_id
        left join public.raw_recall_record raw on raw.id = r.raw_record_id
        left join public.recall_run rr on rr.id = raw.run_id)
    select case when n.channel = 'push' then 'run_to_push' else 'run_to_inapp' end as kind,
           extract(epoch from (n.sent_at - m.run_at))::float as seconds
      from m join public.notification n on n.event_id = m.event_id
     where n.channel in ('push', 'inapp') and n.sent_at is not null and m.run_at is not null and m.item_created_at <= m.run_at
    union all
    select 'item_to_inapp', extract(epoch from (n.sent_at - greatest(m.item_created_at, m.item_updated_at)))::float
      from m join public.notification n on n.event_id = m.event_id
     where n.channel = 'inapp' and (m.run_at is null or m.item_created_at > m.run_at)
       and n.sent_at >= greatest(m.item_created_at, m.item_updated_at)
    union all
    select 'push_delivery', extract(epoch from (n.delivered_at - n.sent_at))::float
      from public.notification n
     where n.channel = 'push' and n.delivered_at is not null and n.sent_at > now() - ${hours} * interval '1 hour'`;
  const by = (k: string) => rows.filter((r) => r.kind === k).map((r) => Number(r.seconds));
  const runs = await sql`
    select rr.id, s.key as source_key, rr.trigger, rr.status, coalesce(rr.scheduled_for, rr.created_at) as run_at,
           extract(epoch from (rr.completed_at - coalesce(rr.scheduled_for, rr.created_at)))::float as run_seconds,
           rr.new_count, rr.matched_count, rr.notified_count,
           (select extract(epoch from (max(n.sent_at) - coalesce(rr.scheduled_for, rr.created_at)))::float
              from public.raw_recall_record raw
              join public.recall r on r.raw_record_id = raw.id
              join public.recall_match m on m.recall_id = r.id
              join public.notification_event e on e.payload ->> 'match_id' = m.id::text
              join public.notification n on n.event_id = e.id and n.channel = 'push'
             where raw.run_id = rr.id) as slowest_push_seconds
      from public.recall_run rr join public.recall_source s on s.id = rr.source_id
     where rr.created_at > now() - ${hours} * interval '1 hour'
     order by rr.created_at desc limit 50`;
  return {
    hours,
    targets: { item_to_inapp: 60, run_to_push: 120 },
    run_to_push: stats(by('run_to_push')),
    run_to_inapp: stats(by('run_to_inapp')),
    item_to_inapp: stats(by('item_to_inapp')),
    push_delivery: stats(by('push_delivery')),
    runs,
  };
}
