import type { Sql } from '@mera/db';
import {
  claimFireTime,
  createRecallRun,
  dueFireTime,
  enqueueTask,
  lastFire,
  loadSchedules,
  systemActor,
} from '@mera/domain';

export interface TickResult {
  fired: { key: string; firedAt: string; runId?: string | null }[];
}

/**
 * One scheduler tick (every minute): for each configured schedule whose fire time is due, claim it
 * and queue the work. Safe to run on several workers at once and to retry. Also queues the hourly
 * source watchdog and the receipt purge.
 */
export async function schedulerTick(sql: Sql, now = new Date()): Promise<TickResult> {
  const fired: TickResult['fired'] = [];
  for (const spec of await loadSchedules(sql)) {
    const due = dueFireTime(spec, now, await lastFire(sql, spec.key));
    if (!due || !(await claimFireTime(sql, spec, due))) continue;
    const actor = systemActor();
    if (spec.sourceId) {
      const runId = await createRecallRun(sql, actor, spec.sourceId, 'schedule', due);
      if (runId)
        await enqueueTask(
          sql,
          'recall.run',
          { runId },
          { dedupeKey: `run:${runId}`, traceId: actor.traceId },
        );
      fired.push({ key: spec.key, firedAt: due.toISOString(), runId });
    } else {
      await enqueueTask(
        sql,
        'expiry.run',
        { firedAt: due.toISOString() },
        { dedupeKey: `expiry:${due.toISOString()}`, traceId: actor.traceId },
      );
      fired.push({ key: spec.key, firedAt: due.toISOString() });
    }
  }
  await enqueueTask(
    sql,
    'source.watchdog',
    {},
    { dedupeKey: `watchdog:${now.toISOString().slice(0, 13)}`, maxAttempts: 1 },
  );
  // Receipt text past its retention (retention.receipt_days) is cleared hourly.
  await enqueueTask(
    sql,
    'imports.purge',
    {},
    { dedupeKey: `imports.purge:${now.toISOString().slice(0, 13)}`, maxAttempts: 1 },
  );
  return { fired };
}
