import { purgeImports } from '@mera/domain';
import { createOcr } from '@mera/ocr';
import { createTestDb, newUserId, type TestDb } from '@mera/test-kit';
import { SignJWT } from 'jose';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { loadEnv } from '../src/env.js';

const SECRET = 'test-secret-at-least-32-characters-long!!';
const ocr = createOcr();
let db: TestDb;
let app: ReturnType<typeof createApp>;
let me: string;
let other: string;
let packaged: string;

const token = (sub: string, email: string) =>
  new SignJWT({ email, aal: 'aal1' })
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
const photo = (name: string) =>
  readFileSync(new URL(`../../../packages/ocr/test/fixtures/${name}`, import.meta.url)).toString('base64');

beforeAll(async () => {
  db = await createTestDb();
  app = createApp({
    sql: db.sql,
    env: loadEnv({ APP_ENV: 'test', DATABASE_URL: db.url, SUPABASE_JWT_SECRET: SECRET }),
    ocr,
    // Outside product databases and the VIN decoder: none answers (nothing leaves the test).
    fetchFn: async () => new Response('{}', { status: 404 }),
  });
  me = await token(newUserId(), 'me@example.test');
  other = await token(newUserId(), 'other@example.test');
  for (const t of [me, other]) await call('GET', '/v1/me', t);
  const [row] = await db.sql<{ id: string }[]>`select id from public.category where key = 'food.packaged'`;
  packaged = row!.id;
}, 60_000);
afterAll(async () => {
  await ocr.close();
  await db?.drop();
});

describe('label photos', () => {
  it('reads the lot and best-before date into the category form', async () => {
    const r = await call('POST', '/v1/imports/label', me, {
      image: photo('label-photo.jpg'),
      category_id: packaged,
    });
    expect(r.status).toBe(200);
    expect(r.body.values).toMatchObject({ lot_number: 'L2405B', best_before_date: '2027-03-15' });
    expect(r.body.confidence).toBeGreaterThan(40);
  }, 60_000);

  it('takes text read on the phone, and leaves out fields the category lacks', async () => {
    const [car] = await db.sql<{ id: string }[]>`select id from public.category where key = 'vehicles.cars'`;
    const cars = car!.id;
    const r = await call('POST', '/v1/imports/label', me, {
      text: 'LOT: A1\nVIN 1HGCM82633A004352',
      category_id: cars,
    });
    expect(r.status).toBe(200);
    expect(r.body.values).toEqual({ vin: '1HGCM82633A004352' });
  });

  it('refuses a file that is not a photo, and photos over the size limit', async () => {
    const bad = await call('POST', '/v1/imports/label', me, {
      image: Buffer.from('hello').toString('base64'),
    });
    expect(bad.status).toBe(422);
    await db.sql`update public.app_setting set value = jsonb_set(value, '{max_image_kb}', '1') where key = 'ocr'`;
    const big = await call('POST', '/v1/imports/label', me, { image: photo('label.png') });
    expect(big.status).toBe(422);
    expect(big.body.error.details.errors[0].code).toBe('too_large');
    await db.sql`update public.app_setting set value = jsonb_set(value, '{max_image_kb}', '8000') where key = 'ocr'`;
  });
});

describe('receipt photos', () => {
  let importId: string;

  it('reads the lines with store, date, price and a likely catalogue product', async () => {
    const added = await call('POST', '/v1/items', me, {
      category_id: packaged,
      product: { brand: 'Crunchwell', name: 'Granola 16 oz' },
    });
    expect(added.status).toBe(201);
    const r = await call('POST', '/v1/imports/receipt', me, { image: photo('receipt.png') });
    expect(r.status).toBe(201);
    importId = r.body.id;
    expect(r.body).toMatchObject({
      store: 'Freshway Market',
      date: '2026-12-20',
      total: 16.77,
      currency: 'USD',
    });
    expect(r.body.lines.map((l: { name: string }) => l.name)).toEqual([
      'Crunchwell Granola 16 oz',
      'Bananas',
      'Whole Milk 1 gal',
      'Peanut Butter Crmy',
    ]);
    expect(r.body.lines[0].product.id).toBe(added.body.item.catalog_product_id);
    expect(r.body.lines[1].values).toEqual({
      purchase_date: '2026-12-20',
      store: 'Freshway Market',
      price: { value: 1.25, unit: 'USD' },
      quantity: 2,
    });
    expect(r.body.text).toBeUndefined();
  }, 60_000);

  it('marks a line as added when its item is saved', async () => {
    const r = await call('GET', `/v1/imports/${importId}`, me);
    const line = r.body.lines[0];
    const item = await call('POST', '/v1/items', me, {
      category_id: packaged,
      product: { catalog_product_id: line.product.id },
      values: line.values,
      entry_mode: 'receipt',
      import_line: { job_id: importId, line: 0 },
    });
    expect(item.status).toBe(201);
    expect(item.body.item).toMatchObject({
      entry_mode: 'receipt',
      store: 'Freshway Market',
      purchase_date: '2026-12-20',
    });
    const after = await call('GET', `/v1/imports/${importId}`, me);
    expect(after.body.lines[0].item_id).toBe(item.body.item.id);
    expect(after.body.lines[1].item_id).toBeNull();
  });

  it('is visible only to the household', async () => {
    expect((await call('GET', `/v1/imports/${importId}`, other)).status).toBe(404);
    const wrong = await call('POST', '/v1/items', other, {
      category_id: packaged,
      product: { name: 'Milk' },
      import_line: { job_id: importId, line: 1 },
    });
    expect(wrong.status).toBe(422);
  });

  it('clears the receipt text after its retention, keeping the lines', async () => {
    const [before] = await db.sql<
      { has: boolean }[]
    >`select extracted ? 'text' as has from public.import_job where id = ${importId}`;
    expect(before!.has).toBe(true);
    await db.sql`update public.import_job set purge_after = now() - interval '1 minute' where id = ${importId}`;
    expect((await purgeImports(db.sql)).purged).toBe(1);
    const [after] = await db.sql<{ has: boolean; n: number }[]>`
      select extracted ? 'text' as has, jsonb_array_length(extracted -> 'lines') as n from public.import_job where id = ${importId}`;
    expect(after).toEqual({ has: false, n: 4 });
  });

  it('says so when no product lines are found', async () => {
    const r = await call('POST', '/v1/imports/receipt', me, { text: 'THANK YOU\nTOTAL 3.00' });
    expect(r.status).toBe(422);
  });
});
