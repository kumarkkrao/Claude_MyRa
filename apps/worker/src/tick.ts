import type { Sql } from '@mera/db';
import {
  claimFireTime,
  createRecallRun,
  dueFireTime,
  lastFire,
  loadSchedules,
  systemActor,
} from '@mera/domain';

export interface Enqueue {
  (queue: string, data: object, opts?: { singletonKey?: string; priority?: number }): Promise<unknown>;
}

export interface TickResult {
  fired: { key: string; firedAt: string; runId?: string | null }[];
}

/**
 * One scheduler tick: for every configured schedule whose fire time is due, claim it and enqueue
 * the job. Safe to run concurrently on several workers and to retry.
 */
export async function schedulerTick(sql: Sql, enqueue: Enqueue, now = new Date()): Promise<TickResult> {
  const fired: TickResult['fired'] = [];
  for (const spec of await loadSchedules(sql)) {
    const due = dueFireTime(spec, now, await lastFire(sql, spec.key));
    if (!due || !(await claimFireTime(sql, spec, due))) continue;
    const actor = systemActor();
    if (spec.sourceId) {
      const runId = await createRecallRun(sql, actor, spec.sourceId, 'schedule', due);
      if (runId) {
        await enqueue(
          'recall.fetch',
          { runId, sourceId: spec.sourceId, traceId: actor.traceId },
          { singletonKey: `run:${runId}` },
        );
      }
      fired.push({ key: spec.key, firedAt: due.toISOString(), runId });
    } else {
      await enqueue(
        'expiry.run',
        { firedAt: due.toISOString(), traceId: actor.traceId },
        { singletonKey: `expiry:${due.toISOString()}` },
      );
      fired.push({ key: spec.key, firedAt: due.toISOString() });
    }
  }
  return { fired };
}
