import { purgeImports } from '@mera/domain';
import { localMediaStore } from '@mera/media';
import { createOcr } from '@mera/ocr';
import { createTestDb, newUserId, type TestDb } from '@mera/test-kit';
import { SignJWT } from 'jose';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { loadEnv } from '../src/env.js';

const SECRET = 'test-secret-at-least-32-characters-long!!';
const ocr = createOcr();
const dir = mkdtempSync(path.join(tmpdir(), 'mera-photos-'));
const asked: string[] = [];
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
const fixture = (name: string) =>
  readFileSync(new URL(`../../../packages/ocr/test/fixtures/${name}`, import.meta.url)).toString('base64');
/** Fetch a signed photo link the way the phone does: no sign-in header. */
const open = async (url: string) => app.request(url);
const files = () => readdirSync(dir, { recursive: true }).filter((f) => String(f).endsWith('.jpg'));

beforeAll(async () => {
  db = await createTestDb();
  app = createApp({
    sql: db.sql,
    env: loadEnv({ APP_ENV: 'test', DATABASE_URL: db.url, SUPABASE_JWT_SECRET: SECRET }),
    ocr,
    media: localMediaStore(dir),
    // Outside product databases: none answers (and nothing leaves the test).
    fetchFn: async (url) => {
      asked.push(url);
      return new Response('{}', { status: 404 });
    },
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
  rmSync(dir, { recursive: true, force: true });
});

describe('photos of each side of a pack', () => {
  it('reads the barcode and the GS1 code on the back: product, lot and date', async () => {
    const known = await call('POST', '/v1/items', me, {
      category_id: packaged,
      product: {
        brand: 'Crunchwell',
        name: 'Honey Oat Granola 16 oz',
        identifiers: [{ type: 'UPC', value: '036000291452' }],
      },
    });
    expect(known.status).toBe(201);
    const r = await call('POST', '/v1/imports/label', me, {
      image: fixture('pack-back-photo.jpg'),
      category_id: packaged,
    });
    expect(r.status).toBe(200);
    expect(r.body.barcode).toBe('036000291452');
    expect(r.body.product).toMatchObject({ brand: 'Crunchwell', name: 'Honey Oat Granola 16 oz' });
    expect(r.body.values).toMatchObject({ lot_number: 'L2405B', best_before_date: '2027-03-15' });
    expect(r.body.findings.some((f: { line: string }) => f.line === 'DataMatrix')).toBe(true);
  }, 60_000);

  it('guesses the brand and name from the front when no code gives the product', async () => {
    const r = await call('POST', '/v1/imports/label', me, {
      image: fixture('pack-front.png'),
      category_id: packaged,
    });
    expect(r.status).toBe(200);
    expect(r.body.product).toBeNull();
    expect(r.body.guess.brand).toMatch(/crunchwell/i);
    expect(r.body.guess.name).toMatch(/Honey Oat Granola 16 oz/i);
  }, 60_000);
});

describe('my product photos', () => {
  let itemId: string;
  const photoIds: string[] = [];

  it('keeps photos on an item, smaller and without location data, in order', async () => {
    const item = await call('POST', '/v1/items', me, {
      category_id: packaged,
      product: { name: 'Photo test' },
    });
    itemId = item.body.item.id;
    const gps = await sharp(Buffer.from(fixture('pack-front.png'), 'base64'))
      .resize(3000)
      .withExif({ IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '40/1 26/1 46/1' } })
      .jpeg()
      .toBuffer();
    for (const image of [gps.toString('base64'), fixture('pack-back.png')]) {
      const r = await call('POST', `/v1/items/${itemId}/photos`, me, { image });
      expect(r.status).toBe(201);
      photoIds.push(r.body.id);
    }
    const list = await call('GET', `/v1/items/${itemId}/photos`, me);
    expect(list.body.data.map((p: { id: string }) => p.id)).toEqual(photoIds);
    const res = await open(list.body.data[0].url);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/jpeg');
    const meta = await sharp(Buffer.from(await res.arrayBuffer())).metadata();
    expect(meta.width).toBe(2000);
    expect(meta.exif).toBeUndefined();
    const thumb = await sharp(
      Buffer.from(await (await open(list.body.data[0].thumb_url)).arrayBuffer()),
    ).metadata();
    expect(thumb.width).toBe(480);
  }, 60_000);

  it('are private: others cannot list, add or remove them, and links cannot be altered', async () => {
    expect((await call('GET', `/v1/items/${itemId}/photos`, other)).status).toBe(404);
    expect(
      (await call('POST', `/v1/items/${itemId}/photos`, other, { image: fixture('pack-back.png') })).status,
    ).toBe(404);
    expect((await call('DELETE', `/v1/items/${itemId}/photos/${photoIds[0]}`, other)).status).toBe(404);
    const list = await call('GET', `/v1/items/${itemId}/photos`, me);
    const url = new URL(list.body.data[0].url, 'http://api.test');
    url.searchParams.set('exp', String(Number(url.searchParams.get('exp')) + 3600));
    expect((await open(url.pathname + url.search)).status).toBe(403);
    expect(
      (await open(list.body.data[0].url.replace(list.body.data[0].media_id, list.body.data[1].media_id)))
        .status,
    ).toBe(403);
  });

  it('are shared with the household: viewers look, members can also add', async () => {
    const partnerId = newUserId();
    const partner = await token(partnerId, 'partner@example.test');
    await call('GET', '/v1/me', partner);
    const [{ household_id }] =
      (await db.sql`select household_id from public.user_item where id = ${itemId}`) as unknown as [
        { household_id: string },
      ];
    await db.sql`insert into public.household_member (household_id, user_id, role, joined_at)
                 values (${household_id}, ${partnerId}, 'viewer', now())`;
    const seen = await call('GET', `/v1/items/${itemId}/photos`, partner);
    expect(seen.body.data.map((p: { id: string }) => p.id)).toEqual(photoIds);
    expect((await open(seen.body.data[0].url)).status).toBe(200);
    expect(
      (await call('POST', `/v1/items/${itemId}/photos`, partner, { image: fixture('pack-back.png') })).status,
    ).toBe(403);
    expect((await call('DELETE', `/v1/items/${itemId}/photos/${photoIds[0]}`, partner)).status).toBe(403);
    await db.sql`update public.household_member set role = 'member' where user_id = ${partnerId}`;
    const added = await call('POST', `/v1/items/${itemId}/photos`, partner, {
      image: fixture('pack-back.png'),
    });
    expect(added.status).toBe(201);
    expect((await call('DELETE', `/v1/items/${itemId}/photos/${added.body.id}`, me)).status).toBe(200);
  }, 60_000);

  it('refuses what is not a photo and stops at the limit', async () => {
    const bad = await call('POST', `/v1/items/${itemId}/photos`, me, {
      image: Buffer.from('not a photo').toString('base64'),
    });
    expect(bad.status).toBe(422);
    await db.sql`update public.app_setting set value = jsonb_set(value, '{max_photos_per_item}', '2') where key = 'media'`;
    const over = await call('POST', `/v1/items/${itemId}/photos`, me, { image: fixture('pack-back.png') });
    expect(over.status).toBe(402);
    expect(over.body.error.code).toBe('limit_reached');
    await db.sql`update public.app_setting set value = jsonb_set(value, '{max_photos_per_item}', '12') where key = 'media'`;
  });

  it('removing a photo deletes its files', async () => {
    const before = files().length;
    const list = await call('GET', `/v1/items/${itemId}/photos`, me);
    expect((await call('DELETE', `/v1/items/${itemId}/photos/${photoIds[0]}`, me)).status).toBe(200);
    expect(files().length).toBe(before - 2);
    expect((await open(list.body.data[0].url)).status).toBe(404);
    expect((await call('GET', `/v1/items/${itemId}/photos`, me)).body.data).toHaveLength(1);
  });
});

describe('kept receipts', () => {
  it('go with every product added from them, and stay until the last one lets go', async () => {
    const r = await call('POST', '/v1/imports/receipt', me, {
      image: fixture('receipt.png'),
      keep_photo: true,
    });
    expect(r.status).toBe(201);
    expect(r.body.media_id).toBeTruthy();
    const items: string[] = [];
    for (const line of [1, 2]) {
      const it = await call('POST', '/v1/items', me, {
        category_id: packaged,
        product: { name: r.body.lines[line].name },
        values: r.body.lines[line].values,
        entry_mode: 'receipt',
        import_line: { job_id: r.body.id, line },
      });
      expect(it.status).toBe(201);
      items.push(it.body.item.id);
    }
    const photos = await Promise.all(items.map((id) => call('GET', `/v1/items/${id}/photos`, me)));
    for (const p of photos)
      expect(p.body.data).toMatchObject([{ kind: 'receipt', media_id: r.body.media_id }]);
    const key = path.join(
      dir,
      (await db.sql`select storage_key from public.media_file where id = ${r.body.media_id}`)[0]!.storage_key,
    );
    // Past retention the text goes, but the receipt stays because items use it.
    await db.sql`update public.import_job set purge_after = now() - interval '1 minute' where id = ${r.body.id}`;
    expect(await purgeImports(db.sql, localMediaStore(dir))).toEqual({ purged: 1, files: 0 });
    await call('DELETE', `/v1/items/${items[0]}/photos/${photos[0]!.body.data[0].id}`, me);
    expect(existsSync(key)).toBe(true);
    await call('DELETE', `/v1/items/${items[1]}/photos/${photos[1]!.body.data[0].id}`, me);
    expect(existsSync(key)).toBe(false);
  }, 60_000);

  it('a kept receipt nobody added anything from is deleted after retention', async () => {
    const r = await call('POST', '/v1/imports/receipt', me, {
      image: fixture('receipt.png'),
      keep_photo: true,
    });
    expect((await call('GET', `/v1/imports/${r.body.id}`, other)).status).toBe(404);
    await db.sql`update public.import_job set purge_after = now() - interval '1 minute' where id = ${r.body.id}`;
    expect(await purgeImports(db.sql, localMediaStore(dir))).toEqual({ purged: 1, files: 1 });
  }, 60_000);

  it('without keep_photo nothing is stored', async () => {
    const before = files().length;
    const r = await call('POST', '/v1/imports/receipt', me, { image: fixture('receipt.png') });
    expect(r.body.media_id).toBeNull();
    expect(files().length).toBe(before);
  }, 60_000);
});
