import { buildCategoryForm, deriveProductText, productIdentity } from '@mera/config-engine';
import { createTestDb, newUserId, type TestDb } from '@mera/test-kit';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  clearConfigCache,
  createItem,
  ensureUser,
  getItem,
  importCatalogCsv,
  importRecallCsv,
  loadConfigBundle,
  updateConfig,
  updateItem,
  type Actor,
  type FetchFn,
} from '../src/index.js';

const vpic = JSON.parse(
  readFileSync(new URL('./fixtures/lookup/vpic-1HGCM82633A004352.json', import.meta.url), 'utf8'),
);
const VIN = '1HGCM82633A004352'; // a 2003 Honda Accord in the recorded vPIC answer

/** A fake internet that knows one VIN, and counts what was asked. */
function fakeNet() {
  const asked: string[] = [];
  const fetchFn: FetchFn = async (url) => {
    asked.push(url);
    const body = url.includes(VIN) ? vpic : { Results: [{ Make: '' }] };
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
  return { asked, fetchFn };
}

let db: TestDb;
const cat: Record<string, string> = {};
const staff: Actor = { type: 'staff', id: null, traceId: 't' };

async function newUser(): Promise<Actor> {
  const id = newUserId();
  await ensureUser(db.sql, { userId: id, email: `${id}@example.test` }, 't');
  return { type: 'user', id, traceId: 't' };
}

beforeAll(async () => {
  db = await createTestDb();
  for (const r of await db.sql<{ id: string; key: string }[]>`select id, key from public.category`)
    cat[r.key] = r.id;
}, 60_000);
afterAll(async () => db?.drop());

describe('forms fit their categories', () => {
  it('a car is named from its make, model and year, never from typed brand and name', async () => {
    const bundle = await loadConfigBundle(db.sql, 'US', 'en');
    const form = buildCategoryForm(bundle, cat['vehicles.cars']!);
    const id = productIdentity(bundle, cat['vehicles.cars']!);
    expect(id.name.derive).toBe('{vehicle_model} {model_year}');
    expect(deriveProductText(form, id.name.derive!, { vehicle_model: 'Odyssey', model_year: 2019 })).toBe(
      'Odyssey 2019',
    );
    // Make, model and year are required; the VIN is not (it fills them in when given).
    const req = form.fields.filter((f) => f.required).map((f) => f.key);
    expect(req).toEqual(expect.arrayContaining(['vehicle_make', 'vehicle_model', 'model_year']));
    expect(req).not.toContain('vin');
    // Any make can be typed.
    expect(form.fields.find((f) => f.key === 'vehicle_make')!.attribute.data_type).toBe('text');

    const a = await newUser();
    const b = await newUser();
    const carA = await createItem(db.sql, a, {
      category_id: cat['vehicles.cars'],
      product: { brand: 'whatever', name: 'my van' },
      values: { vehicle_make: 'Subaru', vehicle_model: 'Outback', model_year: 2021 },
    });
    const carB = await createItem(db.sql, b, {
      category_id: cat['vehicles.cars'],
      product: { name: 'x' },
      values: { vehicle_make: 'SUBARU', vehicle_model: 'outback', model_year: 2021 },
    });
    expect(carB.catalog_product_id).toBe(carA.catalog_product_id);
    const detail = await getItem(db.sql, a.id!, carA.id);
    expect(detail.product).toMatchObject({ brand: 'Subaru', name: 'Outback 2021' });
  });

  it('a car saved with only a VIN gets its make, model and year (free, whatever the plan)', async () => {
    await updateConfig(db.sql, staff, 'app-settings', 'trial.all_features', {
      value: { enabled: false, plan_key: 'premium' },
    });
    clearConfigCache();
    try {
      const user = await newUser();
      const net = fakeNet();
      const car = await createItem(
        db.sql,
        user,
        { category_id: cat['vehicles.cars'], product: {}, values: { vin: VIN } },
        { lookup: { fetchFn: net.fetchFn } },
      );
      expect(net.asked.some((u) => u.includes('vpic.nhtsa.dot.gov'))).toBe(true);
      const detail = await getItem(db.sql, user.id!, car.id);
      expect(detail.values).toMatchObject({
        vin: VIN,
        vehicle_make: 'Honda',
        vehicle_model: 'Accord',
        model_year: 2003,
      });
      expect(detail.product).toMatchObject({ brand: 'Honda', name: 'Accord 2003' });
      const keys =
        await db.sql`select key, normalized_value from public.user_item_match_key where item_id = ${car.id} order by key`;
      expect(keys).toEqual([
        { key: 'VEHICLE', normalized_value: 'HONDA|ACCORD|2003' },
        { key: 'VIN', normalized_value: VIN },
      ]);
      // Without a lookup (or an unknown VIN), the missing fields are asked for.
      await expect(
        createItem(db.sql, user, {
          category_id: cat['vehicles.cars'],
          product: {},
          values: { vin: VIN },
        }),
      ).rejects.toThrow(/need fixing/);
    } finally {
      await updateConfig(db.sql, staff, 'app-settings', 'trial.all_features', {
        value: { enabled: true, plan_key: 'premium' },
      });
      clearConfigCache();
    }
  });

  it('refuses a shop barcode on a car, and keeps a VIN off the shared product', async () => {
    const user = await newUser();
    const values = { vehicle_make: 'Ford', vehicle_model: 'F-150', model_year: 2020 };
    await expect(
      createItem(db.sql, user, {
        category_id: cat['vehicles.cars'],
        product: { name: 'x', identifiers: [{ type: 'UPC', value: '036000291452' }] },
        values,
      }),
    ).rejects.toThrow(/no shop barcode/);
    const car = await createItem(db.sql, user, {
      category_id: cat['vehicles.cars'],
      product: { name: 'x', identifiers: [{ type: 'VIN', value: '1FTEW1EP5LFA00001' }] },
      values,
    });
    const ids =
      await db.sql`select type from public.product_identifier where product_id = ${car.catalog_product_id}`;
    expect(ids).toEqual([]);
  });

  it('editing fixes mistakes: a car’s year moves it to the right product; a typo in a name too', async () => {
    const user = await newUser();
    const car = await createItem(db.sql, user, {
      category_id: cat['vehicles.cars'],
      product: {},
      values: { vehicle_make: 'Honda', vehicle_model: 'Odyssey', model_year: 2018 },
    });
    const fixed = await updateItem(db.sql, user, car.id, { values: { model_year: 2019 } });
    expect(fixed.catalog_product_id).not.toBe(car.catalog_product_id);
    expect((await getItem(db.sql, user.id!, car.id)).product).toMatchObject({
      brand: 'Honda',
      name: 'Odyssey 2019',
    });

    const jam = await createItem(db.sql, user, {
      category_id: cat['food.packaged'],
      product: { brand: 'Brightbrook', name: 'Strawbery Jam' },
      values: {},
    });
    await updateItem(db.sql, user, jam.id, { product: { brand: 'Brightbrook', name: 'Strawberry Jam' } });
    expect((await getItem(db.sql, user.id!, jam.id)).product).toMatchObject({ name: 'Strawberry Jam' });
  });

  it('baby gear asks for a model number, not expiry, lot or opened dates', async () => {
    const bundle = await loadConfigBundle(db.sql, 'US', 'en');
    const keys = buildCategoryForm(bundle, cat['baby.gear']!).fields.map((f) => f.key);
    expect(keys).toEqual(expect.arrayContaining(['model_number', 'serial_number', 'manufacture_date']));
    for (const k of ['expiry_date', 'lot_number', 'opened_date']) expect(keys).not.toContain(k);
    expect(buildCategoryForm(bundle, cat['baby.formula']!).fields.map((f) => f.key)).toContain('expiry_date');
  });

  it('imports follow the same rules: no barcode on a car, known categories on recalls', async () => {
    const admin: Actor = { type: 'staff', id: newUserId(), traceId: 't' };
    await ensureUser(db.sql, { userId: admin.id!, email: `${admin.id}@example.test` }, 't');
    const r = await importCatalogCsv(db.sql, admin, {
      csv: 'category,brand,name,upc\nvehicles.cars,Honda,Civic 2020,036000291452',
    });
    expect(r.results[0]).toMatchObject({
      outcome: 'error',
      message: expect.stringContaining('no shop barcode'),
    });
    const rec = await importRecallCsv(db.sql, admin, {
      csv: 'Recall number,Title,Category,Brand,Name\nX-1,Something,food.snacks,Acme,Bars',
    });
    expect(rec.errors).toEqual([{ line: 2, message: 'Unknown category: food.snacks' }]);
  });
});
