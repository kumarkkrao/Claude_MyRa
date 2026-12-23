import type { Sql, TxSql } from '@mera/db';
import { CronExpressionParser } from 'cron-parser';
import { getSetting } from './config.js';
import { type Actor, withTx } from './context.js';

export interface ScheduleSpec {
  key: string;
  cron: string;
  tz: string;
}

/**
 * The most recent fire time of `cron` (in `tz`) that is due: later than `lastFiredAt` and not in
 * the future. With no history, only a fire time within `graceMs` of now counts, so a new or
 * restarted worker never back-fills old runs (a 4 AM schedule does not fire at 3 PM).
 * If the cron changed since the last fire, the old history no longer applies and the grace rule is used.
 */
export function dueFireTime(
  spec: ScheduleSpec,
  now: Date,
  last: { firedAt: Date; cron: string } | null,
  graceMs = 120_000,
): Date | null {
  let prev: Date;
  try {
    prev = CronExpressionParser.parse(spec.cron, { currentDate: new Date(now.getTime() + 1), tz: spec.tz })
      .prev()
      .toDate();
  } catch {
    return null;
  }
  if (prev.getTime() > now.getTime()) return null;
  if (!last || last.cron !== spec.cron) return now.getTime() - prev.getTime() <= graceMs ? prev : null;
  return prev.getTime() > last.firedAt.getTime() ? prev : null;
}

export interface RecallSourceRow {
  id: string;
  key: string;
  is_enabled: boolean;
  schedule_cron: string | null;
  schedule_tz: string | null;
  processing_mode: string;
}

/** Every schedule the worker manages, resolved from configuration. */
export async function loadSchedules(sql: Sql): Promise<(ScheduleSpec & { sourceId?: string })[]> {
  const [recallCron, recallTz, expiryCron, expiryTz, sources] = await Promise.all([
    getSetting<string>(sql, 'recall.run.cron', '0 4 * * *'),
    getSetting<string>(sql, 'recall.run.tz', 'America/New_York'),
    getSetting<string>(sql, 'expiry.run.cron', '0 4 * * *'),
    getSetting<string>(sql, 'expiry.run.tz', 'America/New_York'),
    sql<RecallSourceRow[]>`select id, key, is_enabled, schedule_cron, schedule_tz, processing_mode
                            from public.recall_source where is_enabled and adapter_key <> 'push' order by key`,
  ]);
  return [
    { key: 'expiry', cron: expiryCron, tz: expiryTz },
    ...sources.map((s) => ({
      key: `recall:${s.key}`,
      cron: s.schedule_cron ?? recallCron,
      tz: s.schedule_tz ?? recallTz,
      sourceId: s.id,
    })),
  ];
}

/**
 * Claim a fire time for a schedule. Returns true only for the single caller that advances the
 * state, so concurrent workers cannot both start the same run.
 */
export async function claimFireTime(sql: Sql, spec: ScheduleSpec, firedAt: Date): Promise<boolean> {
  const rows = await sql`
    insert into public.scheduler_state (key, last_fired_at, last_cron) values (${spec.key}, ${firedAt}, ${spec.cron})
    on conflict (key) do update set last_fired_at = excluded.last_fired_at, last_cron = excluded.last_cron, updated_at = now()
      where public.scheduler_state.last_fired_at < excluded.last_fired_at or public.scheduler_state.last_cron <> excluded.last_cron
    returning key`;
  return rows.length === 1;
}

export async function lastFire(sql: Sql, key: string): Promise<{ firedAt: Date; cron: string } | null> {
  const [r] = await sql<{ last_fired_at: Date; last_cron: string }[]>`
    select last_fired_at, last_cron from public.scheduler_state where key = ${key}`;
  return r ? { firedAt: r.last_fired_at, cron: r.last_cron } : null;
}

/** Record a recall run (idempotent per source and fire time). Returns the run id, or null if it already existed. */
export async function createRecallRun(
  sql: Sql,
  actor: Actor,
  sourceId: string,
  trigger: 'schedule' | 'manual' | 'immediate' | 'replay' | 'simulate',
  scheduledFor: Date | null,
): Promise<string | null> {
  return withTx(sql, actor, async (tx) => {
    const [r] = await tx<{ id: string }[]>`
      insert into public.recall_run (source_id, trigger, scheduled_for, trace_id)
      values (${sourceId}, ${trigger}, ${scheduledFor}, ${actor.traceId})
      on conflict (source_id, scheduled_for) where trigger = 'schedule' do nothing
      returning id`;
    return r?.id ?? null;
  });
}

/** When a source's next scheduled run is due (its own schedule, or the global recall schedule). */
export async function nextRecallRunAt(sql: Sql | TxSql, sourceId: string): Promise<Date> {
  const [src] = await sql<{ schedule_cron: string | null; schedule_tz: string | null }[]>`
    select schedule_cron, schedule_tz from public.recall_source where id = ${sourceId}`;
  const cron = src?.schedule_cron ?? (await getSetting<string>(sql, 'recall.run.cron', '0 4 * * *'));
  const tz = src?.schedule_tz ?? (await getSetting<string>(sql, 'recall.run.tz', 'America/New_York'));
  try {
    return CronExpressionParser.parse(cron, { currentDate: new Date(), tz }).next().toDate();
  } catch {
    return new Date();
  }
}
