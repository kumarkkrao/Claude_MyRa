import { purgeImports } from '@mera/domain';
import { createTestDb, newUserId, type TestDb } from '@mera/test-kit';
import { SignJWT } from 'jose';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { loadEnv } from '../src/env.js';

const SECRET = 'test-secret-at-least-32-characters-long!!';
const INBOUND = 'inbound-secret-at-least-24-chars';
let db: TestDb;
let app: ReturnType<typeof createApp>;
let me: string;
let meId: string;
let other: string;
let packaged: string;

const token = (sub: string, email: string) =>
  new SignJWT({ email, aal: 'aal1' })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(sub)
    .setAudience('authenticated')
    .setExpirationTime('1h')
    .sign(new TextEncoder().encode(SECRET));

async function call(method: string, p: string, tok: string, body?: unknown) {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    authorization: `Bearer ${tok}`,
  };
  if (method !== 'GET') headers['idempotency-key'] = randomUUID();
  const res = await app.request(p, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}
/** What the inbound mail service sends for each email it receives. */
const inbound = async (mail: Record<string, unknown>) => {
  const res = await app.request('/webhooks/inbound-email', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-mera-inbound-secret': INBOUND },
    body: JSON.stringify(mail),
  });
  return { status: res.status, body: (await res.json()) as { status: string } };
};
const fx = (name: string) =>
  readFileSync(
    new URL(`../../../packages/domain/test/fixtures/order-emails/${name}`, import.meta.url),
    'utf8',
  );

beforeAll(async () => {
  db = await createTestDb();
  app = createApp({
    sql: db.sql,
    env: loadEnv({
      APP_ENV: 'test',
      DATABASE_URL: db.url,
      SUPABASE_JWT_SECRET: SECRET,
      INBOUND_EMAIL_SECRET: INBOUND,
    }),
    fetchFn: async () => new Response('{}', { status: 404 }),
  });
  meId = newUserId();
  me = await token(meId, 'me@example.test');
  other = await token(newUserId(), 'other@example.test');
  for (const t of [me, other]) await call('GET', '/v1/me', t);
  const [row] = await db.sql<{ id: string }[]>`select id from public.category where key = 'food.packaged'`;
  packaged = row!.id;
}, 60_000);
afterAll(async () => {
  await db?.drop();
});

describe('pasted order emails', () => {
  let importId: string;

  it('become a list of products with shop, date, price and quantity', async () => {
    const known = await call('POST', '/v1/items', me, {
      category_id: packaged,
      product: { brand: 'Nutty', name: 'Peanut Butter Creamy 40 oz' },
    });
    const r = await call('POST', '/v1/imports/email', me, {
      text: fx('forwarded.txt'),
      subject: 'Fwd: Your Shopwell order',
    });
    expect(r.status).toBe(201);
    importId = r.body.id;
    expect(r.body).toMatchObject({
      kind: 'email',
      store: 'Shopwell',
      date: '2026-12-19',
      order_number: 'SW8812734',
    });
    expect(r.body.lines).toHaveLength(3);
    expect(r.body.lines[0].product?.id).toBe(known.body.item.catalog_product_id);
    expect(r.body.lines[1].values).toEqual({
      purchase_date: '2026-12-19',
      store: 'Shopwell',
      price: { value: 8.99, unit: 'USD' },
      quantity: 2,
    });
  });

  it('a line is added with entry mode email and shows as added', async () => {
    const line = (await call('GET', `/v1/imports/${importId}`, me)).body.lines[2];
    const item = await call('POST', '/v1/items', me, {
      category_id: packaged,
      product: { name: line.name },
      values: line.values,
      entry_mode: 'email',
      import_line: { job_id: importId, line: 2 },
    });
    expect(item.status).toBe(201);
    expect(item.body.item).toMatchObject({ entry_mode: 'email', store: 'Shopwell' });
    const list = await call('GET', '/v1/imports?kind=email', me);
    expect(list.body.data[0]).toMatchObject({
      id: importId,
      kind: 'email',
      store: 'Shopwell',
      lines: 3,
      added: 1,
    });
    expect((await call('GET', `/v1/imports/${importId}`, other)).status).toBe(404);
    expect((await call('GET', '/v1/imports', other)).body.data).toEqual([]);
  });

  it('refuses what is not an order, and an order with no products', async () => {
    const news = await call('POST', '/v1/imports/email', me, { text: fx('newsletter.txt') });
    expect(news.status).toBe(422);
    expect(news.body.error.details.errors[0].code).toBe('not_an_order');
    const empty = await call('POST', '/v1/imports/email', me, {
      text: 'Thank you for your order! Order total $5.00',
    });
    expect(empty.body.error.details.errors[0].code).toBe('no_lines');
  });

  it('clears the email text after its retention, keeping the lines', async () => {
    await db.sql`update public.import_job set purge_after = now() - interval '1 minute' where id = ${importId}`;
    await purgeImports(db.sql);
    const [row] = await db.sql<{ has: boolean; n: number }[]>`
      select extracted ? 'text' as has, jsonb_array_length(extracted -> 'lines') as n from public.import_job where id = ${importId}`;
    expect(row).toEqual({ has: false, n: 3 });
  });
});

describe('forwarding address', () => {
  let address: string;

  it('each person has their own, which stays the same until they ask for a new one', async () => {
    const a = await call('GET', '/v1/imports/email-address', me);
    expect(a.body.address).toMatch(/^[a-z0-9]{12}@in\.mera\.test$/);
    expect((await call('GET', '/v1/imports/email-address', me)).body.address).toBe(a.body.address);
    expect((await call('GET', '/v1/imports/email-address', other)).body.address).not.toBe(a.body.address);
    address = a.body.address;
  });

  it('an order forwarded to it becomes an import, with an in-app notice', async () => {
    const r = await inbound({
      to: [`Me <${address.toUpperCase().replace('@IN.MERA.TEST', '@in.mera.test')}>`],
      from: 'Me <me@example.test>',
      subject: 'Fwd: Order confirmation',
      html: fx('schema-org.html'),
    });
    expect(r.body.status).toBe('imported');
    const list = await call('GET', '/v1/imports?kind=email', me);
    expect(list.body.data[0]).toMatchObject({ store: 'Brightmart', lines: 2 });
    const [n] = await db.sql<{ title: string; body: string }[]>`
      select n.rendered ->> 'subject' as title, n.rendered ->> 'body' as body
        from public.notification n join public.notification_event e on e.id = n.event_id
       where e.event_type = 'import.email' and n.user_id = ${meId} and n.channel = 'inapp'`;
    expect(n).toEqual({ title: 'Order email received', body: 'Brightmart: 2 product(s) to add' });
  });

  it('drops mail that is not an order, to unknown addresses, and to an old address', async () => {
    expect((await inbound({ to: address, subject: 'Sale', text: fx('newsletter.txt') })).body.status).toBe(
      'ignored',
    );
    expect((await inbound({ to: 'nobody123456@in.mera.test', text: fx('forwarded.txt') })).body.status).toBe(
      'ignored',
    );
    const fresh = await call('POST', '/v1/imports/email-address/rotate', me);
    expect(fresh.body.address).not.toBe(address);
    expect((await inbound({ to: address, text: fx('forwarded.txt') })).body.status).toBe('ignored');
    expect((await inbound({ to: fresh.body.address, text: fx('forwarded.txt') })).body.status).toBe(
      'imported',
    );
    const [{ n }] =
      (await db.sql`select count(*)::int as n from public.import_job where kind = 'email_forward'`) as unknown as [
        { n: number },
      ];
    expect(n).toBe(3);
  });

  it('mail to other addresses still goes to the recall path', async () => {
    const r = await inbound({
      to: 'recalls@mera.test',
      from: 'someone@example.test',
      subject: 'x',
      text: 'y',
    });
    expect(r.body.status).toBe('ignored');
  });
});
