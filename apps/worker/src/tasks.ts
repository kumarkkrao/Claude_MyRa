import type { Sql } from '@mera/db';
import type { MediaStore } from '@mera/media';
import {
  claimTask,
  completeTask,
  enqueueTask,
  failTask,
  finishRun,
  getRun,
  getSource,
  matchRecall,
  NormalizedRecall,
  requestRecallRun,
  runExpiry,
  sourceWatchdog,
  startRun,
  storeRawRecord,
  systemActor,
  upsertRecall,
  withTx,
  type WorkerTask,
  purgeImports,
} from '@mera/domain';
import { ADAPTERS, type FetchContext, type RawRecord, type SourceAdapter } from './adapters/index.js';

export interface WorkerDeps {
  sql: Sql;
  fetch: typeof fetch;
  now: () => Date;
  log: (level: 'info' | 'warn' | 'error', msg: string, extra?: Record<string, unknown>) => void;
  /** Private photos (kept receipts no item uses are deleted by the purge). */
  media?: MediaStore;
}

const DAY = 86_400_000;

/**
 * A recall run: fetch from the source, keep every raw record, normalize, store new and changed
 * recalls, and queue matching for each. A source failure marks the run failed and raises an admin
 * alert; it never touches other sources.
 */
export async function runRecallRun(deps: WorkerDeps, runId: string): Promise<Record<string, unknown>> {
  const { sql } = deps;
  const run = await getRun(sql, runId);
  if (run.status === 'succeeded' || run.status === 'failed') return { skipped: run.status };
  const source = await getSource(sql, run.source_id);
  await startRun(sql, runId);
  const counts = { fetched: 0, created: 0, updated: 0, unchanged: 0, skipped: 0, invalid: 0, matched: 0 };
  let backfillNext: { from: string; windowDays: number; until: Date } | null = null;
  try {
    let records: RawRecord[];
    let normalize: (r: RawRecord) => NormalizedRecall | null;
    if (run.trigger === 'replay') {
      // Replay: a real record, processed again as a test recall that only reaches test accounts.
      const [orig] = await sql<
        {
          id: string;
          source_record_id: string;
          payload: unknown;
          adapter_key: string;
          key: string;
          config: Record<string, unknown>;
        }[]
      >`
        select r.id, r.source_record_id, r.payload, s.adapter_key, s.key, s.config
          from public.raw_recall_record r join public.recall_source s on s.id = r.source_id
         where r.id = ${String(run.payload.raw_record_id ?? '')}`;
      if (!orig) throw new Error('The record to replay was not found');
      const adapter = ADAPTERS[orig.adapter_key];
      const n = adapter?.normalize(
        { id: orig.source_record_id, payload: orig.payload },
        { config: orig.config },
      );
      if (!n) throw new Error('The record to replay could not be read');
      const recall = {
        ...n,
        sourceReference: `replay:${orig.key}:${orig.source_record_id}:${runId}`.slice(0, 200),
        title: `[Replay] ${n.title}`.slice(0, 1000),
      };
      records = [{ id: recall.sourceReference, payload: recall }];
      normalize = (r) => NormalizedRecall.parse(r.payload);
    } else {
      const adapter = ADAPTERS[source.adapter_key];
      if (!adapter) throw new Error(`No adapter "${source.adapter_key}" for source ${source.key}`);
      if (!source.is_enabled && run.trigger === 'schedule')
        throw new Error(`Source ${source.key} is disabled`);
      let now = deps.now();
      const overlap = Number(source.config.overlap_days ?? 3) * DAY;
      const initial = Number(source.config.initial_days ?? 30) * DAY;
      let since = run.payload.since
        ? new Date(String(run.payload.since))
        : source.last_success_at
          ? new Date(new Date(source.last_success_at).getTime() - overlap)
          : new Date(now.getTime() - initial);
      const bf = run.payload.backfill as { from?: string | null } | undefined;
      if (bf) {
        // History: this run covers one window ending at `until` (now for the first window).
        const h = backfillPlan(adapter, source.config, bf.from);
        if (run.payload.until) now = new Date(String(run.payload.until));
        since = new Date(Math.max(Date.parse(h.from), now.getTime() - h.windowDays * DAY));
        backfillNext = since.getTime() > Date.parse(h.from) ? { ...h, until: since } : null;
      }
      const ctx: FetchContext = {
        since,
        now,
        config: source.config,
        payload: run.payload,
        fetch: deps.fetch,
        log: (msg, extra) => deps.log('info', msg, { source: source.key, ...extra }),
        watchedVehicles: async () =>
          (
            await sql<
              { v: string }[]
            >`select distinct normalized_value as v from public.user_item_match_key where key = 'VEHICLE' limit 5000`
          ).map((r) => r.v),
      };
      records = await adapter.fetchRecords(ctx);
      normalize = (r) => adapter.normalize(r, ctx);
    }
    counts.fetched = records.length;
    const via = run.trigger === 'simulate' ? 'simulate' : run.trigger === 'replay' ? 'replay' : 'poll';
    const fetchedAt = deps.now();
    for (const record of records) {
      await withTx(sql, { type: 'system', id: null, traceId: run.trace_id ?? runId }, async (tx) => {
        const rawId = await storeRawRecord(tx, source, record, via, runId);
        if (!rawId) return void counts.unchanged++; // the same record, byte for byte, was processed before
        let n: NormalizedRecall | null;
        try {
          n = normalize(record);
        } catch (e) {
          counts.invalid++;
          deps.log('warn', 'record could not be read', {
            source: source.key,
            record: record.id,
            error: String(e),
          });
          return;
        }
        if (!n) return void counts.skipped++;
        const parsed = NormalizedRecall.safeParse(n);
        if (!parsed.success) {
          counts.invalid++;
          deps.log('warn', 'record is not a valid recall', {
            source: source.key,
            record: record.id,
            issues: parsed.error.issues.slice(0, 3),
          });
          return;
        }
        const res = await upsertRecall(tx, source, n, {
          rawRecordId: rawId,
          traceId: run.trace_id ?? runId,
          fetchedAt,
        });
        await tx`update public.raw_recall_record set processed_at = now() where id = ${rawId}`;
        if (res.outcome === 'unchanged') return void counts.unchanged++;
        counts[res.outcome === 'new' ? 'created' : 'updated']++;
        await enqueueTask(
          tx,
          'match.recall',
          { recallId: res.recallId, runId },
          { dedupeKey: `match:${res.recallId}:r${res.revision}`, traceId: run.trace_id ?? runId },
        );
      });
    }
    if (counts.fetched > 0 && counts.invalid === counts.fetched)
      throw new Error(`None of the ${counts.fetched} records could be read`);
    await finishRun(sql, runId, { ...counts, error: null });
    if (backfillNext) {
      const pause = Number(source.config.backfill_pause_seconds ?? 2) * 1000;
      await requestRecallRun(
        sql,
        { type: 'system', id: null, traceId: run.trace_id ?? runId },
        source.key,
        'manual',
        { backfill: { from: backfillNext.from }, until: backfillNext.until.toISOString() },
        { runAfter: new Date(Date.now() + pause) },
      );
    }
    return { ...counts, ...(backfillNext && { next_window_until: backfillNext.until.toISOString() }) };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    await finishRun(sql, runId, { ...counts, error });
    // A failed run is recorded and alerted; the schedule tries again next time (no task retry).
    return { ...counts, error };
  }
}

/** Where a source's history starts and how much one run loads: source config first, then the adapter's. */
export function backfillPlan(
  adapter: SourceAdapter,
  config: Record<string, unknown>,
  from?: string | null,
): { from: string; windowDays: number } {
  const days = Number(config.history_days ?? 0);
  const start =
    from ??
    (config.history_from as string | undefined) ??
    (days > 0 ? new Date(Date.now() - days * DAY).toISOString().slice(0, 10) : undefined) ??
    adapter.history?.from;
  if (!start) throw new Error('This source has no history to load (it is searched per item)');
  return {
    from: start,
    windowDays: Number(config.backfill_window_days ?? adapter.history?.windowDays ?? 30),
  };
}

export async function runMatchRecall(deps: WorkerDeps, recallId: string, runId?: string) {
  const outcomes = await matchRecall(deps.sql, recallId, systemActor());
  const matched = outcomes.filter((o) => o.level !== 'not_affected').length;
  const notified = outcomes.filter((o) => o.notified).length;
  if (runId)
    await deps.sql`update public.recall_run set matched_count = coalesce(matched_count, 0) + ${matched},
                     notified_count = coalesce(notified_count, 0) + ${notified} where id = ${runId}`;
  return { matched, notified, not_affected: outcomes.length - matched };
}

export async function runTask(deps: WorkerDeps, task: WorkerTask): Promise<unknown> {
  switch (task.kind) {
    case 'recall.run':
      return runRecallRun(deps, String(task.payload.runId));
    case 'match.recall':
      return runMatchRecall(deps, String(task.payload.recallId), task.payload.runId as string | undefined);
    case 'expiry.run':
      return runExpiry(deps.sql, { householdId: task.payload.householdId as string | undefined });
    case 'source.watchdog':
      return sourceWatchdog(deps.sql);
    case 'imports.purge':
      return purgeImports(deps.sql, deps.media);
  }
}

/** Claim and run due tasks until none are left (or `max`). Returns how many ran. */
export async function drainTasks(deps: WorkerDeps, max = 100): Promise<number> {
  let n = 0;
  for (; n < max; n++) {
    const task = await claimTask(deps.sql);
    if (!task) break;
    const started = Date.now();
    try {
      const result = await runTask(deps, task);
      await completeTask(deps.sql, task.id, result);
      deps.log('info', 'task done', { kind: task.kind, ms: Date.now() - started, result });
    } catch (e) {
      await failTask(deps.sql, task, e instanceof Error ? (e.stack ?? e.message) : String(e));
      deps.log('error', 'task failed', { kind: task.kind, attempt: task.attempts, error: String(e) });
    }
  }
  return n;
}
