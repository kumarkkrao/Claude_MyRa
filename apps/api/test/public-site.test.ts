import { productIdFromSlug, productSlug } from '@mera/domain';
import { localMediaStore, type PhotoScreener } from '@mera/media';
import { createTestDb, newUserId, type TestDb } from '@mera/test-kit';
import { SignJWT } from 'jose';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { loadEnv } from '../src/env.js';

const SECRET = 'test-secret-at-least-32-characters-long!!';
const dir = mkdtempSync(path.join(tmpdir(), 'mera-public-'));
let db: TestDb;
let app: ReturnType<typeof createApp>;
let ana: string;
let ben: string;
let tester: string;
let productId: string;
const UPC = '012000161155';

/** Blue pictures are borderline (held for staff); everything else is fine. */
const screener: PhotoScreener = {
  async screen(jpeg) {
    const { dominant } = await sharp(jpeg).stats();
    const held = dominant.b > 200 && dominant.r < 80;
    return { Neutral: held ? 0.6 : 0.95, Drawing: 0.01, Sexy: 0.02, Porn: held ? 0.3 : 0.01, Hentai: 0.01 };
  },
};
const picture = async (r: number, g: number, b: number) =>
  (
    await sharp({ create: { width: 300, height: 200, channels: 3, background: { r, g, b } } })
      .jpeg()
      .toBuffer()
  ).toString('base64');
const token = (sub: string, email: string) =>
  new SignJWT({ email, aal: 'aal1' })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(sub)
    .setAudience('authenticated')
    .setExpirationTime('1h')
    .sign(new TextEncoder().encode(SECRET));

async function call(method: string, p: string, tok?: string, body?: unknown) {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (tok) headers.authorization = `Bearer ${tok}`;
  if (method !== 'GET') headers['idempotency-key'] = randomUUID();
  const res = await app.request(p, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null, headers: res.headers, text };
}

beforeAll(async () => {
  db = await createTestDb();
  app = createApp({
    sql: db.sql,
    env: loadEnv({ APP_ENV: 'test', DATABASE_URL: db.url, SUPABASE_JWT_SECRET: SECRET }),
    media: localMediaStore(dir),
    screener,
  });
  ana = await token(newUserId(), 'ana.lopez@mail.invalid');
  ben = await token(newUserId(), 'ben@mail.invalid');
  tester = await token(newUserId(), 'tester@example.test');
  for (const t of [ana, ben, tester]) await call('GET', '/v1/me', t);
  await call('PATCH', '/v1/me', ana, { display_name: 'Ana María López' });
  const [cat] = await db.sql<{ id: string }[]>`select id from public.category where key = 'food.packaged'`;
  for (const t of [ana, ben, tester]) {
    const r = await call('POST', '/v1/items', t, {
      category_id: cat!.id,
      product: { brand: 'Pepsi', name: 'Cola 12 pack', identifiers: [{ type: 'UPC', value: UPC }] },
    });
    productId = r.body.item.catalog_product_id;
  }
}, 60_000);
afterAll(async () => {
  await db?.drop();
  rmSync(dir, { recursive: true, force: true });
});

describe('public addresses', () => {
  it('slugs are clean and the id is read back from the address', () => {
    expect(productSlug('Pepsi', 'Pepsi Cola 12 oz')).toBe('pepsi-cola-12-oz');
    expect(productSlug('Häagen-Dazs', 'Crème & Cookies')).toBe('haagen-dazs-creme-and-cookies');
    expect(productSlug(null, '!!!')).toBe('product');
    const id = '01a2a3d6-c3a5-7f39-a7b7-f08521c8995b';
    expect(productIdFromSlug(`pepsi-cola-${id}`)).toBe(id);
    expect(productIdFromSlug('pepsi-cola')).toBeNull();
  });
});

describe('public product pages', () => {
  it('a product has no public page until it has a published review from a real account', async () => {
    expect((await call('GET', `/v1/public/products/${productId}`)).status).toBe(404);
    // A test account's review never makes a page.
    await call('PUT', `/v1/products/${productId}/reviews/mine`, tester, { rating: 1, body: 'test review' });
    expect((await call('GET', `/v1/public/products/${productId}`)).status).toBe(404);
    const mine = await call('GET', `/v1/products/${productId}/reviews`, ana);
    expect(mine.body).toMatchObject({ public_url: null, shown_as: 'Ana L.' });
  });

  it('shows the product, rating and reviews, and nothing private', async () => {
    const posted = await call('PUT', `/v1/products/${productId}/reviews/mine`, ana, {
      rating: 5,
      title: 'Great',
      body: 'Cold and fizzy.',
      photos: [await picture(30, 200, 30), await picture(20, 20, 250)],
    });
    expect(posted.status).toBe(200);
    expect(posted.body.public_url).toMatch(
      /^https:\/\/mera\.test\/products\/pepsi-cola-12-pack-[0-9a-f-]{36}$/,
    );
    await call('PUT', `/v1/products/${productId}/reviews/mine`, ben, { rating: 3 });

    const page = await call('GET', `/v1/public/products/${productId}`);
    expect(page.status).toBe(200);
    expect(page.headers.get('cache-control')).toContain('public');
    expect(page.body).toMatchObject({
      brand: 'Pepsi',
      name: 'Cola 12 pack',
      gtins: [UPC],
      summary: { average: 4, count: 2 },
      indexable: false,
      category: { key: 'food.packaged', names: ['Food', 'Packaged food'] },
    });
    expect(page.body.path).toBe(`/products/pepsi-cola-12-pack-${productId}`);
    const authors = page.body.reviews.map((r: { author: string }) => r.author).sort();
    expect(authors).toEqual(['A MERA user', 'Ana L.']);
    // Only the photo that passed screening is public.
    const anaReview = page.body.reviews.find((r: { author: string }) => r.author === 'Ana L.');
    expect(anaReview.photos).toHaveLength(1);
    const img = await app.request(`/v1/public/review-photos/${anaReview.photos[0].id}?v=thumb`);
    expect(img.headers.get('content-type')).toBe('image/jpeg');
    expect(img.headers.get('cache-control')).toContain('public');
    const [held] = await db.sql<
      { id: string }[]
    >`select id from public.product_review_photo where status = 'held'`;
    expect((await app.request(`/v1/public/review-photos/${held!.id}`)).status).toBe(404);

    // Nothing that identifies people or their items, and no recall or coupon data.
    for (const leak of [
      'mail.invalid',
      'example.test',
      'user_id',
      'household',
      'recall',
      'coupon',
      'test review',
    ])
      expect(page.text).not.toContain(leak);
  });

  it('browses and searches reviewed products, by category, words or barcode', async () => {
    const path = `/products/pepsi-cola-12-pack-${productId}`;
    const all = await call('GET', '/v1/public/browse');
    expect(all.body).toMatchObject({ total: 1, page: 1, pages: 1 });
    expect(all.body.data[0]).toMatchObject({ path, brand: 'Pepsi', category: 'Packaged food', count: 2 });
    expect((await call('GET', '/v1/public/browse?category=food')).body.total).toBe(1);
    expect((await call('GET', '/v1/public/browse?category=baby')).body.total).toBe(0);
    expect((await call('GET', '/v1/public/browse?category=nope')).status).toBe(404);
    expect((await call('GET', '/v1/public/browse?q=cola%20PEPSI')).body.total).toBe(1);
    expect((await call('GET', '/v1/public/browse?q=cola%20sprite')).body.total).toBe(0);
    expect((await call('GET', `/v1/public/browse?q=${UPC}`)).body.total).toBe(1);
    expect((await call('GET', '/v1/public/browse?q=0012000161155')).body.total).toBe(1);

    const cats = await call('GET', '/v1/public/categories');
    expect(cats.body.data).toEqual([
      { key: 'food', name: 'Food', parent_key: null, path: '/categories/food', count: 1 },
      {
        key: 'food.packaged',
        name: 'Packaged food',
        parent_key: 'food',
        path: '/categories/food/packaged',
        count: 1,
      },
    ]);
    expect(cats.text).not.toContain('recall');

    // A signed-in owner's own items of a product (the website's "In your items" box).
    const mine = await call('GET', `/v1/items?product_id=${productId}`, ana);
    expect(mine.body.data).toHaveLength(1);
    expect(mine.body.data[0].catalog_product_id).toBe(productId);
    expect((await call('GET', `/v1/items?product_id=${randomUUID()}`, ana)).body.data).toEqual([]);
    expect((await call('GET', `/v1/items?product_id=${productId}`)).status).toBe(401);
  });

  it("shows test accounts' reviews only on a local PC that asks for it", async () => {
    const { showTestReviewsOnPublicSite } = await import('@mera/domain');
    const before = (await call('GET', `/v1/public/products/${productId}`)).body.summary.count;
    showTestReviewsOnPublicSite(true);
    try {
      expect((await call('GET', `/v1/public/products/${productId}`)).body.summary.count).toBe(before + 1);
    } finally {
      showTestReviewsOnPublicSite(false);
    }
    expect((await call('GET', `/v1/public/products/${productId}`)).body.summary.count).toBe(before);
    // The API turns it on only in development: any other APP_ENV ignores the setting.
    const other = createApp({
      sql: db.sql,
      env: loadEnv({
        APP_ENV: 'test',
        DATABASE_URL: db.url,
        SUPABASE_JWT_SECRET: SECRET,
        MERA_PUBLIC_SHOW_TEST: 'true',
      }),
      media: localMediaStore(dir),
      screener,
    });
    const res = await other.request(`/v1/public/products/${productId}`);
    expect(((await res.json()) as { summary: { count: number } }).summary.count).toBe(before);
  });

  it('lists public pages for the sitemap, and follows merged products', async () => {
    const list = await call('GET', '/v1/public/products');
    expect(list.body.data).toEqual([
      { path: `/products/pepsi-cola-12-pack-${productId}`, updated_at: expect.any(String) },
    ]);
    const site = await call('GET', '/v1/public/site');
    expect(site.body).toMatchObject({
      enabled: true,
      indexing: false,
      base_url: 'https://mera.test',
      ios_app_id: null,
    });

    const [other] = await db.sql<{ id: string }[]>`
      insert into public.catalog_product (category_id, brand, name, status, merged_into_id)
      select category_id, brand, 'Cola twelve pack', 'merged', id from public.catalog_product where id = ${productId}
      returning id`;
    const moved = await call('GET', `/v1/public/products/${other!.id}`);
    expect(moved.body).toEqual({ moved_to: `/products/pepsi-cola-12-pack-${productId}` });

    // A review hidden by reports or staff takes the page away when it was the last one.
    await db.sql`update public.product_review set status = 'hidden' where product_id = ${productId}`;
    expect((await call('GET', `/v1/public/products/${productId}`)).status).toBe(404);
    expect((await call('GET', '/v1/public/products')).body.data).toHaveLength(0);
  });
});
