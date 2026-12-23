import type { Sql, TxSql } from '@mera/db';
import { type Actor, withTx } from './context.js';
import { DomainError } from './errors.js';
import { getSource } from './recalls.js';

export type TaskKind = 'recall.run' | 'match.recall' | 'expiry.run' | 'source.watchdog' | 'imports.purge';

export interface WorkerTask {
  id: string;
  kind: TaskKind;
  payload: Record<string, unknown>;
  attempts: number;
  max_attempts: number;
  trace_id: string | null;
}

/** Ask the worker to do something. A second request with the same dedupe key is ignored. */
export async function enqueueTask(
  sql: Sql | TxSql,
  kind: TaskKind,
  payload: Record<string, unknown>,
  opts: {
    dedupeKey?: string;
    runAfter?: Date;
    traceId?: string;
    requestedBy?: string | null;
    maxAttempts?: number;
  } = {},
): Promise<string | null> {
  const [t] = await sql<{ id: string }[]>`
    insert into public.worker_task (kind, payload, dedupe_key, run_after, trace_id, requested_by, max_attempts)
    values (${kind}, ${sql.json(payload as never)}, ${opts.dedupeKey ?? null}, ${opts.runAfter ?? new Date()},
            ${opts.traceId ?? null}, ${opts.requestedBy ?? null}, ${opts.maxAttempts ?? 5})
    on conflict (dedupe_key) do nothing returning id`;
  return t?.id ?? null;
}

/**
 * Claim the next due task. A running task whose lease expired (its worker crashed) is claimed
 * again. FOR UPDATE SKIP LOCKED lets any number of workers share the queue.
 */
export async function claimTask(
  sql: Sql,
  kinds?: TaskKind[],
  leaseSeconds = 600,
): Promise<WorkerTask | null> {
  const [t] = await sql<WorkerTask[]>`
    update public.worker_task w set status = 'running', attempts = w.attempts + 1,
           locked_until = now() + ${leaseSeconds} * interval '1 second', started_at = coalesce(w.started_at, now())
     where w.id = (
       select id from public.worker_task
        where ((status = 'pending' and run_after <= now()) or (status = 'running' and locked_until < now()))
          and (${kinds ?? null}::text[] is null or kind = any(${kinds ?? null}::text[]))
        order by run_after limit 1 for update skip locked)
    returning w.id, w.kind, w.payload, w.attempts, w.max_attempts, w.trace_id`;
  return t ?? null;
}

export async function completeTask(sql: Sql, id: string, result: unknown = null): Promise<void> {
  await sql`update public.worker_task set status = 'done', completed_at = now(), locked_until = null,
              result = ${sql.json((result ?? null) as never)}, last_error = null where id = ${id}`;
}

/** Record a failure: retried with exponential backoff, or marked failed after max_attempts. */
export async function failTask(sql: Sql, task: WorkerTask, error: string): Promise<void> {
  const final = task.attempts >= task.max_attempts;
  const delay = Math.min(3600, 15 * 2 ** (task.attempts - 1));
  await sql`update public.worker_task
               set status = ${final ? 'failed' : 'pending'}, last_error = ${error.slice(0, 2000)}, locked_until = null,
                   run_after = now() + ${delay} * interval '1 second', completed_at = ${final ? new Date() : null}
             where id = ${task.id}`;
}

export interface RecallRun {
  id: string;
  source_id: string;
  trigger: 'schedule' | 'manual' | 'immediate' | 'replay' | 'simulate';
  scheduled_for: Date | null;
  payload: Record<string, unknown>;
  status: string;
  trace_id: string | null;
}

/**
 * Start a run of one source outside its schedule ("run now", replay or simulate). The run row and
 * its task are created together, so the worker picks it up within a couple of seconds.
 */
export async function requestRecallRun(
  sql: Sql,
  actor: Actor,
  sourceKey: string,
  trigger: 'manual' | 'immediate' | 'replay' | 'simulate',
  payload: Record<string, unknown> = {},
  opts: { runAfter?: Date } = {},
): Promise<string> {
  const source = await getSource(sql, sourceKey);
  if (trigger === 'simulate' && !source.is_test)
    throw new DomainError('validation_failed', 'Simulated recalls go through the test simulator source only');
  return withTx(sql, actor, async (tx) => {
    const [run] = await tx<{ id: string }[]>`
      insert into public.recall_run (source_id, trigger, payload, requested_by, trace_id)
      values (${source.id}, ${trigger}, ${tx.json(payload as never)}, ${actor.id}, ${actor.traceId}) returning id`;
    await enqueueTask(
      tx,
      'recall.run',
      { runId: run!.id },
      { dedupeKey: `run:${run!.id}`, traceId: actor.traceId, requestedBy: actor.id, runAfter: opts.runAfter },
    );
    return run!.id;
  });
}

/**
 * Load a source's history: one run per time window, newest first, each queuing the next until
 * `from` is reached. Records already stored are skipped, so it can be started again safely.
 */
export async function startBackfill(
  sql: Sql,
  actor: Actor,
  sourceKey: string,
  from?: string,
): Promise<string> {
  const source = await getSource(sql, sourceKey);
  if (source.is_test || !(source.config.history_from || source.config.history_days))
    throw new DomainError(
      'validation_failed',
      'This source has no history to load (set "history_days" or "history_from" in its settings to allow it)',
    );
  return requestRecallRun(sql, actor, sourceKey, 'manual', { backfill: { from: from ?? null } });
}

export async function getRun(sql: Sql, runId: string): Promise<RecallRun> {
  const [r] = await sql<RecallRun[]>`
    select id, source_id, trigger, scheduled_for, payload, status, trace_id from public.recall_run where id = ${runId}`;
  if (!r) throw new DomainError('not_found', 'Run not found');
  return r;
}

export async function startRun(sql: Sql, runId: string): Promise<void> {
  await sql`update public.recall_run set status = 'running', started_at = coalesce(started_at, now()) where id = ${runId}`;
}

/** Finish a run and update the source's health. A failure raises an admin alert (one per source per day). */
export async function finishRun(
  sql: Sql,
  runId: string,
  outcome: { fetched: number; created: number; updated: number; matched: number; error?: string | null },
): Promise<void> {
  const ok = !outcome.error;
  await withTx(sql, { type: 'system', id: null, traceId: runId }, async (tx) => {
    const [run] = await tx<{ source_id: string; trigger: string; backfill: boolean }[]>`
      update public.recall_run set status = ${ok ? 'succeeded' : 'failed'}, completed_at = now(),
             fetched_count = ${outcome.fetched}, new_count = ${outcome.created}, updated_count = ${outcome.updated},
             matched_count = ${outcome.matched}, error = ${outcome.error ?? null}
       where id = ${runId} returning source_id, trigger, payload ? 'backfill' as backfill`;
    if (!run || run.trigger === 'simulate') return; // simulations say nothing about the source's health
    const [before] = await tx<{ consecutive_errors: number; key: string; name: string }[]>`
      select consecutive_errors, key, name from public.recall_source where id = ${run.source_id}`;
    if (ok) {
      // A history window says nothing about recent records, so the schedule's "since" stays put.
      if (run.backfill)
        await tx`update public.recall_source set last_run_at = now(), consecutive_errors = 0 where id = ${run.source_id}`;
      else
        await tx`update public.recall_source set last_run_at = now(), last_success_at = now(), consecutive_errors = 0
                  where id = ${run.source_id}`;
      if (before && before.consecutive_errors > 0)
        await tx`insert into public.source_health_event (source_id, kind, details)
                 values (${run.source_id}, 'recovered', ${tx.json({ run_id: runId, after_errors: before.consecutive_errors })})`;
    } else {
      await tx`update public.recall_source set last_run_at = now(), consecutive_errors = consecutive_errors + 1
                where id = ${run.source_id}`;
      await tx`insert into public.source_health_event (source_id, kind, details)
               values (${run.source_id}, 'error', ${tx.json({ run_id: runId, error: outcome.error })})`;
      await tx`insert into public.admin_alert (kind, severity, entity_type, entity_id, message, dedupe_key)
               values ('source_failed', ${(before?.consecutive_errors ?? 0) + 1 >= 3 ? 'critical' : 'warning'},
                       'recall_source', ${run.source_id},
                       ${`${before?.name ?? 'A source'} failed: ${outcome.error}`.slice(0, 1000)},
                       ${`source_failed:${run.source_id}:${new Date().toISOString().slice(0, 10)}`})
               on conflict (dedupe_key) do update set message = excluded.message, severity = excluded.severity, at = now(),
                 acknowledged_at = null, acknowledged_by = null`;
    }
  });
}

/** Sources that have not succeeded for longer than expected raise an admin alert. */
export async function sourceWatchdog(sql: Sql): Promise<{ quiet: string[] }> {
  const quiet = await sql<{ id: string; key: string; name: string; last_success_at: Date | null }[]>`
    select id, key, name, last_success_at from public.recall_source
     where is_enabled and not is_test and adapter_key <> 'push'
       and coalesce(last_success_at, created_at) < now() - expected_max_quiet_hours * interval '1 hour'`;
  for (const s of quiet) {
    await withTx(sql, { type: 'system', id: null, traceId: 'watchdog' }, async (tx) => {
      const key = `source_quiet:${s.id}:${s.last_success_at?.toISOString() ?? 'never'}`;
      const [a] = await tx`
        insert into public.admin_alert (kind, severity, entity_type, entity_id, message, dedupe_key)
        values ('source_quiet', 'warning', 'recall_source', ${s.id},
                ${`${s.name} has not fetched successfully since ${s.last_success_at?.toISOString() ?? 'it was enabled'}`}, ${key})
        on conflict (dedupe_key) do nothing returning id`;
      if (a)
        await tx`insert into public.source_health_event (source_id, kind, details) values (${s.id}, 'quiet', '{}')`;
    });
  }
  return { quiet: quiet.map((s) => s.key) };
}

/**
 * A vehicle just added or changed is looked up at once (NHTSA is searched per vehicle, so the
 * schedule alone would leave it unchecked until the next run). Returns the run id, or null when
 * the item has no vehicle or no vehicle source is enabled.
 */
export async function lookupItemVehicles(
  sql: Sql,
  actor: Actor,
  item: { household_id: string; id: string },
): Promise<string | null> {
  const keys = await sql<{ v: string }[]>`
    select normalized_value as v from public.user_item_match_key
     where household_id = ${item.household_id} and item_id = ${item.id} and key = 'VEHICLE'`;
  if (!keys.length) return null;
  const [src] = await sql<{ key: string }[]>`
    select key from public.recall_source where adapter_key = 'nhtsa_recalls' and is_enabled and not is_test order by key limit 1`;
  if (!src) return null;
  return requestRecallRun(sql, actor, src.key, 'immediate', { vehicles: keys.map((k) => k.v) });
}
