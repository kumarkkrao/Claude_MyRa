import { normText } from '@mera/matching';
import { createTestDb, newUserId, type TestDb } from '@mera/test-kit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addDays,
  clearConfigCache,
  createItem,
  deleteItem,
  ensureUser,
  getItem,
  householdToday,
  itemAction,
  listItems,
  memberHouseholds,
  searchCatalog,
  updateConfig,
  updateItem,
  type Actor,
} from '../src/index.js';

let db: TestDb;
const cat: Record<string, string> = {};
const userActor = (id: string): Actor => ({ type: 'user', id, traceId: 't' });

async function newUser() {
  const id = newUserId();
  await ensureUser(db.sql, { userId: id, email: `${id}@example.test` }, 't');
  return userActor(id);
}

beforeAll(async () => {
  db = await createTestDb();
  for (const r of await db.sql<{ id: string; key: string }[]>`select id, key from public.category`)
    cat[r.key] = r.id;
}, 60_000);
afterAll(async () => db?.drop());

async function today(user: Actor) {
  const [h] = await memberHouseholds(db.sql, user.id!);
  return householdToday(h!);
}

const peanutButter = (over: Record<string, unknown> = {}) => ({
  category_id: cat['food.packaged'],
  product: {
    brand: 'Acme Foods',
    name: 'Creamy Peanut Butter',
    identifiers: [{ type: 'UPC', value: '036000291452' }],
  },
  values: {},
  ...over,
});

describe('items', () => {
  it('adds an item, creates its catalogue product and plans reminders', async () => {
    const user = await newUser();
    const t = await today(user);
    const item = await createItem(
      db.sql,
      user,
      peanutButter({ values: { lot_number: 'L-1234', expiry_date: addDays(t, 10) } }),
    );
    expect(item).toMatchObject({ lot: 'L-1234', expiry_date: addDays(t, 10), status: 'active', version: 1 });

    const detail = await getItem(db.sql, user.id!, item.id);
    expect(detail.product).toMatchObject({ brand: 'Acme Foods', name: 'Creamy Peanut Butter' });
    expect(detail.product.identifiers).toEqual([
      expect.objectContaining({ type: 'UPC', normalized_value: '00036000291452' }),
    ]);
    // food.packaged reminds 7 and 1 days before expiry.
    expect(detail.reminders.map((r) => [r.offset_days, r.remind_on])).toEqual([
      [7, addDays(t, 3)],
      [1, addDays(t, 9)],
    ]);
    expect(detail.values).toMatchObject({ lot_number: 'L-1234' });
  });

  it('reuses the catalogue product for the same barcode, and finds it by spelling variants', async () => {
    const a = await newUser();
    const b = await newUser();
    const first = await createItem(db.sql, a, peanutButter());
    const second = await createItem(
      db.sql,
      b,
      peanutButter({
        product: { name: 'whatever', identifiers: [{ type: 'GTIN', value: '00036000291452' }] },
      }),
    );
    expect(second.catalog_product_id).toBe(first.catalog_product_id);
    for (const q of ['PEANUT butter', 'peanut-butter', 'peanut buter']) {
      const hits = await searchCatalog(db.sql, q);
      expect(
        hits.map((h) => h.id),
        q,
      ).toContain(first.catalog_product_id);
    }
    expect((await searchCatalog(db.sql, '0 36000 29145 2'))[0]?.id).toBe(first.catalog_product_id);
  });

  it('normalizes text in SQL and TypeScript the same way', async () => {
    for (const s of ['PEANUT-butter Crème!', 'Ærø ß', '  ', 'Lot #A-12/b']) {
      const [r] = await db.sql<{ n: string | null }[]>`select public.norm_text(${s}) as n`;
      expect(r!.n, s).toBe(normText(s));
    }
  });

  it('enforces the category rules', async () => {
    const user = await newUser();
    await expect(
      createItem(
        db.sql,
        user,
        peanutButter({ values: { purchase_date: '2027-01-10', expiry_date: '2027-01-01' } }),
      ),
    ).rejects.toMatchObject({ code: 'validation_failed' });
    await expect(
      createItem(db.sql, user, {
        category_id: cat['medicine.otc'],
        product: { name: 'Ibuprofen' },
        values: {},
      }),
    ).rejects.toMatchObject({ code: 'validation_failed' }); // expiry is required for medicine
  });

  it('estimates the expiry date from the typical shelf life', async () => {
    const user = await newUser();
    const t = await today(user);
    const milk = await createItem(db.sql, user, {
      category_id: cat['food.dairy'],
      product: { brand: 'Farm', name: 'Milk' },
    });
    expect(milk).toMatchObject({ expiry_date: addDays(t, 14), expiry_estimated: true });
  });

  it('updates with optimistic concurrency, and actions stop reminders', async () => {
    const user = await newUser();
    const t = await today(user);
    const item = await createItem(db.sql, user, peanutButter({ values: { expiry_date: addDays(t, 30) } }));
    const updated = await updateItem(db.sql, user, item.id, { values: { lot_number: 'A1' }, version: 1 });
    expect(updated).toMatchObject({ lot: 'A1', version: 2, expiry_date: addDays(t, 30) });
    await expect(
      updateItem(db.sql, user, item.id, { values: { lot_number: 'A2' }, version: 1 }),
    ).rejects.toMatchObject({
      code: 'conflict',
    });

    await itemAction(db.sql, user, item.id, { action: 'used' });
    const detail = await getItem(db.sql, user.id!, item.id);
    expect(detail.status).toBe('used');
    expect(detail.reminders.filter((r) => r.status === 'pending')).toHaveLength(0);

    await itemAction(db.sql, user, item.id, { action: 'extend', date: addDays(t, 60) });
    const extended = await getItem(db.sql, user.id!, item.id);
    expect(extended).toMatchObject({ status: 'active', expiry_date: addDays(t, 60) });
    expect(extended.reminders.map((r) => r.target_date)).toEqual([addDays(t, 60), addDays(t, 60)]);
  });

  it('hides a deleted item for its household only; the catalogue product stays', async () => {
    const a = await newUser();
    const b = await newUser();
    const item = await createItem(db.sql, a, peanutButter());
    await expect(deleteItem(db.sql, b, item.id)).rejects.toMatchObject({ code: 'not_found' });
    await deleteItem(db.sql, a, item.id);
    expect((await listItems(db.sql, a.id!)).map((i) => i.id)).not.toContain(item.id);
    const [p] = await db.sql`select status from public.catalog_product where id = ${item.catalog_product_id}`;
    expect(p!.status).toBe('active');
  });

  it('stores vehicle and VIN matching keys', async () => {
    const user = await newUser();
    const car = await createItem(db.sql, user, {
      category_id: cat['vehicles.cars'],
      product: { brand: 'Honda', name: 'Accord' },
      values: { vin: '1HGCV1F30LA000001', vehicle_make: 'honda', vehicle_model: 'Accord', model_year: 2020 },
    });
    const keys =
      await db.sql`select key, normalized_value from public.user_item_match_key where item_id = ${car.id} order by key`;
    expect(keys).toEqual([
      { key: 'VEHICLE', normalized_value: 'HONDA|ACCORD|2020' },
      { key: 'VIN', normalized_value: '1HGCV1F30LA000001' },
    ]);
  });

  it('blocks a Free household at its product limit once the trial is off', async () => {
    const admin: Actor = { type: 'staff', id: null, traceId: 't' };
    await updateConfig(db.sql, admin, 'app-settings', 'trial.all_features', {
      value: { enabled: false, plan_key: 'premium' },
    });
    clearConfigCache();
    try {
      const user = await newUser();
      const [h] = await memberHouseholds(db.sql, user.id!);
      const [p] = await db.sql<{ id: string }[]>`select id from public.catalog_product limit 1`;
      // Fill to the limit directly (25 on Free), then the API refuses the next one.
      for (let i = 0; i < 25; i++) {
        await db.sql`insert into public.user_item (household_id, catalog_product_id, category_id, added_by, entry_mode)
                     values (${h!.id}, ${p!.id}, ${cat['food.packaged']!}, ${user.id!}, 'manual')`;
      }
      await expect(createItem(db.sql, user, peanutButter())).rejects.toMatchObject({
        code: 'limit_reached',
        details: expect.objectContaining({ upgrade: true, limit: 25 }),
      });
    } finally {
      await updateConfig(db.sql, admin, 'app-settings', 'trial.all_features', {
        value: { enabled: true, plan_key: 'premium' },
      });
      clearConfigCache();
    }
  });
});
