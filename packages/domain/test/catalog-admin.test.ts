import { createTestDb, newUserId, type TestDb } from '@mera/test-kit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  adminCatalogProduct,
  createItem,
  ensureUser,
  findProductByIdentifier,
  importCatalogCsv,
  listDuplicateCandidates,
  parseCsv,
  resolveDuplicate,
  scanForDuplicates,
  searchCatalog,
  updateCatalogProduct,
  type Actor,
} from '../src/index.js';

let db: TestDb;
let user: Actor;
let staff: Actor;
const cat: Record<string, string> = {};

beforeAll(async () => {
  db = await createTestDb();
  for (const r of await db.sql<{ id: string; key: string }[]>`select id, key from public.category`)
    cat[r.key] = r.id;
  const u = newUserId();
  await ensureUser(db.sql, { userId: u, email: `${u}@example.test` }, 't');
  user = { type: 'user', id: u, traceId: 't' };
  const s = newUserId();
  await ensureUser(db.sql, { userId: s, email: `${s}@example.test` }, 't');
  staff = { type: 'staff', id: s, traceId: 't' };
}, 60_000);
afterAll(async () => db?.drop());

const add = (brand: string | null, name: string, upc?: string, category = 'food.packaged') =>
  createItem(db.sql, user, {
    category_id: cat[category],
    product: { brand, name, identifiers: upc ? [{ type: 'UPC', value: upc }] : [] },
    values: {},
  });

async function openPairWith(productId: string) {
  const open = (await listDuplicateCandidates(db.sql)) as unknown as {
    id: string;
    a: { id: string };
    b: { id: string };
  }[];
  return open.find((d) => d.a.id === productId || d.b.id === productId);
}

describe('catalogue clean-up', () => {
  it('queues a likely duplicate for review, but not two sizes with different barcodes', async () => {
    const a = await add('Crunchwell', 'Honey Oat Granola 16 oz');
    const b = await add('CRUNCHWELL', 'Honey-Oat Granolla 16oz'); // typo: a new product
    expect(b.catalog_product_id).not.toBe(a.catalog_product_id);
    const pair = await openPairWith(b.catalog_product_id);
    expect(pair).toBeDefined();
    expect([pair!.a.id, pair!.b.id].sort()).toEqual([a.catalog_product_id, b.catalog_product_id].sort());

    const small = await add('Crunchwell', 'Cocoa Granola', '036000291452');
    const large = await add('Crunchwell', 'Cocoa Granola', '049000028911');
    expect(await openPairWith(large.catalog_product_id)).toBeUndefined();
    expect(small.catalog_product_id).not.toBe(large.catalog_product_id);
  });

  it('merges: the duplicate stays, its barcode and items move, and the pair is closed', async () => {
    const keep = await add('Brightbrew', 'Cold Brew Coffee', '051000012616');
    const dup = await add('Bright Brew', 'Cold-Brew Cofee', '012345678905');
    // Different barcodes, so not queued by itself: an admin pairs them by scanning after fixing a typo.
    await updateCatalogProduct(db.sql, staff, dup.catalog_product_id, { brand: 'Brightbrew' });
    // Still not a candidate: different barcodes mean different products.
    expect(await openPairWith(dup.catalog_product_id)).toBeUndefined();

    // Same product entered twice without barcodes is a candidate; merge it.
    const x = await add('Plainfield', 'Apple Cider Vinegar');
    const y = await add('Plainfield', 'Aple Cider Vinegar');
    await db.sql`insert into public.product_identifier (product_id, type, value, normalized_value)
                 values (${y.catalog_product_id}, 'MODEL', 'ACV-500', 'ACV500')`;
    const pair = (await openPairWith(y.catalog_product_id))!;
    const action = pair.a.id === x.catalog_product_id ? 'merge_into_a' : 'merge_into_b';
    const r = await resolveDuplicate(db.sql, staff, (pair as unknown as { id: string }).id, { action });
    expect(r).toMatchObject({ survivor_id: x.catalog_product_id, items_moved: 1, identifiers_moved: 1 });

    const merged = await adminCatalogProduct(db.sql, y.catalog_product_id);
    expect(merged).toMatchObject({ status: 'merged', merged_into_id: x.catalog_product_id, item_count: 0 });
    const survivor = await adminCatalogProduct(db.sql, x.catalog_product_id);
    expect(survivor).toMatchObject({ item_count: 2 });
    expect(survivor.merged_from).toEqual([expect.objectContaining({ id: y.catalog_product_id })]);
    expect(await findProductByIdentifier(db.sql, 'MODEL', 'acv-500')).toBe(x.catalog_product_id);
    await expect(
      updateCatalogProduct(db.sql, staff, y.catalog_product_id, { name: 'x' }),
    ).rejects.toMatchObject({
      code: 'conflict',
    });
    const [audit] = await db.sql<{ n: number }[]>`
      select count(*)::int as n from public.audit_log
       where entity_type = 'catalog_product' and entity_id = ${y.catalog_product_id} and actor_id = ${staff.id}`;
    expect(audit!.n).toBeGreaterThan(0);
    expect(keep.catalog_product_id).toBeTruthy();
  });

  it('"not duplicates" closes the pair for good, even after a full scan', async () => {
    const a = await add('Northgate', 'Sparkling Water Lime');
    const b = await add('Northgate', 'Sparkling Water Lemon');
    const pair = (await openPairWith(b.catalog_product_id)) as unknown as { id: string } | undefined;
    expect(pair).toBeDefined();
    await resolveDuplicate(db.sql, staff, pair!.id, { action: 'not_duplicate' });
    await scanForDuplicates(db.sql, staff);
    expect(await openPairWith(a.catalog_product_id)).toBeUndefined();
  });

  it('writes names one way, whatever the typing', async () => {
    const r = await add('ZESTWELL', 'LEMON BARS 12OZ');
    expect(await adminCatalogProduct(db.sql, r.catalog_product_id)).toMatchObject({
      brand: 'Zestwell',
      name: 'Lemon Bars 12 oz',
    });
    // Typed differently later, it is the same product (no duplicate made).
    const again = await add('Zestwell', 'lemon bars 12 oz');
    expect(again.catalog_product_id).toBe(r.catalog_product_id);
  });

  it('a pair closes itself once the two products get different barcodes', async () => {
    const a = await add('Northvale', 'Fruit Drops Lemon');
    const b = await add('Northvale', 'Fruit Drops Lime');
    expect(await openPairWith(b.catalog_product_id)).toBeDefined();
    const withBarcode = (productId: string, upc: string) =>
      createItem(db.sql, user, {
        category_id: cat['food.packaged'],
        product: { catalog_product_id: productId, identifiers: [{ type: 'UPC', value: upc }] },
        values: {},
      });
    await withBarcode(a.catalog_product_id, '036000291469');
    expect(await openPairWith(b.catalog_product_id)).toBeDefined(); // one barcode only: still open
    await withBarcode(b.catalog_product_id, '036000291476');
    expect(await openPairWith(b.catalog_product_id)).toBeUndefined();
  });

  it('ranks verified products first in search', async () => {
    const plain = await add('Tidewell', 'Organic Almond Milk');
    const verified = await add('Tidewell', 'Organic Almond Milk Unsweetened');
    await updateCatalogProduct(db.sql, staff, verified.catalog_product_id, { data_quality: 'verified' });
    const hits = await searchCatalog(db.sql, 'tidewell organic almond milk');
    expect(hits[0]!.id).toBe(verified.catalog_product_id);
    expect(hits.map((h) => h.id)).toContain(plain.catalog_product_id);
  });

  it('imports CSV: a dry run changes nothing; the real run creates, matches and reports errors', async () => {
    await add('Crunchwell', 'Cocoa Granola', '036000291452');
    const csv = [
      'category,brand,name,upc,model',
      'food.packaged,Crunchwell,Cocoa Granola,036000291452,', // already known by barcode
      'appliances,Kelvo,"Stand Mixer, 5 qt",,KSM-150',
      'electronics,Voltaro,"Phone Charger ""Fast""",,VX-20',
      'nonsense,X,Y,,',
      'food.packaged,Bad,Barcode,123,',
    ].join('\r\n');
    const dry = await importCatalogCsv(db.sql, staff, { csv, dry_run: true });
    expect(dry).toMatchObject({ dry_run: true, rows: 5, created: 2, matched: 1 });
    expect(dry.errors.map((e) => e.line)).toEqual([5, 6]);
    expect(await findProductByIdentifier(db.sql, 'MODEL', 'KSM-150')).toBeNull();

    const real = await importCatalogCsv(db.sql, staff, { csv, dry_run: false, file_name: 'test.csv' });
    expect(real).toMatchObject({ created: 2, matched: 1 });
    const mixer = await findProductByIdentifier(db.sql, 'MODEL', 'ksm150');
    expect(await adminCatalogProduct(db.sql, mixer!)).toMatchObject({
      name: 'Stand Mixer, 5 qt',
      data_quality: 'verified',
      source: 'import',
      source_ref: 'test.csv',
    });
    await expect(importCatalogCsv(db.sql, staff, { csv: 'colour,name\nred,x' })).rejects.toMatchObject({
      code: 'validation_failed',
    });
  });

  it('parses quoted CSV fields', () => {
    expect(parseCsv('a,b\r\n"x, y","say ""hi"""\n')).toEqual([
      ['a', 'b'],
      ['x, y', 'say "hi"'],
    ]);
  });
});
