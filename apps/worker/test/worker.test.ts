import {
  createItem,
  latencyReport,
  ensureUser,
  registerPushToken,
  requestRecallRun,
  setHouseholdClock,
  startBackfill,
  systemActor,
  type Actor,
} from '@mera/domain';
import { createTestDb, newUserId, type TestDb } from '@mera/test-kit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkPushReceipts, drainDeliveries, type DeliveryDeps } from '../src/delivery.js';
import { drainTasks } from '../src/tasks.js';

let db: TestDb;
const cat: Record<string, string> = {};
const pushes: { to: string; title: string; body: string }[] = [];
const receiptStatus = 'ok' as 'ok' | 'DeviceNotRegistered';
const now = new Date();

/** Fake Expo push service and a fake openFDA, so the test needs no network. */
const fakeFetch = (async (url: string, init?: RequestInit) => {
  if (url.endsWith('/send')) {
    const msgs = JSON.parse(String(init!.body)) as { to: string; title: string; body: string }[];
    pushes.push(...msgs);
    return Response.json({
      data: msgs.map((m, i) =>
        m.to.includes('dead')
          ? { status: 'error', message: 'gone', details: { error: 'DeviceNotRegistered' } }
          : { status: 'ok', id: `ticket-${pushes.length}-${i}` },
      ),
    });
  }
  if (url.endsWith('/getReceipts')) {
    const { ids } = JSON.parse(String(init!.body)) as { ids: string[] };
    return Response.json({
      data: Object.fromEntries(
        ids.map((id) => [
          id,
          receiptStatus === 'ok' ? { status: 'ok' } : { status: 'error', details: { error: receiptStatus } },
        ]),
      ),
    });
  }
  if (url.includes('saferproducts.gov')) cpscUrls.push(url);
  if (url.includes('api.fda.gov')) return new Response('boom', { status: 500 });
  return new Response('not found', { status: 404 });
}) as typeof fetch;

const sent: { to: string; subject: string }[] = [];
const cpscUrls: string[] = [];
let deps: DeliveryDeps;

beforeAll(async () => {
  db = await createTestDb();
  for (const r of await db.sql<{ id: string; key: string }[]>`select id, key from public.category`)
    cat[r.key] = r.id;
  deps = { sql: db.sql, fetch: fakeFetch, now: () => now, log: () => undefined, mailer: null };
}, 60_000);
afterAll(async () => db?.drop());

async function newUser(): Promise<Actor & { id: string }> {
  const id = newUserId();
  await ensureUser(db.sql, { userId: id, email: `${id}@example.test` }, 't');
  return { type: 'user', id, traceId: 't' };
}

const simulated = (upc: string, ref: string) => ({
  recall: {
    sourceReference: ref,
    title: 'Test: Oat Crunch Cereal recalled',
    countries: ['US'],
    products: [
      {
        brand: 'Oatly Farms',
        name: 'Oat Crunch Cereal',
        identifiers: [{ type: 'UPC', value: upc }],
        lotSpecs: [{ kind: 'all' }],
      },
    ],
  },
});

describe('worker pipeline', () => {
  it('a simulated recall reaches push, email and the inbox in one pass of the worker loops', async () => {
    const user = await newUser();
    await registerPushToken(db.sql, user, { token: 'ExponentPushToken[phone-1]', platform: 'ios' });
    const item = await createItem(db.sql, user, {
      category_id: cat['food.packaged'],
      product: {
        brand: 'Oatly Farms',
        name: 'Oat Crunch Cereal',
        identifiers: [{ type: 'UPC', value: '036000291452' }],
      },
    });

    const started = Date.now();
    const runId = await requestRecallRun(
      db.sql,
      { type: 'staff', id: null, traceId: 'sim-1' },
      'test.simulator',
      'simulate',
      simulated('036000291452', 'SIM-W1'),
    );
    expect(await drainTasks(deps)).toBe(2); // the run, then matching
    expect(await drainDeliveries(deps)).toBe(2); // push and email
    expect(Date.now() - started).toBeLessThan(10_000);

    const [run] =
      await db.sql`select status, fetched_count, new_count, matched_count, notified_count from public.recall_run where id = ${runId}`;
    expect(run).toMatchObject({
      status: 'succeeded',
      fetched_count: 1,
      new_count: 1,
      matched_count: 1,
      notified_count: 1,
    });
    expect(pushes.at(-1)).toMatchObject({
      to: 'ExponentPushToken[phone-1]',
      body: 'Recall: your Oatly Farms Oat Crunch Cereal is recalled. Tap for details.',
    });
    const rows = await db.sql<{ channel: string; status: string; provider_ref: string }[]>`
      select channel, status, provider_ref from public.notification where user_id = ${user.id} order by channel`;
    expect(rows.map((r) => [r.channel, r.status])).toEqual([
      ['email', 'sent'],
      ['inapp', 'sent'],
      ['push', 'sent'],
    ]);
    expect(rows[0]!.provider_ref).toMatch(/^outbox:/);

    // The latency report sees this run: requested → push sent, well under the 2-minute target.
    const lat = await latencyReport(db.sql, 1);
    expect(lat.run_to_push.count).toBe(1);
    expect(lat.run_to_push.max!).toBeLessThan(120);

    // Receipts a minute later: delivered.
    await db.sql`update public.notification set sent_at = now() - interval '2 minutes' where user_id = ${user.id} and channel = 'push'`;
    expect(await checkPushReceipts(deps)).toMatchObject({ delivered: 1 });
    const [push] =
      await db.sql`select status from public.notification where user_id = ${user.id} and channel = 'push'`;
    expect(push!.status).toBe('delivered');

    // The same simulated recall again: nothing new is sent.
    await requestRecallRun(
      db.sql,
      { type: 'staff', id: null, traceId: 'sim-2' },
      'test.simulator',
      'simulate',
      simulated('036000291452', 'SIM-W1'),
    );
    await drainTasks(deps);
    expect(await drainDeliveries(deps)).toBe(0);
    expect(item.id).toBeTruthy();
  });

  it('sends real email through the mailer when SMTP is configured', async () => {
    const user = await newUser();
    await createItem(db.sql, user, {
      category_id: cat['food.packaged'],
      product: {
        brand: 'Oatly Farms',
        name: 'Oat Crunch Cereal',
        identifiers: [{ type: 'UPC', value: '036000291469' }],
      },
    });
    const withSmtp: DeliveryDeps = { ...deps, mailer: { send: async (m) => (sent.push(m), 'msg-1') } };
    await requestRecallRun(
      db.sql,
      { type: 'staff', id: null, traceId: 'sim-3' },
      'test.simulator',
      'simulate',
      simulated('036000291469', 'SIM-W2'),
    );
    await drainTasks(withSmtp);
    await drainDeliveries(withSmtp);
    expect(sent.at(-1)).toMatchObject({
      to: `${user.id}@example.test`,
      subject: 'Recall alert: Oatly Farms Oat Crunch Cereal',
    });
    // No push device: push is suppressed when planned, email still goes.
    const rows =
      await db.sql`select channel, status, error from public.notification where user_id = ${user.id} order by channel`;
    expect(rows).toEqual(
      expect.arrayContaining([expect.objectContaining({ channel: 'push', status: 'suppressed' })]),
    );
  });

  it('retires a device Expo says is gone and falls back', async () => {
    const user = await newUser();
    await registerPushToken(db.sql, user, { token: 'ExponentPushToken[dead-1]', platform: 'android' });
    await createItem(db.sql, user, {
      category_id: cat['food.packaged'],
      product: {
        brand: 'Oatly Farms',
        name: 'Oat Crunch Cereal',
        identifiers: [{ type: 'UPC', value: '036000291476' }],
      },
    });
    await requestRecallRun(
      db.sql,
      { type: 'staff', id: null, traceId: 'sim-4' },
      'test.simulator',
      'simulate',
      simulated('036000291476', 'SIM-W3'),
    );
    await drainTasks(deps);
    await drainDeliveries(deps);
    const [push] =
      await db.sql`select status, error from public.notification where user_id = ${user.id} and channel = 'push'`;
    expect(push).toMatchObject({ status: 'failed', error: expect.stringContaining('DeviceNotRegistered') });
    const [tok] =
      await db.sql`select invalidated_at from public.push_token where expo_token = 'ExponentPushToken[dead-1]'`;
    expect(tok!.invalidated_at).not.toBeNull();
  });

  it('records a failing source, alerts the admins, and recovers', async () => {
    await db.sql`update public.recall_source set is_enabled = true where key = 'us.openfda.food'`;
    const runId = await requestRecallRun(
      db.sql,
      { ...systemActor(), type: 'staff' },
      'us.openfda.food',
      'manual',
    );
    await drainTasks(deps);
    const [run] = await db.sql`select status, error from public.recall_run where id = ${runId}`;
    expect(run).toMatchObject({ status: 'failed', error: expect.stringContaining('HTTP 500') });
    const [src] =
      await db.sql`select consecutive_errors from public.recall_source where key = 'us.openfda.food'`;
    expect(src!.consecutive_errors).toBe(1);
    const alerts = await db.sql`select kind, severity from public.admin_alert where kind = 'source_failed'`;
    expect(alerts).toEqual([{ kind: 'source_failed', severity: 'warning' }]);

    const ok: DeliveryDeps = {
      ...deps,
      fetch: (async () => new Response('', { status: 404 })) as typeof fetch,
    };
    await requestRecallRun(db.sql, { ...systemActor(), type: 'staff' }, 'us.openfda.food', 'manual');
    await drainTasks(ok);
    const [after] =
      await db.sql`select consecutive_errors, last_success_at from public.recall_source where key = 'us.openfda.food'`;
    expect(after).toMatchObject({ consecutive_errors: 0, last_success_at: expect.any(Date) });
    const health = await db.sql`select kind from public.source_health_event order by at`;
    expect(health.map((h) => h.kind)).toEqual(['error', 'recovered']);
  });

  it('replays a real record as a test recall that only reaches test accounts', async () => {
    const [src] = await db.sql`select id from public.recall_source where key = 'us.cpsc'`;
    const [raw] = await db.sql`
      insert into public.raw_recall_record (source_id, source_record_id, content_hash, payload, received_via)
      values (${src!.id}, '27-099', 'h1', ${db.sql.json({ RecallID: 99, RecallNumber: '27-099', Title: 'Real bouncer recall', Products: [{ Name: 'Bouncer', Model: 'Model ZZ900' }], Manufacturers: [{ Name: 'RealCo' }] })}, 'poll')
      returning id`;
    const user = await newUser();
    await createItem(db.sql, user, {
      category_id: cat['electronics'],
      product: { brand: 'RealCo', name: 'Bouncer' },
      values: { model_number: 'ZZ-900' },
    });
    const runId = await requestRecallRun(
      db.sql,
      { ...systemActor(), type: 'staff' },
      'test.simulator',
      'replay',
      { raw_record_id: raw!.id },
    );
    await drainTasks(deps);
    const [r] =
      await db.sql`select r.title, r.is_test from public.recall r join public.recall_run rr on rr.id = ${runId} where r.source_reference like 'replay:%'`;
    expect(r).toMatchObject({ title: '[Replay] Real bouncer recall', is_test: true });
    const [m] =
      await db.sql`select match_level from public.recall_match where household_id in (select household_id from public.household_member where user_id = ${user.id})`;
    expect(m!.match_level).toBe('likely');
  });
});

describe('history', () => {
  it('loads a source window by window, newest first, and stops at the start date', async () => {
    await db.sql`update public.recall_source set config = config || '{"backfill_pause_seconds":0}'::jsonb,
                   last_success_at = null where key = 'us.cpsc'`;
    const from = new Date(Date.now() - 2.5 * 365 * 86_400_000).toISOString().slice(0, 10);
    await startBackfill(db.sql, systemActor(), 'us.cpsc', from);
    cpscUrls.length = 0;
    for (let i = 0; i < 10; i++) await drainTasks(deps);

    // Windows of 365 days: three runs reach back past `from`, each asking CPSC for one window.
    expect(cpscUrls).toHaveLength(3);
    const starts = cpscUrls.map((u) => new URL(u).searchParams.get('LastPublishDateStart')!);
    expect(starts[2]).toBe(from);
    expect([...starts].sort().reverse()).toEqual(starts);
    const ends = cpscUrls.map((u) => new URL(u).searchParams.get('LastPublishDateEnd')!);
    expect(ends.slice(1)).toEqual(starts.slice(0, 2));
    const runs =
      await db.sql`select status from public.recall_run r join public.recall_source s on s.id = r.source_id
                               where s.key = 'us.cpsc' and r.payload ? 'backfill'`;
    expect(runs.map((r) => r.status)).toEqual(['succeeded', 'succeeded', 'succeeded']);
    // History does not move the schedule's starting point.
    const [src] = await db.sql`select last_success_at from public.recall_source where key = 'us.cpsc'`;
    expect(src!.last_success_at).toBeNull();
  });

  it('refuses sources without history settings', async () => {
    await expect(startBackfill(db.sql, systemActor(), 'us.nhtsa')).rejects.toThrow(/no history/);
  });
});

describe('expiry job', () => {
  it('groups reminders per date and follows a test household’s moved clock', async () => {
    const user = await newUser();
    // "Today" in the household's own time zone (New York), not UTC: they differ for hours each day.
    const [tz] = await db.sql<{ today: string }[]>`
      select to_char((now() at time zone h.time_zone)::date, 'YYYY-MM-DD') as today
        from public.household h join public.household_member m on m.household_id = h.id where m.user_id = ${user.id}`;
    const today = tz!.today;
    const inDays = (d: number) => new Date(Date.parse(today) + d * 86_400_000).toISOString().slice(0, 10);
    for (const name of ['Milk', 'Yogurt'])
      await createItem(db.sql, user, {
        category_id: cat['food.dairy'],
        product: { name },
        values: { expiry_date: inDays(10) },
      });
    const [hh] = await db.sql<{ household_id: string }[]>`
      select household_id from public.household_member where user_id = ${user.id}`;
    const household_id = hh!.household_id;

    await db.sql`insert into public.worker_task (kind, payload) values ('expiry.run', ${db.sql.json({ householdId: household_id })})`;
    await drainTasks(deps);
    expect(
      await db.sql`select 1 from public.notification_event where household_id = ${household_id}`,
    ).toHaveLength(0);

    // A week later (the 3-day dairy reminder is due): one grouped message for both items.
    await setHouseholdClock(db.sql, systemActor(), household_id, 7);
    await db.sql`insert into public.worker_task (kind, payload) values ('expiry.run', ${db.sql.json({ householdId: household_id })})`;
    await drainTasks(deps);
    const events =
      await db.sql`select event_type, payload from public.notification_event where household_id = ${household_id}`;
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      event_type: 'expiry.reminder',
      payload: expect.objectContaining({ count: 2, when: 'in 3 days' }),
    });
    const [inbox] =
      await db.sql`select rendered from public.notification where user_id = ${user.id} and channel = 'inapp'`;
    expect(inbox!.rendered.body).toContain('Milk');
    expect(now).toBeTruthy();
  });
});
