import { createTestDb, newUserId, type TestDb } from '@mera/test-kit';
import { SignJWT } from 'jose';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { loadEnv } from '../src/env.js';

const SECRET = 'test-secret-at-least-32-characters-long!!';
let db: TestDb;
let app: ReturnType<typeof createApp>;
let me: string;

interface Pref {
  event_type: string;
  channel: string;
  enabled: boolean;
  is_default: boolean;
}

async function call(method: string, p: string, body?: unknown) {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    authorization: `Bearer ${me}`,
  };
  if (method !== 'GET') headers['idempotency-key'] = randomUUID();
  const res = await app.request(p, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as { data: Pref[] } };
}

beforeAll(async () => {
  db = await createTestDb();
  app = createApp({
    sql: db.sql,
    env: loadEnv({ APP_ENV: 'test', DATABASE_URL: db.url, SUPABASE_JWT_SECRET: SECRET }),
  });
  me = await new SignJWT({ email: 'prefs@example.test', aal: 'aal1' })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(newUserId())
    .setAudience('authenticated')
    .setExpirationTime('1h')
    .sign(new TextEncoder().encode(SECRET));
  await call('GET', '/v1/me');
}, 60_000);
afterAll(async () => {
  await db?.drop();
});

describe('notification preferences', () => {
  it('start from the defaults and keep what the person chooses', async () => {
    const before = await call('GET', '/v1/me/notification-preferences');
    const find = (rows: Pref[], e: string, ch: string) =>
      rows.find((r) => r.event_type === e && r.channel === ch);
    expect(find(before.body.data, 'recall.exact', 'email')).toMatchObject({
      enabled: true,
      is_default: true,
    });
    expect(find(before.body.data, 'recall.possible', 'email')).toMatchObject({
      enabled: false,
      is_default: true,
    });
    const after = await call('PUT', '/v1/me/notification-preferences', {
      preferences: [{ event_type: 'expiry.reminder', channel: 'email', enabled: false }],
    });
    expect(find(after.body.data, 'expiry.reminder', 'email')).toMatchObject({
      enabled: false,
      is_default: false,
    });
    expect(
      (
        await call('PUT', '/v1/me/notification-preferences', {
          preferences: [{ event_type: 'x', channel: 'push', enabled: true }],
        })
      ).status,
    ).toBe(422);
  });

  it('a channel switched off is not used; the in-app inbox always is', async () => {
    await call('PUT', '/v1/me/notification-preferences', {
      preferences: [{ event_type: 'recall.exact', channel: 'email', enabled: false }],
    });
    const [{ id: userId }] =
      (await db.sql`select id from public.app_user where email = 'prefs@example.test'`) as unknown as [
        { id: string },
      ];
    const { emitEvent, memberHouseholds } = await import('@mera/domain');
    const [h] = await memberHouseholds(db.sql, userId);
    await db.sql.begin((tx) =>
      emitEvent(tx, {
        type: 'recall.exact',
        dedupeKey: `pref-test-${randomUUID()}`,
        householdId: h!.id,
        payload: {
          product_name: 'Thing',
          recall_title: 'Recall',
          recall_url: 'https://example.test',
          score: 100,
        },
      }),
    );
    const channels = await db.sql<
      { channel: string }[]
    >`select channel from public.notification where user_id = ${userId}`;
    expect(channels.map((c) => c.channel).sort()).toEqual(['inapp', 'push']);
  });
});
