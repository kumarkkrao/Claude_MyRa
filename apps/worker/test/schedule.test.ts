import { dueFireTime, updateConfig, ensureUser, systemActor } from '@mera/domain';
import { createTestDb, newUserId, type TestDb } from '@mera/test-kit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { schedulerTick } from '../src/tick.js';

const NY_4AM = { key: 'k', cron: '0 4 * * *', tz: 'America/New_York' };

describe('dueFireTime', () => {
  it('fires at 4:00 AM New York time (EST and EDT)', () => {
    expect(dueFireTime(NY_4AM, new Date('2026-12-11T09:00:30Z'), null)?.toISOString()).toBe(
      '2026-12-11T09:00:00.000Z',
    );
    expect(dueFireTime(NY_4AM, new Date('2026-07-01T08:00:10Z'), null)?.toISOString()).toBe(
      '2026-07-01T08:00:00.000Z',
    );
  });

  it('does not back-fill on a fresh start', () => {
    expect(dueFireTime(NY_4AM, new Date('2026-12-11T20:00:00Z'), null)).toBeNull();
  });

  it('fires each fire time once', () => {
    const now = new Date('2026-12-12T09:00:05Z');
    const last = { firedAt: new Date('2026-12-11T09:00:00Z'), cron: NY_4AM.cron };
    expect(dueFireTime(NY_4AM, now, last)?.toISOString()).toBe('2026-12-12T09:00:00.000Z');
    expect(dueFireTime(NY_4AM, now, { ...last, firedAt: new Date('2026-12-12T09:00:00Z') })).toBeNull();
  });

  it('catches up a missed fire time after a short outage', () => {
    const last = { firedAt: new Date('2026-12-10T09:00:00Z'), cron: NY_4AM.cron };
    expect(dueFireTime(NY_4AM, new Date('2026-12-11T15:00:00Z'), last)?.toISOString()).toBe(
      '2026-12-11T09:00:00.000Z',
    );
  });

  it('returns null for an invalid cron', () => {
    expect(dueFireTime({ ...NY_4AM, cron: 'nope' }, new Date(), null)).toBeNull();
  });
});

describe('schedulerTick (database)', () => {
  let db: TestDb;
  beforeAll(async () => {
    db = await createTestDb();
  }, 60_000);
  afterAll(async () => db?.drop());

  it('switching the schedule to every 2 minutes runs every 2 minutes with no deploy', async () => {
    const admin = newUserId();
    await ensureUser(db.sql, { userId: admin }, 't');
    await updateConfig(
      db.sql,
      { ...systemActor(), type: 'staff', id: admin },
      'app-settings',
      'recall.run.cron',
      { value: '*/2 * * * *' },
    );
    const sent: { queue: string; data: Record<string, unknown> }[] = [];
    const enqueue = async (queue: string, data: object) => {
      sent.push({ queue, data: data as Record<string, unknown> });
    };

    // Only the enabled test simulator source is scheduled from the seed data.
    const t0 = new Date('2026-12-11T15:00:20Z');
    const r1 = await schedulerTick(db.sql, enqueue, t0);
    expect(r1.fired.map((f) => f.key)).toEqual(['recall:test.simulator']);
    // Same minute again (another worker, or a retry): nothing new.
    expect((await schedulerTick(db.sql, enqueue, new Date('2026-12-11T15:00:50Z'))).fired).toEqual([]);
    // Odd minute: nothing; next even minute: fires.
    expect((await schedulerTick(db.sql, enqueue, new Date('2026-12-11T15:01:20Z'))).fired).toEqual([]);
    expect(
      (await schedulerTick(db.sql, enqueue, new Date('2026-12-11T15:02:05Z'))).fired.map((f) => f.firedAt),
    ).toEqual(['2026-12-11T15:02:00.000Z']);
    expect(sent.filter((s) => s.queue === 'recall.fetch')).toHaveLength(2);
    const runs = await db.sql`select scheduled_for from public.recall_run order by scheduled_for`;
    expect(runs).toHaveLength(2);

    // Back to the default: 4 AM Eastern.
    await updateConfig(
      db.sql,
      { ...systemActor(), type: 'staff', id: admin },
      'app-settings',
      'recall.run.cron',
      { value: '0 4 * * *' },
    );
    expect((await schedulerTick(db.sql, enqueue, new Date('2026-12-11T15:04:05Z'))).fired).toEqual([]);
    const at4 = await schedulerTick(db.sql, enqueue, new Date('2026-12-12T09:00:10Z'));
    expect(at4.fired.map((f) => [f.key, f.firedAt])).toEqual([
      ['expiry', '2026-12-12T09:00:00.000Z'],
      ['recall:test.simulator', '2026-12-12T09:00:00.000Z'],
    ]);
  });
});
