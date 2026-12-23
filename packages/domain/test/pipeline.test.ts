import { createHash } from 'node:crypto';
import { createTestDb, newUserId, type TestDb } from '@mera/test-kit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  claimDueNotifications,
  createItem,
  ensureUser,
  getItem,
  getSource,
  listInbox,
  markNotificationFailed,
  markRead,
  matchFeedback,
  matchItem,
  matchRecall,
  isStaleRecall,
  registerPushToken,
  systemActor,
  updateItem,
  upsertRecall,
  withTx,
  type Actor,
  type NormalizedRecall,
} from '../src/index.js';

let db: TestDb;
const cat: Record<string, string> = {};
let upcSeq = 100000000;

beforeAll(async () => {
  db = await createTestDb();
  for (const r of await db.sql<{ id: string; key: string }[]>`select id, key from public.category`)
    cat[r.key] = r.id;
}, 60_000);
afterAll(async () => db?.drop());

async function newUser(email?: string): Promise<Actor> {
  const id = newUserId();
  await ensureUser(db.sql, { userId: id, email: email ?? `${id}@example.test` }, 't');
  return { type: 'user', id, traceId: 't' };
}

/** A fresh, valid UPC for each test so tests do not see each other's recalls. */
function newUpc(): string {
  const body = `0${upcSeq++}`.padStart(11, '0');
  let sum = 0;
  for (let i = 0; i < 11; i++) sum += Number(body[10 - i]) * (i % 2 === 0 ? 3 : 1);
  return body + String((10 - (sum % 10)) % 10);
}

/** A brand no other test uses, so brand-and-name matching stays within one test. */
const brandFor = (upc: string) => `Brand ${createHash('md5').update(upc).digest('hex').slice(0, 10)}`;

async function addItem(user: Actor, upc: string, values: Record<string, unknown> = {}) {
  const item = await createItem(db.sql, user, {
    category_id: cat['food.packaged'],
    product: {
      brand: brandFor(upc),
      name: 'Creamy Peanut Butter',
      identifiers: [{ type: 'UPC', value: upc }],
    },
    values,
  });
  return { item, matches: await matchItem(db.sql, item) };
}

const recallFor = (upc: string, ref: string, lots = ['1234', '1235']): NormalizedRecall => ({
  sourceReference: ref,
  title: `Acme Creamy Peanut Butter recalled (${ref})`,
  hazard: 'Possible Salmonella',
  officialUrl: 'https://example.test/recall',
  publishedAt: new Date().toISOString().slice(0, 10),
  countries: ['US'],
  categoryKeys: ['food'],
  products: [
    {
      brand: brandFor(upc),
      name: 'Creamy Peanut Butter 16 oz',
      identifiers: [{ type: 'UPC', value: upc }],
      lotSpecs: [{ appliesTo: 'lot', kind: 'list', values: lots }],
    },
  ],
});

async function publish(sourceKey: string, recall: NormalizedRecall) {
  const res = await withTx(db.sql, systemActor(), async (tx) =>
    upsertRecall(tx, await getSource(tx, sourceKey), recall),
  );
  return { ...res, matches: await matchRecall(db.sql, res.recallId) };
}

async function notifications(userId: string) {
  return db.sql<
    { channel: string; status: string; event_type: string; error: string | null; subject: string | null }[]
  >`
    select n.channel, n.status, e.event_type, n.error, n.rendered ->> 'subject' as subject
      from public.notification n join public.notification_event e on e.id = n.event_id
     where n.user_id = ${userId} order by n.queued_at, n.channel`;
}

describe('recall → items', () => {
  it('alerts a likely match, then upgrades it to exact when the lot is added', async () => {
    const user = await newUser();
    const upc = newUpc();
    const { item } = await addItem(user, upc);
    const r = await publish('us.openfda.food', recallFor(upc, 'F-1'));
    expect(r.outcome).toBe('new');
    expect(r.matches).toEqual([expect.objectContaining({ level: 'likely', notified: true })]);

    let sent = await notifications(user.id!);
    expect(sent).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          channel: 'inapp',
          status: 'sent',
          event_type: 'recall.likely',
          subject: 'Your product is probably affected',
        }),
        expect.objectContaining({ channel: 'email', status: 'queued', event_type: 'recall.likely' }),
        expect.objectContaining({ channel: 'push', status: 'suppressed', error: 'no registered device' }),
      ]),
    );

    // Adding a lot inside the range re-scores at once.
    const updated = await updateItem(db.sql, user, item.id, { values: { lot_number: '12 34' } });
    const rescored = await matchItem(db.sql, updated);
    expect(rescored).toEqual([expect.objectContaining({ level: 'exact', notified: true })]);
    sent = await notifications(user.id!);
    expect(sent.filter((n) => n.event_type === 'recall.exact' && n.channel === 'inapp')).toHaveLength(1);

    const detail = await getItem(db.sql, user.id!, item.id);
    expect(detail.matches[0]).toMatchObject({ level: 'exact', official_url: 'https://example.test/recall' });
    expect(detail.matches[0]!.matched_fields).toEqual(expect.arrayContaining(['identifier:UPC', 'lot']));
    expect(detail.top_match).toMatchObject({ level: 'exact' });
  });

  it('marks a lot outside the range as not affected, without an alert', async () => {
    const user = await newUser();
    const upc = newUpc();
    await addItem(user, upc, { lot_number: '9999' });
    const r = await publish('us.openfda.food', recallFor(upc, 'F-2'));
    expect(r.matches).toEqual([expect.objectContaining({ level: 'not_affected', notified: false })]);
    expect(await notifications(user.id!)).toEqual([]);
  });

  it('sends one alert per item when the same recall arrives twice, and an update when it changes', async () => {
    const user = await newUser();
    const upc = newUpc();
    await addItem(user, upc, { lot_number: '1234' });
    await publish('us.openfda.food', recallFor(upc, 'F-3'));
    const again = await publish('us.openfda.food', recallFor(upc, 'F-3'));
    expect(again.outcome).toBe('unchanged');
    expect(again.matches.every((m) => !m.notified)).toBe(true);
    expect((await notifications(user.id!)).filter((n) => n.channel === 'inapp')).toHaveLength(1);

    const changed = await publish('us.openfda.food', recallFor(upc, 'F-3', ['1234', '1235', '1236']));
    expect(changed).toMatchObject({ outcome: 'updated', revision: 2 });
    expect(changed.matches).toEqual([expect.objectContaining({ level: 'exact', notified: true })]);
    expect((await notifications(user.id!)).filter((n) => n.channel === 'inapp')).toHaveLength(2);
  });

  it('keeps test recalls away from real users', async () => {
    const real = await newUser(`${newUserId()}@mail.invalid`);
    const tester = await newUser();
    const upc = newUpc();
    await addItem(real, upc, { lot_number: '1234' });
    await addItem(tester, upc, { lot_number: '1234' });
    const r = await publish('test.simulator', recallFor(upc, 'SIM-1'));
    expect(r.matches).toHaveLength(1);
    expect(await notifications(real.id!)).toEqual([]);
    expect((await notifications(tester.id!)).some((n) => n.event_type === 'recall.exact')).toBe(true);
  });

  it('finds a possible match by brand and name when there is no barcode', async () => {
    const user = await newUser();
    const item = await createItem(db.sql, user, {
      category_id: cat['food.packaged'],
      product: { brand: 'Zebra Snacks', name: 'Honey Oat Granola Bars' },
    });
    const r = await publish('us.openfda.food', {
      ...recallFor(newUpc(), 'F-5'),
      title: 'Zebra granola bars recalled',
      products: [{ brand: 'Zebra Snacks Inc', name: 'Honey Oat Granola Bars 6 ct', identifiers: [] }],
    });
    expect(r.matches).toEqual([expect.objectContaining({ itemId: item.id, level: 'possible' })]);
  });
});

describe('old recalls', () => {
  it('shows an old food recall on the item but alerts only when it matches exactly', async () => {
    const user = await newUser();
    const upc = newUpc();
    const { item } = await addItem(user, upc);
    const old = { ...recallFor(upc, 'OLD-1'), publishedAt: '2019-05-01' };
    const r = await publish('us.openfda.food', old);
    expect(r.matches).toEqual([expect.objectContaining({ level: 'likely', notified: false })]);
    expect((await getItem(db.sql, user.id!, item.id)).matches[0]).toMatchObject({ level: 'likely' });
    expect(await notifications(user.id!)).toEqual([]);

    // The lot printed on the user's jar is in the recall: that is worth an alert, however old.
    const updated = await updateItem(db.sql, user, item.id, { values: { lot_number: '1234' } });
    expect(await matchItem(db.sql, updated)).toEqual([
      expect.objectContaining({ level: 'exact', notified: true }),
    ]);
  });

  it('looks up the age limit by the most specific category', () => {
    const limits = { food: 365, 'baby.formula': 365, default: null };
    const fiveYearsAgo = new Date(Date.now() - 5 * 365 * 86_400_000);
    expect(isStaleRecall(fiveYearsAgo, 'food.dairy', limits)).toBe(true);
    expect(isStaleRecall(fiveYearsAgo, 'baby.formula', limits)).toBe(true);
    expect(isStaleRecall(fiveYearsAgo, 'baby', limits)).toBe(false);
    expect(isStaleRecall(fiveYearsAgo, 'vehicles.car_seats', limits)).toBe(false);
    expect(isStaleRecall(new Date(), 'food.dairy', limits)).toBe(false);
  });
});

describe('item → recalls', () => {
  it('flags an item added after the recall, at once', async () => {
    const user = await newUser();
    const upc = newUpc();
    await publish('us.openfda.food', recallFor(upc, 'F-6'));
    const started = Date.now();
    const { matches } = await addItem(user, upc, { lot_number: '1235' });
    expect(matches).toEqual([expect.objectContaining({ level: 'exact', notified: true })]);
    expect(Date.now() - started).toBeLessThan(5000);
  });

  it('respects "Not mine": a dismissed match is not alerted again', async () => {
    const user = await newUser();
    const upc = newUpc();
    const { item } = await addItem(user, upc);
    const r = await publish('us.openfda.food', recallFor(upc, 'F-7'));
    await matchFeedback(db.sql, user, r.matches[0]!.matchId, 'dismissed');
    await updateItem(db.sql, user, item.id, { values: { lot_number: '1234' } });
    const again = await matchItem(db.sql, item);
    expect(again).toEqual([expect.objectContaining({ level: 'exact', notified: false })]);
  });
});

describe('inbox and delivery', () => {
  it('lists the bell inbox with an unread count and marks entries read', async () => {
    const user = await newUser();
    const upc = newUpc();
    await addItem(user, upc, { lot_number: '1234' });
    await publish('us.openfda.food', recallFor(upc, 'F-8'));
    const inbox = await listInbox(db.sql, user.id!);
    expect(inbox.unread).toBe(1);
    expect(inbox.entries[0]).toMatchObject({ event_type: 'recall.exact', title: 'Your product is recalled' });
    expect(inbox.entries[0]!.data).toMatchObject({
      level: 'exact',
      recall_url: 'https://example.test/recall',
    });
    await markRead(db.sql, user, { all: true });
    expect((await listInbox(db.sql, user.id!)).unread).toBe(0);
  });

  it('retries failed sends with backoff, then falls back to another channel', async () => {
    const user = await newUser();
    await registerPushToken(db.sql, user, { token: 'ExponentPushToken[test-device-1]', platform: 'android' });
    const upc = newUpc();
    await addItem(user, upc, { lot_number: '1234' });
    await publish('us.openfda.food', recallFor(upc, 'F-9'));
    // Only this user's push; email was queued too.
    let due = (await claimDueNotifications(db.sql, 500)).filter((n) => n.user_id === user.id);
    expect(due.map((n) => n.channel).sort()).toEqual(['email', 'push']);
    const push = due.find((n) => n.channel === 'push')!;
    expect(push.rendered.body).toContain('is recalled');

    // Claimed rows are leased: a second worker does not get them.
    expect((await claimDueNotifications(db.sql, 500)).filter((n) => n.user_id === user.id)).toEqual([]);

    await markNotificationFailed(db.sql, push, 'DeviceNotRegistered', true);
    const rows =
      await db.sql`select channel, status, error from public.notification where user_id = ${user.id!} order by channel`;
    expect(rows).toEqual(
      expect.arrayContaining([expect.objectContaining({ channel: 'push', status: 'failed' })]),
    );
    // Email already existed for this event, so there is nothing new to fall back to.
    expect(rows.filter((r) => r.channel === 'email')).toHaveLength(1);
    due = (await claimDueNotifications(db.sql, 500)).filter((n) => n.user_id === user.id);
    expect(due).toEqual([]);
  });
});
