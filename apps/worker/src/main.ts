import { defaultMediaDir, localMediaStore } from '@mera/media';
import { createDb } from '@mera/db';
import { getSetting } from '@mera/domain';
import { checkPushReceipts, drainDeliveries, type DeliveryDeps, type Mailer } from './delivery.js';
import { drainTasks } from './tasks.js';
import { schedulerTick } from './tick.js';

/**
 * Background worker. All work is queued in Postgres (worker_task, and notification rows for
 * delivery), so it is created in the same transaction as the change that causes it, and any number
 * of workers can share the queue. Three loops: the one-minute schedule tick, tasks (recall runs,
 * matching, expiry, watchdog) and delivery (push and email), so a slow source never delays alerts.
 */
const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is not set');
const sql = createDb({ url, max: 10 });

const log: DeliveryDeps['log'] = (level, msg, extra) =>
  console[level === 'info' ? 'log' : level](
    JSON.stringify({ level, msg, at: new Date().toISOString(), ...extra }),
  );

async function smtpMailer(): Promise<Mailer | null> {
  const smtp = process.env.SMTP_URL;
  if (!smtp) return null;
  const nodemailer = await import('nodemailer');
  const transport = nodemailer.createTransport(smtp);
  return {
    send: async (m) => {
      const info = await transport.sendMail({ ...m, html: m.html ?? undefined });
      return String(info.messageId);
    },
  };
}

const deps: DeliveryDeps = {
  sql,
  fetch: globalThis.fetch,
  now: () => new Date(),
  log,
  media: localMediaStore(defaultMediaDir()),
  mailer: await smtpMailer(),
  expoAccessToken: process.env.EXPO_ACCESS_TOKEN || undefined,
};

let stopping = false;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function pollSeconds() {
  return Math.max(1, Number(await getSetting<number>(sql, 'worker.poll_seconds', 2).catch(() => 2)));
}

async function loop(name: string, fn: () => Promise<unknown>, everyMs?: () => Promise<number>) {
  while (!stopping) {
    try {
      await fn();
    } catch (e) {
      log('error', `${name} loop error`, { error: String(e) });
    }
    await sleep(everyMs ? await everyMs() : (await pollSeconds()) * 1000);
  }
}

const untilNextMinute = async () => 60_000 - (Date.now() % 60_000) + 200;

const loops = [
  loop(
    'schedule',
    async () => {
      const r = await schedulerTick(sql);
      if (r.fired.length) log('info', 'schedules fired', { fired: r.fired });
    },
    untilNextMinute,
  ),
  loop('tasks', () => drainTasks(deps)),
  loop('delivery', () => drainDeliveries(deps)),
  loop(
    'receipts',
    () => checkPushReceipts(deps),
    async () => 60_000,
  ),
];

log('info', 'MERA worker started', {
  email: deps.mailer ? 'smtp' : 'outbox (shown in the admin console)',
  push: 'expo',
});

const shutdown = async () => {
  stopping = true;
  await Promise.race([Promise.allSettled(loops), sleep(20_000)]);
  await sql.end({ timeout: 5 });
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
