import {
  addPartnerSender,
  COUPON_EMAIL_TEMPLATE,
  createPartner,
  grantStaffRole,
  issuePartnerKey,
  matchRecall,
  receiveRecallEmail,
  setPartnerBrands,
  submitPartnerRecall,
  systemActor,
  updatePartner,
} from '@mera/domain';
import { localMediaStore, type PhotoScreener, type ScreenScores } from '@mera/media';
import { createTestDb, newUserId, type TestDb } from '@mera/test-kit';
import { SignJWT } from 'jose';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { loadEnv } from '../src/env.js';

const SECRET = 'test-secret-at-least-32-characters-long!!';
const dir = mkdtempSync(path.join(tmpdir(), 'mera-engage-'));
let db: TestDb;
let app: ReturnType<typeof createApp>;
let me: string;
let meId: string;
let other: string;
let otherId: string;
let stranger: string;
let moderator: string;
let support: string;
let packaged: string;
let productId: string;
let itemId: string;
const UPC = '036000291452';

/** A fake screener: a red picture counts as explicit, a blue one as borderline, the rest as fine. */
const screener: PhotoScreener = {
  async screen(jpeg) {
    const { dominant } = await sharp(jpeg).stats();
    const s: ScreenScores = { Neutral: 0.95, Drawing: 0.01, Sexy: 0.02, Porn: 0.01, Hentai: 0.01 };
    if (dominant.r > 200 && dominant.b < 80) return { ...s, Neutral: 0.05, Porn: 0.9 };
    if (dominant.b > 200 && dominant.r < 80) return { ...s, Neutral: 0.6, Porn: 0.3 };
    return s;
  },
};
const picture = async (r: number, g: number, b: number) =>
  (
    await sharp({ create: { width: 400, height: 300, channels: 3, background: { r, g, b } } })
      .jpeg()
      .toBuffer()
  ).toString('base64');

const token = (sub: string, email: string, aal = 'aal2') =>
  new SignJWT({ email, aal })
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

const addItem = (tok: string) =>
  call('POST', '/v1/items', tok, {
    category_id: packaged,
    product: {
      brand: 'Crunchwell',
      name: 'Honey Oat Granola 16 oz',
      identifiers: [{ type: 'UPC', value: UPC }],
    },
  });

beforeAll(async () => {
  db = await createTestDb();
  app = createApp({
    sql: db.sql,
    env: loadEnv({ APP_ENV: 'test', DATABASE_URL: db.url, SUPABASE_JWT_SECRET: SECRET }),
    media: localMediaStore(dir),
    screener,
  });
  meId = newUserId();
  otherId = newUserId();
  me = await token(meId, 'kumar@mail.invalid', 'aal1');
  other = await token(otherId, 'Other.Person@mail.invalid', 'aal1');
  stranger = await token(newUserId(), 'stranger@mail.invalid', 'aal1');
  const m = newUserId();
  const s = newUserId();
  moderator = await token(m, 'mod@mail.invalid');
  support = await token(s, 'support@mail.invalid');
  for (const t of [me, other, stranger, moderator, support]) await call('GET', '/v1/me', t);
  await call('PATCH', '/v1/me', me, { display_name: 'Kumar Rao' });
  await grantStaffRole(db.sql, systemActor(), m, 'moderator');
  await grantStaffRole(db.sql, systemActor(), s, 'support');
  const [row] = await db.sql<{ id: string }[]>`select id from public.category where key = 'food.packaged'`;
  packaged = row!.id;
  const mine = await addItem(me);
  itemId = mine.body.item.id;
  productId = mine.body.item.catalog_product_id;
  await addItem(other);
}, 60_000);
afterAll(async () => {
  await db?.drop();
  rmSync(dir, { recursive: true, force: true });
});

describe('reviews', () => {
  it('only people who have the product can review; blocked words and explicit photos are refused', async () => {
    const st = await call('PUT', `/v1/products/${productId}/reviews/mine`, stranger, { rating: 5 });
    expect(st.status).toBe(403);

    const rude = await call('PUT', `/v1/products/${productId}/reviews/mine`, me, {
      rating: 1,
      body: 'This is sh1t',
    });
    expect(rude.status).toBe(422);
    expect(rude.body.error.details.errors[0]).toMatchObject({ field: 'body', code: 'not_allowed' });

    const explicit = await call('PUT', `/v1/products/${productId}/reviews/mine`, me, {
      rating: 4,
      photos: [await picture(250, 20, 20)],
    });
    expect(explicit.status).toBe(422);
    expect(explicit.body.error.details.errors[0]).toMatchObject({
      field: 'photos.0',
      code: 'photo_not_allowed',
    });

    const tooMany = await call('PUT', `/v1/products/${productId}/reviews/mine`, me, {
      rating: 4,
      photos: await Promise.all([1, 2, 3, 4].map(() => picture(30, 200, 30))),
    });
    expect(tooMany.status).toBe(422);

    // A fine photo shows; a borderline one waits for staff and only its author sees it.
    const ok = await call('PUT', `/v1/products/${productId}/reviews/mine`, me, {
      rating: 4,
      title: 'Crunchy',
      body: 'Great with milk!',
      photos: [await picture(30, 200, 30), await picture(20, 20, 250)],
    });
    expect(ok.status).toBe(200);
    expect(ok.body.mine.photos.map((p: { status: string }) => p.status).sort()).toEqual(['held', 'visible']);
    expect(ok.body.mine.author).toBe('Kumar R.');
    const shown = ok.body.mine.photos.find((p: { status: string }) => p.status === 'visible');
    expect((await app.request(shown.url)).headers.get('content-type')).toBe('image/jpeg');

    const seen = await call('GET', `/v1/products/${productId}/reviews`, other);
    expect(seen.body.summary).toMatchObject({ count: 1, average: 4 });
    expect(seen.body.can_review).toBe(true);
    expect(seen.body.reviews[0].photos).toHaveLength(1);

    // Moderation: the held photo is in the queue; approving shows it to everyone.
    expect((await call('GET', '/v1/admin/reviews', me)).status).toBe(403);
    const queue = await call('GET', '/v1/admin/reviews', moderator);
    const held = queue.body.data[0].photos.find((p: { status: string }) => p.status === 'held');
    expect(held).toBeDefined();
    expect(
      (await call('POST', `/v1/admin/review-photos/${held.id}`, support, { status: 'visible' })).status,
    ).toBe(403);
    expect(
      (await call('POST', `/v1/admin/review-photos/${held.id}`, moderator, { status: 'visible' })).status,
    ).toBe(200);
    expect(
      (await call('GET', `/v1/products/${productId}/reviews`, other)).body.reviews[0].photos,
    ).toHaveLength(2);

    // Keeping one photo on edit removes the other.
    const kept = await call('PUT', `/v1/products/${productId}/reviews/mine`, me, {
      rating: 5,
      keep_photo_ids: [held.id],
    });
    expect(kept.body.mine.photos).toHaveLength(1);
    expect(kept.body.summary.average).toBe(5);
  });

  it('reports hide a review once there are enough; staff can show it again', async () => {
    await db.sql`update public.app_setting set value = jsonb_set(value, '{auto_hide_reports}', '1') where key = 'reviews'`;
    const r = await call('GET', `/v1/products/${productId}/reviews`, other);
    const id = r.body.reviews[0].id;
    expect((await call('POST', `/v1/reviews/${id}/report`, me, { reason: 'spam' })).status).toBe(409);
    expect((await call('POST', `/v1/reviews/${id}/report`, other, { reason: 'spam' })).status).toBe(200);
    expect((await call('GET', `/v1/products/${productId}/reviews`, other)).body.reviews).toHaveLength(0);
    expect((await call('POST', `/v1/admin/reviews/${id}`, moderator, { status: 'published' })).status).toBe(
      200,
    );
    expect((await call('GET', `/v1/products/${productId}/reviews`, other)).body.reviews).toHaveLength(1);
  });
});

describe('coupons', () => {
  let key: string;
  let orgId: string;
  const post = (body: unknown) =>
    app.request('/v1/partner/coupons', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${key}`,
        'idempotency-key': randomUUID(),
      },
      body: JSON.stringify(body),
    });
  const coupon = (ref: string, extra: Record<string, unknown> = {}) => ({
    sourceReference: ref,
    title: '$2 off Crunchwell Granola',
    offer: '$2.00 off',
    brand: 'Crunchwell',
    products: [{ type: 'UPC', value: UPC }],
    code: '811000123456',
    codeFormat: 'ean13',
    expiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10),
    ...extra,
  });

  beforeAll(async () => {
    const staff = systemActor();
    const org = await createPartner(db.sql, staff, { name: 'Crunchwell Foods', require_review_first_n: 0 });
    orgId = org.id;
    await setPartnerBrands(db.sql, staff, org.id, ['Crunchwell'], []);
    await updatePartner(db.sql, staff, org.id, { status: 'verified' });
    key = (await issuePartnerKey(db.sql, staff, org.id, { env: 'production' })).api_key;
  });

  it('a key needs the coupon scopes; bad coupons come back with reasons', async () => {
    const recallOnly = await issuePartnerKey(db.sql, systemActor(), orgId, {
      env: 'production',
      scopes: ['recalls:write'],
    });
    const refused = await app.request('/v1/partner/coupons', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${recallOnly.api_key}`,
        'idempotency-key': randomUUID(),
      },
      body: JSON.stringify(coupon('X')),
    });
    expect(refused.status).toBe(403);
    const brand = await post(coupon('X', { brand: 'Zestwell' }));
    expect(brand.status).toBe(422);
    expect(JSON.stringify(await brand.json())).toContain('not approved');
    expect((await post(coupon('X', { code: '12' }))).status).toBe(422);
    expect((await post(coupon('X', { code: null, codeFormat: null }))).status).toBe(422);
  });

  it('everyone with the product sees an "all" coupon, with a code to scan; withdrawn ones go', async () => {
    const res = await post(coupon('CW-ALL-1'));
    expect(await res.json()).toMatchObject({ status: 'published', outcome: 'new' });
    const onItem = await call('GET', `/v1/coupons?item_id=${itemId}`, me);
    expect(onItem.body.data).toHaveLength(1);
    const c = onItem.body.data[0];
    expect(c).toMatchObject({ offer: '$2.00 off', organisation: 'Crunchwell Foods', used_at: null });
    const png = await app.request(c.code_image_url);
    expect(png.headers.get('content-type')).toBe('image/png');
    expect((await app.request(c.code_image_url.replace(/sig=[^&]+/, 'sig=00'))).status).toBe(404);
    expect((await call('GET', '/v1/coupons', stranger)).body.data).toHaveLength(0);

    const used = await call('POST', `/v1/coupons/${c.id}/used`, me, { used: true });
    expect(used.body.used_at).not.toBeNull();

    // Updating keeps one coupon; withdrawing hides it.
    await post(coupon('CW-ALL-1', { offer: '$3.00 off' }));
    expect((await call('GET', '/v1/coupons', me)).body.data[0].offer).toBe('$3.00 off');
    await app.request('/v1/partner/coupons/CW-ALL-1/withdraw', {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'idempotency-key': randomUUID() },
    });
    expect((await call('GET', '/v1/coupons', me)).body.data).toHaveLength(0);
  });

  it('email-list coupons reach only the hashed addresses, and alert them', async () => {
    const hash = createHash('sha256').update('other.person@mail.invalid').digest('hex');
    await post(coupon('CW-LIST-1', { products: [], audience: { type: 'emails', emailSha256: [hash] } }));
    expect((await call('GET', '/v1/coupons', me)).body.data).toHaveLength(0);
    const theirs = await call('GET', '/v1/coupons', other);
    expect(theirs.body.data.map((c: { audience: string }) => c.audience)).toEqual(['emails']);
    const [alert] = await db.sql`
      select e.event_type from public.notification_event e
       where e.event_type = 'coupon.offer' and e.payload ->> 'brand' = 'Crunchwell'`;
    expect(alert).toBeDefined();
    const mine = await app.request('/v1/partner/coupons', { headers: { authorization: `Bearer ${key}` } });
    expect(JSON.stringify(await mine.json())).not.toContain('mail.invalid');
  });

  it('an approved address can email a coupon in the template; a recall email still goes to recalls', async () => {
    await addPartnerSender(db.sql, systemActor(), orgId, 'offers@crunchwell.invalid');
    const [sender] = await db.sql<{ id: string }[]>`
      select id from public.partner_email_sender where email = 'offers@crunchwell.invalid'`;
    await db.sql`update public.partner_email_sender set approved_at = now() where id = ${sender!.id}`;
    const text = COUPON_EMAIL_TEMPLATE.replace(
      '2027-06-30',
      new Date(Date.now() + 86_400_000 * 20).toISOString().slice(0, 10),
    );
    const res = await receiveRecallEmail(db.sql, {
      from: 'Crunchwell <offers@crunchwell.invalid>',
      subject: 'Spring offer',
      text,
      dkim: 'pass',
    });
    expect(res).toMatchObject({ status: 'published', outcome: 'new' });
    const [c] =
      await db.sql`select channel, code_format, promo_code from public.coupon where id = ${(res as { coupon_id: string }).coupon_id}`;
    expect(c).toEqual({ channel: 'email', code_format: 'ean13', promo_code: 'SPRING2' });
    const list = await receiveRecallEmail(db.sql, {
      from: 'offers@crunchwell.invalid',
      subject: 'Coupon for a list',
      text: text.replace('Audience: all', 'Audience: emails'),
      dkim: 'pass',
    });
    expect(list).toMatchObject({ status: 'rejected' });
  });

  it('a recall coupon reaches the people the recall affects, on the recalled item', async () => {
    const posted = await submitPartnerRecall(db.sql, {
      orgId,
      env: 'production',
      channel: 'api',
      payload: {
        sourceReference: 'CW-R1',
        title: 'Crunchwell granola recall',
        countries: ['US'],
        severity: 'class_i',
        publishedAt: new Date().toISOString().slice(0, 10),
        products: [
          { brand: 'Crunchwell', name: 'Honey Oat Granola', identifiers: [{ type: 'UPC', value: UPC }] },
        ],
      },
    });
    await matchRecall(db.sql, posted.recall_id!);
    const res = await post(
      coupon('CW-REPL-1', { offer: 'Free bag', audience: { type: 'recall', recallReference: 'CW-R1' } }),
    );
    expect(await res.json()).toMatchObject({ status: 'published' });
    const onItem = await call('GET', `/v1/coupons?item_id=${itemId}`, me);
    expect(onItem.body.data.map((c: { offer: string }) => c.offer)).toContain('Free bag');
    expect((await call('GET', '/v1/coupons', stranger)).body.data).toHaveLength(0);
    expect(
      (await post(coupon('CW-REPL-2', { audience: { type: 'recall', recallReference: 'NOPE' } }))).status,
    ).toBe(422);
  });
});

describe('feedback', () => {
  it('a person rates and writes; support replies (alerting them); they answer and raise the rating', async () => {
    const bad = await call('POST', '/v1/feedback', me, { rating: 2, category: 'nope', message: 'x' });
    expect(bad.status).toBe(422);
    const f = await call('POST', '/v1/feedback', me, {
      rating: 2,
      category: 'recalls',
      message: 'An alert came for a lot I do not have.',
    });
    expect(f.body).toMatchObject({ status: 'open', rating: 2, first_rating: 2 });

    expect((await call('GET', '/v1/admin/feedback', me)).status).toBe(403);
    const list = await call('GET', '/v1/admin/feedback', support);
    expect(list.body.data[0]).toMatchObject({ id: f.body.id, email: 'kumar@mail.invalid' });
    const reply = await call('POST', `/v1/admin/feedback/${f.body.id}/reply`, support, {
      message: 'Sorry! Open the item and choose "Not my lot" to stop it.',
    });
    expect(reply.body.status).toBe('answered');
    const [alert] = await db.sql`
      select 1 from public.notification n join public.notification_event e on e.id = n.event_id
       where e.event_type = 'feedback.reply' and n.user_id = ${meId} and n.channel = 'inapp'`;
    expect(alert).toBeDefined();

    const back = await call('POST', `/v1/feedback/${f.body.id}/messages`, me, {
      message: 'That worked, thanks.',
    });
    expect(back.body.status).toBe('open');
    expect(back.body.messages.map((m: { author: string }) => m.author)).toEqual(['user', 'staff', 'user']);
    const rated = await call('PUT', `/v1/feedback/${f.body.id}/rating`, me, { rating: 5 });
    expect(rated.body).toMatchObject({ rating: 5, first_rating: 2 });
    expect((await call('GET', `/v1/feedback`, other)).body.data).toHaveLength(0);
    expect((await call('POST', `/v1/feedback/${f.body.id}/messages`, other, { message: 'hi' })).status).toBe(
      404,
    );

    await call('POST', `/v1/admin/feedback/${f.body.id}/status`, support, { status: 'resolved' });
    const stats = (await call('GET', '/v1/admin/feedback?status=all', support)).body.stats;
    expect(stats).toMatchObject({ first_average: 2, average: 5 });
    void otherId;
  });
});
