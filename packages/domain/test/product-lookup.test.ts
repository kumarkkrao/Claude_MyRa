import { readFileSync } from 'node:fs';
import { createTestDb, newUserId, type TestDb } from '@mera/test-kit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  clearConfigCache,
  createItem,
  ensureUser,
  getProducts,
  lookupCodeForUser,
  ndcHyphenations,
  tidyCase,
  type Actor,
  type FetchFn,
} from '../src/index.js';

const fixture = (f: string) =>
  JSON.parse(readFileSync(new URL(`./fixtures/lookup/${f}`, import.meta.url), 'utf8'));
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** A fake internet: recorded answers by URL pattern, and a log of what was asked. */
function fakeNet(routes: [RegExp, () => Response][]) {
  const asked: string[] = [];
  const fetchFn: FetchFn = async (url) => {
    asked.push(url);
    const r = routes.find(([re]) => re.test(url));
    return r ? r[1]() : json({ status: 0, status_verbose: 'product not found' });
  };
  return { asked, fetchFn };
}

let db: TestDb;
let user: Actor;
const cat: Record<string, string> = {};

beforeAll(async () => {
  db = await createTestDb();
  for (const r of await db.sql<{ id: string; key: string }[]>`select id, key from public.category`)
    cat[r.key] = r.id;
  const id = newUserId();
  await ensureUser(db.sql, { userId: id, email: `${id}@example.test` }, 't');
  user = { type: 'user', id, traceId: 't' };
}, 60_000);
afterAll(async () => db?.drop());

describe('outside product databases', () => {
  it('fills in an unknown barcode from Open Food Facts, once', async () => {
    const net = fakeNet([[/openfoodfacts\.org.*012000161155/, () => json(fixture('off-012000161155.json'))]]);
    const r = await lookupCodeForUser(db.sql, user.id!, '012000161155', 'upc_a', net);
    expect(r.product).toBeNull();
    expect(r.external).toBe('asked');
    expect(r.suggestion).toMatchObject({
      provider: 'openfoodfacts',
      code: '012000161155',
      brand: 'LFE Water',
      name: 'Life Wtr pH balanced',
      category_key: 'food.packaged',
    });
    // All four sister databases were asked at once; nothing about the user was sent.
    expect(net.asked).toHaveLength(4);
    expect(net.asked.every((u) => !u.includes(user.id!))).toBe(true);

    const again = await lookupCodeForUser(db.sql, user.id!, '012000161155', 'upc_a', fakeNet([]));
    expect(again.suggestion).toMatchObject({ name: 'Life Wtr pH balanced' });
  });

  it('remembers a miss, but not a network failure', async () => {
    const down = fakeNet([[/./, () => json({}, 503)]]);
    expect(
      (await lookupCodeForUser(db.sql, user.id!, '036000291452', undefined, down)).suggestion,
    ).toBeNull();
    const miss = fakeNet([[/./, () => json(fixture('off-miss.json'))]]);
    expect(
      (await lookupCodeForUser(db.sql, user.id!, '036000291452', undefined, miss)).suggestion,
    ).toBeNull();
    expect(miss.asked).toHaveLength(4); // the failure was not remembered, so it asked again
    const later = fakeNet([]);
    await lookupCodeForUser(db.sql, user.id!, '036000291452', undefined, later);
    expect(later.asked).toHaveLength(0); // the miss was
  });

  it('reads a drug box: the NDC inside the barcode, asked the three ways the FDA writes it', async () => {
    expect(ndcHyphenations('0573017511')).toEqual(['0573-0175-11', '05730-175-11', '05730-1751-1']);
    const net = fakeNet([[/api\.fda\.gov\/drug\/ndc/, () => json(fixture('ndc-0573017511.json'))]]);
    // GTIN 00305730175111: a 03 GTIN carries the NDC 0573017511.
    const r = await lookupCodeForUser(db.sql, user.id!, '(01)00305730175111(17)280131(10)K9', undefined, net);
    expect(r.scan).toMatchObject({ ndc: '0573017511', lot: 'K9' });
    expect(r.suggestion).toMatchObject({
      provider: 'openfda.ndc',
      name: expect.stringMatching(/^Junior Strength Advil \(ibuprofen\)/),
      category_key: 'medicine.otc',
      values: { ndc: '0573017511' },
    });
  });

  it('tidies names written in capitals only', () => {
    expect(tidyCase('JUNIOR STRENGTH ADVIL')).toBe('Junior Strength Advil');
    expect(tidyCase('Life Wtr')).toBe('Life Wtr');
  });

  it('decodes a VIN into make, model and year', async () => {
    const net = fakeNet([[/vpic\.nhtsa/, () => json(fixture('vpic-1HGCM82633A004352.json'))]]);
    const r = await lookupCodeForUser(db.sql, user.id!, 'I1HGCM82633A004352', 'code39', net);
    expect(net.asked).toHaveLength(1);
    expect(r.suggestion).toMatchObject({
      provider: 'nhtsa.vpic',
      brand: 'Honda',
      name: 'Accord 2003 EX-V6',
      category_key: 'vehicles.cars',
      values: { vin: '1HGCM82633A004352', vehicle_make: 'Honda', vehicle_model: 'Accord', model_year: 2003 },
    });
  });

  it('marks a product saved from a suggestion as from that database, and only then', async () => {
    const item = (source: string, upc: string) =>
      createItem(db.sql, user, {
        category_id: cat['food.packaged'],
        entry_mode: 'barcode',
        product: { brand: 'LFE Water', name: 'Life Wtr', identifiers: [{ type: 'UPC', value: upc }], source },
        values: {},
      });
    const real = await item('openfoodfacts', '012000161155');
    const claimed = await item('openfoodfacts', '049000028911'); // never found there
    const p = await getProducts(db.sql, [real.catalog_product_id, claimed.catalog_product_id]);
    const [row1] = await db.sql<{ data_quality: string; source: string; source_ref: string }[]>`
      select data_quality, source, source_ref from public.catalog_product where id = ${real.catalog_product_id}`;
    expect(row1).toEqual({
      data_quality: 'external_source',
      source: 'openfoodfacts',
      source_ref: '012000161155',
    });
    expect(p.get(claimed.catalog_product_id)?.data_quality).toBe('user_submitted');
  });

  it('asks nobody when the plan does not include it', async () => {
    await db.sql`update public.app_setting set value = '{"enabled":false,"plan_key":"premium"}' where key = 'trial.all_features'`;
    clearConfigCache();
    try {
      const net = fakeNet([]);
      const r = await lookupCodeForUser(db.sql, user.id!, '051000012616', undefined, net);
      expect(r.external).toBe('not_entitled');
      expect(net.asked).toHaveLength(0);
    } finally {
      await db.sql`update public.app_setting set value = '{"enabled":true,"plan_key":"premium"}' where key = 'trial.all_features'`;
      clearConfigCache();
    }
  });
});
