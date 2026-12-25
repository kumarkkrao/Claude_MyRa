import { createPartner, grantStaffRole, setPartnerBrands, systemActor } from '@mera/domain';
import { createTestDb, type TestDb } from '@mera/test-kit';
import { decodeJwt } from 'jose';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { loadEnv } from '../src/env.js';

const SECRET = 'test-secret-at-least-32-characters-long!!';
let db: TestDb;
let app: ReturnType<typeof createApp>;

async function call(method: string, p: string, body?: unknown, tok?: string) {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (tok) headers.authorization = `Bearer ${tok}`;
  if (method !== 'GET') headers['idempotency-key'] = randomUUID();
  const res = await app.request(p, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

const signUp = (email: string, password = 'correct horse 9', extra: object = {}) =>
  call('POST', '/v1/auth/local/sign-up', { email, password, ...extra });
const signIn = (email: string, password: string, extra: object = {}) =>
  call('POST', '/v1/auth/local/sign-in', { email, password, ...extra });

beforeAll(async () => {
  db = await createTestDb();
  app = createApp({
    sql: db.sql,
    env: loadEnv({ APP_ENV: 'development', DATABASE_URL: db.url, SUPABASE_JWT_SECRET: SECRET }),
  });
}, 60_000);
afterAll(async () => {
  await db?.drop();
});

describe('local sign-in (a developer or tester PC)', () => {
  it('is offered only in development', async () => {
    expect((await call('GET', '/v1/auth/config')).body).toMatchObject({
      mode: 'local',
      providers: ['google', 'microsoft'],
      password_min_length: 8,
    });
    const live = createApp({
      sql: db.sql,
      env: loadEnv({ APP_ENV: 'staging', DATABASE_URL: db.url, SUPABASE_JWT_SECRET: SECRET }),
    });
    const cfg = await (await live.request('/v1/auth/config')).json();
    expect(cfg).toMatchObject({ mode: 'supabase' });
    const res = await live.request('/v1/auth/local/sign-in', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'a@mail.invalid', password: 'whatever1' }),
    });
    expect(res.status).toBe(404);
  });

  it('signs up, keeps the name, refuses duplicates and weak passwords', async () => {
    const up = await signUp('Nora.Patel@mail.invalid', 'correct horse 9', { display_name: 'Nora Patel' });
    expect(up.status).toBe(200);
    expect(up.body.user).toMatchObject({ email: 'nora.patel@mail.invalid', display_name: 'Nora Patel' });
    const me = await call('GET', '/v1/me', undefined, up.body.token);
    expect(me.body.user).toMatchObject({ email: 'nora.patel@mail.invalid', display_name: 'Nora Patel' });
    expect((await signUp('nora.patel@mail.invalid')).status).toBe(409);
    const weak = await signUp('weak@mail.invalid', 'short');
    expect(weak.status).toBe(422);
    expect(weak.body.error.message).toMatch(/at least 8/);
    expect((await signUp('not-an-email', 'correct horse 9')).status).toBe(422);
  });

  it('signs in; Remember me decides how long; wrong answers do not reveal accounts', async () => {
    await signUp('sam@mail.invalid', 'sam password 1');
    const short = await signIn('SAM@mail.invalid', 'sam password 1');
    const long = await signIn('sam@mail.invalid', 'sam password 1', { remember: true });
    const hours = (t: string) => {
      const p = decodeJwt(t);
      return (p.exp! - p.iat!) / 3600;
    };
    expect(hours(short.body.token)).toBe(12);
    expect(hours(long.body.token)).toBe(30 * 24);
    expect(decodeJwt(short.body.token)).toMatchObject({ aud: 'authenticated', aal: 'aal1' });
    const wrong = await signIn('sam@mail.invalid', 'nope nope 1');
    const unknown = await signIn('nobody@mail.invalid', 'nope nope 1');
    expect([wrong.status, unknown.status]).toEqual([401, 401]);
    expect(wrong.body.error.message).toBe(unknown.body.error.message);
  });

  it('waits after too many wrong passwords', async () => {
    await signUp('lock@mail.invalid', 'lock password 1');
    for (let i = 0; i < 5; i++) await signIn('lock@mail.invalid', 'wrong password');
    const locked = await signIn('lock@mail.invalid', 'lock password 1');
    expect(locked.status).toBe(429);
    expect(locked.body.error.message).toMatch(/Too many wrong passwords/);
  });

  it('resets a forgotten password with a one-time link', async () => {
    await signUp('rita@mail.invalid', 'old password 1');
    expect((await call('POST', '/v1/auth/local/forgot', { email: 'rita@mail.invalid' })).status).toBe(200);
    expect((await call('POST', '/v1/auth/local/forgot', { email: 'ghost@mail.invalid' })).status).toBe(200);
    const emails = (await call('GET', '/v1/auth/local/emails')).body.data;
    expect(emails.map((e: { to_email: string }) => e.to_email)).toEqual(['rita@mail.invalid']);
    const link: string = emails[0].link;
    expect(link).toMatch(/^http:\/\/localhost:3001\/app\/reset-password\?token=[0-9a-f]{48}$/);
    const token = new URL(link).searchParams.get('token')!;
    expect((await call('POST', '/v1/auth/local/reset', { token, password: 'tiny' })).status).toBe(422);
    expect((await call('POST', '/v1/auth/local/reset', { token, password: 'new password 2' })).status).toBe(
      200,
    );
    expect((await call('POST', '/v1/auth/local/reset', { token, password: 'again password 3' })).status).toBe(
      422,
    );
    expect((await signIn('rita@mail.invalid', 'old password 1')).status).toBe(401);
    expect((await signIn('rita@mail.invalid', 'new password 2')).status).toBe(200);
    // Console resets open the console.
    await call('POST', '/v1/auth/local/forgot', { email: 'rita@mail.invalid', return_to: 'console' });
    expect((await call('GET', '/v1/auth/local/emails')).body.data[0].link).toMatch(
      /^http:\/\/localhost:3000\/reset-password\?token=/,
    );
  });

  it('Google / Microsoft stand-ins create or reuse the account; a password can be added later', async () => {
    const g = await call('POST', '/v1/auth/local/social', {
      provider: 'google',
      email: 'gwen@mail.invalid',
      display_name: 'Gwen Ito',
    });
    expect(g.status).toBe(200);
    const m = await call('POST', '/v1/auth/local/social', {
      provider: 'microsoft',
      email: 'GWEN@mail.invalid',
    });
    expect(m.body.user.id).toBe(g.body.user.id);
    expect((await signIn('gwen@mail.invalid', 'anything 123')).body.error.message).toMatch(
      /Google or Microsoft/,
    );
    expect((await signUp('gwen@mail.invalid', 'gwen password 1')).status).toBe(200);
    expect((await signIn('gwen@mail.invalid', 'gwen password 1')).body.user.id).toBe(g.body.user.id);
  });

  it('a person who used MERA before keeps their account and data', async () => {
    const id = randomUUID();
    await db.sql`insert into public.app_user (id, email) values (${id}, 'kumar@mail.invalid')`;
    expect((await signUp('kumar@mail.invalid', 'kumar password 1')).body.user.id).toBe(id);
  });

  it('staff signing in to the console pass a code step and get a two-step session', async () => {
    const up = await signUp('ada.admin@mail.invalid', 'admin password 1');
    await grantStaffRole(db.sql, systemActor(), up.body.user.id, 'super_admin');
    // The app does not ask for the code; its session cannot open the console.
    const appSession = await signIn('ada.admin@mail.invalid', 'admin password 1');
    expect(appSession.body.token).toBeDefined();
    expect((await call('GET', '/v1/admin/partners', undefined, appSession.body.token)).status).toBe(403);

    const step = await signIn('ada.admin@mail.invalid', 'admin password 1', { purpose: 'console' });
    expect(step.body.token).toBeUndefined();
    expect(step.body.two_step).toMatchObject({
      challenge: expect.any(String),
      test_code: expect.stringMatching(/^\d{6}$/),
    });
    const { challenge, test_code } = step.body.two_step;
    const bad = await call('POST', '/v1/auth/local/two-step', {
      challenge,
      code: test_code === '000000' ? '111111' : '000000',
    });
    expect(bad.status).toBe(422);
    const ok = await call('POST', '/v1/auth/local/two-step', { challenge, code: test_code });
    expect(decodeJwt(ok.body.token)).toMatchObject({ aal: 'aal2' });
    expect((await call('GET', '/v1/admin/partners', undefined, ok.body.token)).status).toBe(200);
    expect((await call('POST', '/v1/auth/local/two-step', { challenge, code: test_code })).status).toBe(401);

    // People without a staff role sign in to the console without the code step.
    const plain = await signIn('sam@mail.invalid', 'sam password 1', { purpose: 'console' });
    expect(plain.body.token).toBeDefined();
  });
});

describe('manufacturer portal', () => {
  it('members post recalls and coupons for their brands and read their reviews; others cannot', async () => {
    const org = await createPartner(db.sql, systemActor(), { name: 'Crunchwell Foods' });
    await setPartnerBrands(db.sql, systemActor(), org.id, ['Crunchwell'], []);
    const admin = (await signIn('ada.admin@mail.invalid', 'admin password 1', { purpose: 'console' })).body
      .two_step;
    const staff = (
      await call('POST', '/v1/auth/local/two-step', { challenge: admin.challenge, code: admin.test_code })
    ).body.token;
    const add = await call(
      'POST',
      `/v1/admin/partners/${org.id}/members`,
      { email: 'Pat@Crunchwell.example' },
      staff,
    );
    expect(add.status).toBe(200);
    expect(
      (await call('POST', `/v1/admin/partners/${org.id}/members`, { email: 'pat@crunchwell.example' }, staff))
        .status,
    ).toBe(409);

    const pat = (await signUp('pat@crunchwell.example', 'pat password 1')).body.token;
    const sam = (await signIn('sam@mail.invalid', 'sam password 1')).body.token;
    const orgs = (await call('GET', '/v1/maker/orgs', undefined, pat)).body.data;
    expect(orgs).toEqual([
      {
        id: org.id,
        name: 'Crunchwell Foods',
        status: expect.any(String),
        role: 'member',
        brands: ['Crunchwell'],
      },
    ]);
    expect((await call('GET', '/v1/maker/orgs', undefined, sam)).body.data).toEqual([]);
    expect((await call('GET', `/v1/maker/orgs/${org.id}/recalls`, undefined, sam)).status).toBe(403);

    const csv = `Recall number,Title,Hazard,Severity,Category,Brand,Name,UPC,Lots
CW-1,Crunchwell granola recalled for peanuts,Contains peanuts,Class I,food.packaged,Crunchwell,Honey Oat Granola,036000291452,L1
CW-2,Other brand recall,Bad,High,food.packaged,NotOurs,Thing,036000291469,all`;
    const dry = await call('POST', `/v1/maker/orgs/${org.id}/recalls`, { csv, dry_run: true }, pat);
    expect(dry.body).toMatchObject({ checked: 2, errors: [], results: [] });
    const sent = await call('POST', `/v1/maker/orgs/${org.id}/recalls`, { csv }, pat);
    expect(
      sent.body.results.map((r: { reference: string; status: string }) => [r.reference, r.status]),
    ).toEqual([
      ['CW-1', 'held_for_review'],
      ['CW-2', 'rejected'],
    ]);
    const list = (await call('GET', `/v1/maker/orgs/${org.id}/recalls`, undefined, pat)).body.data;
    expect(list).toHaveLength(2);
    expect(list.find((r: { source_reference: string }) => r.source_reference === 'CW-1')).toMatchObject({
      channel: 'portal',
      title: 'Crunchwell granola recalled for peanuts',
      households_alerted: 0,
    });

    const coupon = {
      sourceReference: 'SPRING-1',
      title: 'Spring savings',
      offer: '$1.00 off',
      brand: 'Crunchwell',
      promoCode: 'SAVE1',
      expiresAt: new Date(Date.now() + 90 * 86400000).toISOString().slice(0, 10),
    };
    const made = await call('POST', `/v1/maker/orgs/${org.id}/coupons`, { coupon }, pat);
    expect(made.body).toMatchObject({ status: expect.stringMatching(/active|published|created|updated/) });
    expect(
      (await call('GET', `/v1/maker/orgs/${org.id}/coupons`, undefined, pat)).body.data[0],
    ).toMatchObject({
      source_reference: 'SPRING-1',
      channel: 'portal',
    });
    expect(
      (await call('POST', `/v1/maker/orgs/${org.id}/coupons/withdraw`, { reference: 'SPRING-1' }, pat))
        .status,
    ).toBe(200);

    // Reviews of Crunchwell products only, names as on the website.
    const [cat] = await db.sql<{ id: string }[]>`select id from public.category where key = 'food.packaged'`;
    const item = await call(
      'POST',
      '/v1/items',
      {
        category_id: cat!.id,
        product: {
          brand: 'Crunchwell',
          name: 'Honey Oat Granola',
          identifiers: [{ type: 'UPC', value: '036000291452' }],
        },
      },
      sam,
    );
    await call(
      'PUT',
      `/v1/products/${item.body.item.catalog_product_id}/reviews/mine`,
      { rating: 2, body: 'Too sweet' },
      sam,
    );
    const reviews = (await call('GET', `/v1/maker/orgs/${org.id}/reviews`, undefined, pat)).body.data;
    expect(reviews).toEqual([
      expect.objectContaining({
        brand: 'Crunchwell',
        average: 2,
        count: 1,
        low_ratings: 1,
        latest: [expect.objectContaining({ rating: 2, body: 'Too sweet', author: 'A MERA user' })],
      }),
    ]);

    // Removed people lose access at once.
    const members = (await call('GET', `/v1/admin/partners/${org.id}/members`, undefined, staff)).body.data;
    await call('POST', `/v1/admin/partners/${org.id}/members/${members[0].id}/remove`, undefined, staff);
    expect((await call('GET', `/v1/maker/orgs/${org.id}/recalls`, undefined, pat)).status).toBe(403);
  });
});
