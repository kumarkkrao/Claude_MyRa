import { getSource, systemActor, upsertRecall, withTx } from '@mera/domain';
import { createTestDb, newUserId, type TestDb } from '@mera/test-kit';
import { SignJWT } from 'jose';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { loadEnv } from '../src/env.js';

const SECRET = 'test-secret-at-least-32-characters-long!!';
let db: TestDb;
let app: ReturnType<typeof createApp>;
let user: string;
const cat: Record<string, string> = {};

async function token(sub: string) {
  return new SignJWT({ email: `${sub}@example.test`, aal: 'aal1' })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(sub)
    .setAudience('authenticated')
    .setExpirationTime('1h')
    .sign(new TextEncoder().encode(SECRET));
}

async function call(method: string, path: string, body?: unknown, tok = user) {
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

beforeAll(async () => {
  db = await createTestDb();
  app = createApp({
    sql: db.sql,
    env: loadEnv({ APP_ENV: 'test', DATABASE_URL: db.url, SUPABASE_JWT_SECRET: SECRET }),
    // No real internet in tests: every outside product database answers "not found".
    fetchFn: async () => new Response(JSON.stringify({ status: 0 }), { status: 200 }),
  });
  user = await token(newUserId());
  for (const r of await db.sql<{ id: string; key: string }[]>`select id, key from public.category`)
    cat[r.key] = r.id;
  // A recall already on file, as the FDA would publish it.
  await withTx(db.sql, systemActor(), async (tx) =>
    upsertRecall(tx, await getSource(tx, 'us.openfda.food'), {
      sourceReference: 'F-0100-2027',
      title: 'Acme Granola recalled for undeclared peanuts',
      officialUrl: 'https://www.fda.gov/safety/recalls/acme-granola',
      countries: ['US'],
      products: [
        {
          brand: 'Acme',
          name: 'Granola Clusters',
          identifiers: [{ type: 'UPC', value: '036000291452' }],
          lotSpecs: [
            { appliesTo: 'lot', kind: 'numeric_range', rangePrefix: 'L', rangeStart: 100, rangeEnd: 200 },
          ],
        },
      ],
    }),
  );
}, 60_000);
afterAll(async () => db?.drop());

describe('items API', () => {
  it('adds an item from a recall link and returns an exact match at once', async () => {
    const found = await call(
      'GET',
      `/v1/recalls/lookup?url=${encodeURIComponent('fda.gov/safety/recalls/acme-granola/')}`,
    );
    expect(found.status).toBe(200);
    // Record first: the lookup gives only what is needed to pick the product.
    expect(Object.keys(found.body).sort()).toEqual(['products', 'recall_id']);
    expect((await call('GET', `/v1/recalls/${found.body.recall_id}`)).status).toBe(404);
    const product = found.body.products[0];
    expect(product.identifiers[0]).toMatchObject({ type: 'UPC', normalized_value: '00036000291452' });

    const created = await call('POST', '/v1/items', {
      category_id: cat['food.packaged'],
      entry_mode: 'recall_page',
      product: {
        brand: product.brand,
        name: product.product_name,
        identifiers: [{ type: 'UPC', value: product.identifiers[0].value }],
      },
      values: { lot_number: 'L150' },
    });
    expect(created.status).toBe(201);
    expect(created.body.matches).toEqual([expect.objectContaining({ level: 'exact', notified: true })]);
    expect((await call('GET', `/v1/recalls/${found.body.recall_id}`)).status).toBe(200);

    const inbox = await call('GET', '/v1/inbox');
    expect(inbox.body.unread).toBe(1);
    expect(inbox.body.entries[0]).toMatchObject({
      event_type: 'recall.exact',
      title: 'Your product is recalled',
    });
    expect((await call('GET', '/v1/inbox/unread-count')).body.unread).toBe(1);
    await call('POST', '/v1/inbox/read', { all: true });
    expect((await call('GET', '/v1/inbox/unread-count')).body.unread).toBe(0);

    const list = await call('GET', '/v1/items');
    expect(list.body.data[0]).toMatchObject({
      id: created.body.item.id,
      top_match: expect.objectContaining({ level: 'exact' }),
    });
    const detail = await call('GET', `/v1/items/${created.body.item.id}`);
    expect(detail.body.matches[0]).toMatchObject({
      level: 'exact',
      official_url: 'https://www.fda.gov/safety/recalls/acme-granola',
    });
  });

  it('re-scores when the lot is edited, and returns validation errors per field', async () => {
    const created = await call('POST', '/v1/items', {
      category_id: cat['food.packaged'],
      product: {
        brand: 'Acme',
        name: 'Granola Clusters',
        identifiers: [{ type: 'UPC', value: '036000291452' }],
      },
    });
    expect(created.body.matches[0]).toMatchObject({ level: 'likely' });
    const outside = await call('PATCH', `/v1/items/${created.body.item.id}`, {
      values: { lot_number: 'L999' },
    });
    expect(outside.body.matches[0]).toMatchObject({ level: 'not_affected' });

    const bad = await call('PATCH', `/v1/items/${created.body.item.id}`, {
      values: { purchase_date: '2027-02-01', expiry_date: '2027-01-01' },
    });
    expect(bad.status).toBe(422);
    expect(bad.body.error.details.errors[0]).toMatchObject({ field: 'expiry_date' });
  });

  it('keeps households apart', async () => {
    const mine = await call('POST', '/v1/items', {
      category_id: cat['food.packaged'],
      product: { name: 'Oats' },
    });
    const other = await token(newUserId());
    expect((await call('GET', `/v1/items/${mine.body.item.id}`, undefined, other)).status).toBe(404);
    expect((await call('DELETE', `/v1/items/${mine.body.item.id}`, undefined, other)).status).toBe(404);
    expect((await call('DELETE', `/v1/items/${mine.body.item.id}`)).status).toBe(200);
  });

  it('registers a push device and sends a test alert on every channel', async () => {
    expect(
      (await call('POST', '/v1/push-tokens', { token: 'ExponentPushToken[abc123]', platform: 'ios' })).status,
    ).toBe(200);
    const sent = await call('POST', '/v1/me/test-alert');
    expect(sent.body.data.map((n: { channel: string; status: string }) => [n.channel, n.status])).toEqual([
      ['email', 'queued'],
      ['inapp', 'sent'],
      ['push', 'queued'],
    ]);
  });

  it('looks up a scanned code: barcode to product, DataMatrix to lot, expiry and serial', async () => {
    const created = await call('POST', '/v1/items', {
      category_id: cat['medicine.otc'] ?? cat['medicine'],
      entry_mode: 'barcode',
      product: {
        brand: 'Scanwell',
        name: 'Pain Relief 100 ct',
        identifiers: [{ type: 'UPC', value: '300123456785' }],
      },
      values: { expiry_date: '2027-01-31' },
    });
    expect(created.body).toMatchObject({ item: expect.anything() });

    // The DataMatrix on the same box: GTIN, expiry, lot and serial in one code (GS = FNC1).
    const dm = await call(
      'GET',
      `/v1/catalog/lookup?code=${encodeURIComponent('01003001234567851727013110A1B2C3\x1d21SN998877')}`,
    );
    expect(dm.status).toBe(200);
    expect(dm.body.scan).toMatchObject({
      lot: 'A1B2C3',
      expiry: '2027-01-31',
      serial: 'SN998877',
      ndc: '0012345678',
    });
    expect(dm.body.product).toMatchObject({ brand: 'Scanwell', name: 'Pain Relief 100 ct' });

    const unknown = await call('GET', '/v1/catalog/lookup?code=041220876549');
    expect(unknown.body.product).toBeNull();
    expect(unknown.body).toMatchObject({ external: 'asked', suggestion: null });
    expect(unknown.body.identifiers).toEqual([{ type: 'UPC', value: '041220876549' }]);
  });

  it('finds catalogue products despite case, punctuation and typos', async () => {
    for (const q of ['GRANOLA clusters', 'granola-clusters', 'granola clustrs']) {
      const r = await call('GET', `/v1/catalog/search?q=${encodeURIComponent(q)}`);
      expect(
        r.body.data.map((p: { name: string }) => p.name),
        q,
      ).toContain('Granola Clusters');
    }
  });
});
