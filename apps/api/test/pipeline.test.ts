import { grantStaffRole, matchRecall, systemActor } from '@mera/domain';
import { createTestDb, newUserId, type TestDb } from '@mera/test-kit';
import { SignJWT } from 'jose';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { loadEnv } from '../src/env.js';

const SECRET = 'test-secret-at-least-32-characters-long!!';
let db: TestDb;
let app: ReturnType<typeof createApp>;
let admin: string;
let reader: string;
let tester: string;
let testerId: string;

const token = (sub: string, email: string, aal = 'aal2') =>
  new SignJWT({ email, aal })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(sub)
    .setAudience('authenticated')
    .setExpirationTime('1h')
    .sign(new TextEncoder().encode(SECRET));

async function call(method: string, path: string, tok: string, body?: unknown) {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    authorization: `Bearer ${tok}`,
  };
  if (method !== 'GET') headers['idempotency-key'] = randomUUID();
  const res = await app.request(path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

const recall = {
  sourceReference: 'SIM-API-1',
  title: 'Simulated recall',
  countries: ['US'],
  products: [{ brand: 'Acme', name: 'Granola', identifiers: [{ type: 'UPC', value: '036000291452' }] }],
};

beforeAll(async () => {
  db = await createTestDb();
  app = createApp({
    sql: db.sql,
    env: loadEnv({ APP_ENV: 'test', DATABASE_URL: db.url, SUPABASE_JWT_SECRET: SECRET }),
  });
  const a = newUserId();
  const r = newUserId();
  testerId = newUserId();
  admin = await token(a, 'admin@mail.invalid');
  reader = await token(r, 'reader@mail.invalid');
  tester = await token(testerId, 'tester@example.test', 'aal1');
  for (const t of [admin, reader, tester]) await call('GET', '/v1/me', t);
  await grantStaffRole(db.sql, systemActor(), a, 'config_admin');
  await grantStaffRole(db.sql, systemActor(), r, 'read_only');
}, 60_000);
afterAll(async () => db?.drop());

describe('console pipeline API', () => {
  it('only staff can read; only config roles can act', async () => {
    expect((await call('GET', '/v1/admin/sources', tester)).status).toBe(403);
    const sources = await call('GET', '/v1/admin/sources', reader);
    expect(sources.body.data.map((s: { key: string }) => s.key)).toEqual([
      'admin.import',
      'us.cpsc',
      'us.fda.announcements',
      'us.nhtsa',
      'us.openfda.food',
      'us.usda.fsis',
      'test.simulator',
    ]);
    expect((await call('POST', '/v1/admin/test/simulate', reader, { recall })).status).toBe(403);
  });

  it('catalogue console: read-only staff can look, config staff can import, others cannot', async () => {
    const csv =
      'category,brand,name,model\nappliances,Kelvo,Stand Mixer 5 qt,KSM-150\nappliances,Kelvo,Stand Mixr 5 qt,\n';
    expect((await call('GET', '/v1/admin/catalog', tester)).status).toBe(403);
    expect((await call('POST', '/v1/admin/catalog/import', reader, { csv })).status).toBe(403);
    const dry = await call('POST', '/v1/admin/catalog/import', admin, { csv });
    expect(dry.body).toMatchObject({ dry_run: true, created: 2 });
    const real = await call('POST', '/v1/admin/catalog/import', admin, { csv, dry_run: false });
    expect(real.body).toMatchObject({ created: 2 });

    const list = await call('GET', '/v1/admin/catalog?q=kelvo%20stand%20mixer', reader);
    expect(list.body.data).toHaveLength(2);
    const dups = await call('GET', '/v1/admin/catalog-duplicates', reader);
    const pair = dups.body.data.find((d: { a: { brand: string } }) => d.a.brand === 'Kelvo');
    expect(pair).toBeDefined();
    const merged = await call('POST', `/v1/admin/catalog-duplicates/${pair.id}/resolve`, admin, {
      action: 'merge_into_a',
    });
    expect(merged.body).toMatchObject({ survivor_id: pair.a.id, merged_id: pair.b.id });
    const verified = await call('PATCH', `/v1/admin/catalog/${pair.a.id}`, admin, {
      data_quality: 'verified',
    });
    expect(verified.body).toMatchObject({ data_quality: 'verified', merged_from: [{ id: pair.b.id }] });
  });

  it('a verified manufacturer posts a recall with its API key and the owner of the item is alerted', async () => {
    // The person with the product.
    const ownerId = newUserId();
    const owner = await token(ownerId, 'owner@mail.invalid', 'aal1');
    const [food] = await db.sql<{ id: string }[]>`select id from public.category where key = 'food.packaged'`;
    const item = await call('POST', '/v1/items', owner, {
      category_id: food!.id,
      product: {
        brand: 'Pinecrest',
        name: 'Trail Mix',
        identifiers: [{ type: 'UPC', value: '036000291520' }],
      },
      values: { expiry_date: '2027-06-01' },
    });
    expect(item.status).toBe(201);

    // Staff set up the manufacturer in the console.
    const org = await call('POST', '/v1/admin/partners', admin, {
      name: 'Pinecrest Foods',
      require_review_first_n: 0,
    });
    expect(org.status).toBe(200);
    expect(
      (await call('POST', `/v1/admin/partners/${org.body.id}/keys`, admin, { env: 'production' })).status,
    ).toBe(409);
    await call('POST', `/v1/admin/partners/${org.body.id}/brands`, admin, { add: ['Pinecrest'] });
    await call('PATCH', `/v1/admin/partners/${org.body.id}`, admin, { status: 'verified' });
    expect(
      (await call('POST', `/v1/admin/partners/${org.body.id}/keys`, reader, { env: 'production' })).status,
    ).toBe(403);
    const key = await call('POST', `/v1/admin/partners/${org.body.id}/keys`, admin, { env: 'production' });
    expect(key.body.api_key).toMatch(/^mera_pk_/);

    // The manufacturer posts.
    expect(
      (await call('POST', '/v1/partner/recalls', 'mera_pk_pk0000000000000000_' + '0'.repeat(64), {})).status,
    ).toBe(401);
    expect(
      (await call('POST', '/v1/admin/partners', key.body.api_key, { name: 'Someone Else' })).status,
    ).toBe(401);
    const posted = await call('POST', '/v1/partner/recalls', key.body.api_key, {
      sourceReference: 'PC-1',
      title: 'Pinecrest Trail Mix recalled',
      countries: ['US'],
      severity: 'class_i',
      products: [
        { brand: 'Pinecrest', name: 'Trail Mix', identifiers: [{ type: 'UPC', value: '036000291520' }] },
      ],
    });
    expect(posted).toMatchObject({ status: 200, body: { status: 'published', outcome: 'new' } });
    await matchRecall(db.sql, posted.body.recall_id); // what the worker does at once
    await db.sql`update public.worker_task set status = 'done' where kind = 'match.recall' and status = 'pending'`;
    const alerts = await call('GET', '/v1/inbox', owner);
    expect(JSON.stringify(alerts.body)).toContain('Pinecrest');

    const wrong = await call('POST', '/v1/partner/recalls', key.body.api_key, {
      sourceReference: 'PC-2',
      title: 'Not ours',
      countries: ['US'],
      products: [{ brand: 'Zestwell', name: 'Bars' }],
    });
    expect(wrong).toMatchObject({ status: 422, body: { status: 'rejected' } });
    const mine = await call('GET', '/v1/partner/submissions', key.body.api_key);
    expect(mine.body.data.map((s: { status: string }) => s.status)).toEqual(['rejected', 'published']);
    const detail = await call('GET', `/v1/admin/partners/${org.body.id}`, reader);
    expect(detail.body.keys[0]).not.toHaveProperty('secret_hash');
    expect(JSON.stringify(detail.body)).not.toContain(key.body.api_key.slice(-64));
  });

  it('queues a simulated recall run and shows it in runs and the worker queue', async () => {
    const sim = await call('POST', '/v1/admin/test/simulate', admin, { recall });
    expect(sim.status).toBe(200);
    const runs = await call('GET', '/v1/admin/runs', admin);
    expect(runs.body.data[0]).toMatchObject({
      id: sim.body.run_id,
      source_key: 'test.simulator',
      trigger: 'simulate',
      status: 'pending',
    });
    const worker = await call('GET', '/v1/admin/worker', admin);
    expect(worker.body.due).toBe(1);
    const bad = await call('POST', '/v1/admin/test/simulate', admin, { recall: { title: 'x' } });
    expect(bad.status).toBe(422);
  });

  it('sends channel tests and moves clocks for test accounts only', async () => {
    const sent = await call('POST', '/v1/admin/test/channel', admin, {
      user: 'tester@example.test',
      channels: ['inapp'],
    });
    expect(sent.body.data).toEqual([expect.objectContaining({ channel: 'inapp', status: 'sent' })]);
    expect(
      (await call('POST', '/v1/admin/test/channel', admin, { user: 'reader@mail.invalid' })).status,
    ).toBe(403);

    const hh = await call('GET', '/v1/admin/test/households', admin);
    const mine = hh.body.data.find((h: { members: { user_id: string }[] }) =>
      h.members.some((m) => m.user_id === testerId),
    );
    const moved = await call('POST', '/v1/admin/test/clock', admin, {
      household_id: mine.id,
      offset_days: 5,
    });
    expect(moved.body.expiry_task_id).toBeTruthy();
    const after = await call('GET', '/v1/admin/test/households', admin);
    expect(after.body.data.find((h: { id: string }) => h.id === mine.id).clock_offset_days).toBe(5);

    const [real] =
      await db.sql`select h.id from public.household h join public.household_member m on m.household_id = h.id
                                 join public.app_user u on u.id = m.user_id where u.email = 'admin@mail.invalid'`;
    expect(
      (await call('POST', '/v1/admin/test/clock', admin, { household_id: real!.id, offset_days: 5 })).status,
    ).toBe(403);
  });

  it('turns the test tools off with the harness switch', async () => {
    await db.sql`update public.app_setting set value = 'false' where key = 'harness.enabled'`;
    expect((await call('POST', '/v1/admin/test/simulate', admin, { recall })).status).toBe(403);
    await db.sql`update public.app_setting set value = 'true' where key = 'harness.enabled'`;
  });

  it('reports latency, the email outbox and alerts', async () => {
    const lat = await call('GET', '/v1/admin/latency?hours=1', admin);
    expect(lat.body).toMatchObject({
      hours: 1,
      targets: { item_to_inapp: 60, run_to_push: 120 },
      run_to_push: { count: 0 },
    });
    expect((await call('GET', '/v1/admin/notifications?channel=email', admin)).status).toBe(200);
    expect((await call('GET', '/v1/admin/alerts?open=true', admin)).body.data).toEqual([]);
  });
});
