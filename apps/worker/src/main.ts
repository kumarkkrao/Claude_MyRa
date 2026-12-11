import { createDb } from '@mera/db';
import { PgBoss } from 'pg-boss';
import { schedulerTick } from './tick.js';

/**
 * Background worker. Queues live in Postgres (pg-boss, schema "pgboss"), so a job can be created in
 * the same transaction as the change that causes it. Stages are separate queues with their own
 * retries and dead-letter queues, so a slow source or provider never blocks the others.
 */
// Dead-letter queues first: a queue can only name a dead-letter queue that already exists.
const QUEUES = {
  'dead.recall': {},
  'dead.expiry': {},
  'scheduler.tick': { retryLimit: 0 },
  'recall.fetch': { retryLimit: 5, retryBackoff: true, deadLetter: 'dead.recall' },
  'expiry.run': { retryLimit: 5, retryBackoff: true, deadLetter: 'dead.expiry' },
} as const;

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is not set');
const sql = createDb({ url, max: 10 });
const boss = new PgBoss({ connectionString: url, application_name: 'mera-worker' });
boss.on('error', (e) => console.error(JSON.stringify({ level: 'error', msg: 'pg-boss', error: String(e) })));
await boss.start();

for (const [name, opts] of Object.entries(QUEUES)) await boss.createQueue(name, opts);

const enqueue = (queue: string, data: object, opts?: { singletonKey?: string; priority?: number }) =>
  boss.send(queue, data, opts ?? {});

// The only code-level schedule: a one-minute tick that reads every real schedule from configuration.
await boss.schedule('scheduler.tick', '* * * * *');
await boss.work('scheduler.tick', async () => {
  const r = await schedulerTick(sql, enqueue);
  if (r.fired.length) console.log(JSON.stringify({ level: 'info', msg: 'schedules fired', fired: r.fired }));
});

// Phase 2 replaces these with the source adapters and the expiry job.
await boss.work('recall.fetch', async ([job]) => {
  const { runId } = job!.data as { runId: string };
  await sql`update public.recall_run set started_at = now(), completed_at = now(),
              error = 'adapter not implemented yet (Phase 2)' where id = ${runId}`;
});
await boss.work('expiry.run', async () => {});

console.log(JSON.stringify({ level: 'info', msg: 'Mera worker started', queues: Object.keys(QUEUES) }));

const shutdown = async () => {
  await boss.stop({ graceful: true, timeout: 20_000 });
  await sql.end({ timeout: 5 });
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
