import { grantStaffRole, systemActor } from '@mera/domain';
import { createTestDb, newUserId, type TestDb } from '@mera/test-kit';
import { SignJWT } from 'jose';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { loadEnv } from '../src/env.js';

const SECRET = 'test-secret-at-least-32-characters-long!!';
let db: TestDb;
let app: ReturnType<typeof createApp>;

async function token(sub: string, aal = 'aal1') {
  return new SignJWT({ email: `${sub.slice(0, 6)}@example.test`, aal })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(sub)
    .setAudience('authenticated')
    .setExpirationTime('1h')
    .sign(new TextEncoder().encode(SECRET));
}

async function call(
  method: string,
  path: string,
  opts: { token?: string; body?: unknown; key?: string | null; headers?: Record<string, string> } = {},
) {
  const headers: Record<string, string> = { 'content-type': 'application/json', ...opts.headers };
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  if (method !== 'GET' && opts.key !== null) headers['idempotency-key'] = opts.key ?? randomUUID();
  const res = await app.request(path, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null, headers: res.headers };
}

let adminToken: string;
let configAdminNoMfa: string;
let readOnlyToken: string;
let userToken: string;

beforeAll(async () => {
  db = await createTestDb();
  const env = loadEnv({ APP_ENV: 'test', DATABASE_URL: db.url, SUPABASE_JWT_SECRET: SECRET });
  app = createApp({ sql: db.sql, env });
  const admin = newUserId();
  const ro = newUserId();
  userToken = await token(newUserId());
  adminToken = await token(admin, 'aal2');
  configAdminNoMfa = await token(admin, 'aal1');
  readOnlyToken = await token(ro, 'aal2');
  await call('GET', '/v1/me', { token: adminToken });
  await call('GET', '/v1/me', { token: readOnlyToken });
  await grantStaffRole(db.sql, systemActor(), admin, 'config_admin');
  await grantStaffRole(db.sql, systemActor(), ro, 'read_only');
}, 60_000);
afterAll(async () => db?.drop());

describe('public endpoints', () => {
  it('health and OpenAPI document', async () => {
    expect((await call('GET', '/v1/health')).body).toMatchObject({ ok: true });
    const doc = (await call('GET', '/v1/openapi.json')).body;
    expect(doc.openapi).toBe('3.1.0');
    expect(Object.keys(doc.paths)).toEqual(
      expect.arrayContaining(['/v1/config/bundle', '/v1/me', '/v1/admin/config/{entity}']),
    );
  });

  it('serves the config bundle with an ETag and 304 when unchanged', async () => {
    const first = await call('GET', '/v1/config/bundle?country=US&lang=en');
    expect(first.status).toBe(200);
    expect(first.body.categories.length).toBeGreaterThan(10);
    expect(first.body.settings['legal.disclaimer']).toBeDefined();
    expect(first.body.settings['llm.model']).toBeUndefined(); // server-only settings stay private
    const etag = first.headers.get('etag')!;
    const second = await app.request('/v1/config/bundle?country=US&lang=en', {
      headers: { 'if-none-match': etag },
    });
    expect(second.status).toBe(304);
  });
});

describe('me', () => {
  it('requires a valid token', async () => {
    expect((await call('GET', '/v1/me')).status).toBe(401);
    expect((await call('GET', '/v1/me', { token: 'garbage' })).status).toBe(401);
  });

  it('bootstraps the profile and personal household and reports entitlements', async () => {
    const me = await call('GET', '/v1/me', { token: userToken });
    expect(me.status).toBe(200);
    expect(me.body.households).toHaveLength(1);
    const ent = await call('GET', '/v1/me/entitlements', { token: userToken });
    expect(ent.body).toMatchObject({ plan_key: 'free', trial_all_features: true });
    expect(ent.body.features['channel.sms']).toMatchObject({ allowed: true, viaTrial: true });
  });

  it('updates the profile with idempotent retries', async () => {
    const key = randomUUID();
    const a = await call('PATCH', '/v1/me', {
      token: userToken,
      key,
      body: { display_name: 'Ana', time_zone: 'America/Chicago' },
    });
    expect(a.status).toBe(200);
    const b = await call('PATCH', '/v1/me', {
      token: userToken,
      key,
      body: { display_name: 'Ana', time_zone: 'America/Chicago' },
    });
    expect(b.headers.get('idempotent-replay')).toBe('true');
    expect(b.body).toEqual(a.body);
    const c = await call('PATCH', '/v1/me', { token: userToken, key, body: { display_name: 'Different' } });
    expect(c.status).toBe(422);
    expect(
      (await call('PATCH', '/v1/me', { token: userToken, key: null, body: { display_name: 'x' } })).status,
    ).toBe(422);
    expect(
      (await call('PATCH', '/v1/me', { token: userToken, body: { country: 'CA' } })).body.error.message,
    ).toMatch(/not available/);
  });
});

describe('admin configuration', () => {
  it('blocks non-staff, missing two-factor, and read-only writers', async () => {
    expect((await call('GET', '/v1/admin/config/categories', { token: userToken })).status).toBe(403);
    expect((await call('GET', '/v1/admin/config/categories', { token: configAdminNoMfa })).status).toBe(403);
    expect((await call('GET', '/v1/admin/config/categories', { token: readOnlyToken })).status).toBe(200);
    const w = await call('POST', '/v1/admin/config/picklists', {
      token: readOnlyToken,
      body: { key: 'nope', name: { en: 'x' } },
    });
    expect(w.status).toBe(403);
  });

  it('creates, filters, updates and audits; changes bump the bundle version', async () => {
    const v1 = (await call('GET', '/v1/config/version')).body.version;
    const created = await call('POST', '/v1/admin/config/picklists', {
      token: adminToken,
      body: { key: 'colour', name: { en: 'Colour' } },
    });
    expect(created.status).toBe(201);
    const val = await call('POST', '/v1/admin/config/picklist-values', {
      token: adminToken,
      body: { picklist_id: created.body.id, key: 'red', label: { en: 'Red' } },
    });
    expect(val.status).toBe(201);
    const list = await call('GET', `/v1/admin/config/picklist-values?filter=picklist_id=${created.body.id}`, {
      token: adminToken,
    });
    expect(list.body.data).toHaveLength(1);
    const deactivated = await call('PATCH', `/v1/admin/config/picklist-values/${val.body.id}`, {
      token: adminToken,
      body: { is_active: false },
    });
    expect(deactivated.body.is_active).toBe(false);
    const v2 = (await call('GET', '/v1/config/version')).body.version;
    expect(v2).toBeGreaterThan(v1);
    const audit = await call(
      'GET',
      `/v1/admin/audit-log?entity_type=picklist_value&entity_id=${val.body.id}`,
      { token: adminToken },
    );
    expect(audit.body.data.map((a: { action: string }) => a.action)).toEqual(['update', 'insert']);
  });

  it('changes the recall schedule without a deploy and rejects bad values', async () => {
    const ok = await call('PATCH', '/v1/admin/config/app-settings/recall.run.cron', {
      token: adminToken,
      body: { value: '*/2 * * * *' },
    });
    expect(ok.body.value).toBe('*/2 * * * *');
    const bad = await call('PATCH', '/v1/admin/config/app-settings/recall.run.cron', {
      token: adminToken,
      body: { value: 'soon' },
    });
    expect(bad.status).toBe(422);
  });

  it('rejects unknown entities and duplicate keys', async () => {
    expect((await call('GET', '/v1/admin/config/users', { token: adminToken })).status).toBe(422);
    const dup = await call('POST', '/v1/admin/config/picklists', {
      token: adminToken,
      body: { key: 'colour', name: { en: 'x' } },
    });
    expect(dup.status).toBe(409);
  });
});
