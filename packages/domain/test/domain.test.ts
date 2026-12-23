import { buildCategoryForm, usesBarcode, validateValues } from '@mera/config-engine';
import { createTestDb, newUserId, type TestDb } from '@mera/test-kit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  clearConfigCache,
  createConfig,
  ensureUser,
  entitlementSummary,
  getConfigVersion,
  listAuditLog,
  listConfig,
  listHouseholds,
  loadConfigBundle,
  updateConfig,
  type Actor,
} from '../src/index.js';

let db: TestDb;
const admin: Actor = { type: 'staff', id: null, traceId: 'test-trace' };

beforeAll(async () => {
  db = await createTestDb();
  const adminId = newUserId();
  await ensureUser(db.sql, { userId: adminId, email: 'admin@example.test' }, 't');
  admin.id = adminId;
}, 60_000);
afterAll(async () => db?.drop());

describe('users and households', () => {
  it('creates a profile and exactly one personal household, idempotently', async () => {
    const id = newUserId();
    // The app's first screen sends several requests at once; none of them may fail.
    const email = `${id}@example.test`;
    const users = await Promise.all(
      Array.from({ length: 6 }, () => ensureUser(db.sql, { userId: id, email }, 't')),
    );
    expect(new Set(users.map((u) => u.id))).toEqual(new Set([id]));
    await ensureUser(db.sql, { userId: id }, 't');
    const hh = await listHouseholds(db.sql, id);
    expect(hh).toHaveLength(1);
    expect(hh[0]).toMatchObject({ role: 'owner', is_personal: true, plan_key: 'free', country: 'US' });
  });

  it('signs in a new account whose email another account already uses', async () => {
    const email = `${newUserId()}@example.test`;
    await ensureUser(db.sql, { userId: newUserId(), email }, 't');
    const id = newUserId();
    const user = await ensureUser(db.sql, { userId: id, email }, 't');
    expect(user).toMatchObject({ id, email: null });
    expect(await listHouseholds(db.sql, id)).toHaveLength(1);
  });

  it('gives Free households Premium features while the all-features trial is on', async () => {
    const id = newUserId();
    const user = await ensureUser(db.sql, { userId: id }, 't');
    const [hh] = await listHouseholds(db.sql, id);
    const on = await entitlementSummary(db.sql, user, hh!);
    expect(on.trial_all_features).toBe(true);
    expect(on.features['channel.sms']).toMatchObject({ allowed: true, viaTrial: true });

    const [setting] = await listConfig(db.sql, 'app-settings', { filter: { key: 'trial.all_features' } });
    expect(setting).toBeDefined();
    await updateConfig(db.sql, admin, 'app-settings', 'trial.all_features', {
      value: { enabled: false, plan_key: 'premium' },
    });
    const off = await entitlementSummary(db.sql, user, hh!);
    expect(off.features['channel.sms']).toMatchObject({ allowed: false, reason: 'not_in_plan' });
    expect(off.features['products.max']).toMatchObject({ allowed: true, limit: 25 });
    await updateConfig(db.sql, admin, 'app-settings', 'trial.all_features', {
      value: { enabled: true, plan_key: 'premium' },
    });
  });
});

describe('metadata-driven configuration', () => {
  it('a new category with three fields (one required, one picklist) appears in the bundle with no code change', async () => {
    clearConfigCache();
    const before = await getConfigVersion(db.sql);
    const cat = await createConfig(db.sql, admin, 'categories', {
      key: 'outdoor.helmets',
      name: { en: 'Bike helmets' },
      expiry_date_types: ['expiry'],
      default_reminder_offsets: { expiry: [30] },
    });
    const pl = await createConfig(db.sql, admin, 'picklists', {
      key: 'helmet_size',
      name: { en: 'Helmet size' },
    });
    for (const [k, i] of [
      ['s', 1],
      ['m', 2],
      ['l', 3],
    ] as const) {
      await createConfig(db.sql, admin, 'picklist-values', {
        picklist_id: pl.id,
        key: k,
        label: { en: k.toUpperCase() },
        sort_order: i,
      });
    }
    const a1 = await createConfig(db.sql, admin, 'attributes', {
      key: 'helmet_standard',
      label: { en: 'Safety standard' },
      data_type: 'text',
    });
    const a2 = await createConfig(db.sql, admin, 'attributes', {
      key: 'helmet_size',
      label: { en: 'Size' },
      data_type: 'picklist',
      picklist_id: pl.id,
    });
    const a3 = await createConfig(db.sql, admin, 'attributes', {
      key: 'helmet_colour',
      label: { en: 'Colour' },
      data_type: 'text',
    });
    await createConfig(db.sql, admin, 'category-attributes', {
      category_id: cat.id,
      attribute_id: a1.id,
      is_required: true,
      display_order: 1,
    });
    await createConfig(db.sql, admin, 'category-attributes', {
      category_id: cat.id,
      attribute_id: a2.id,
      display_order: 2,
    });
    await createConfig(db.sql, admin, 'category-attributes', {
      category_id: cat.id,
      attribute_id: a3.id,
      display_order: 3,
    });

    expect(await getConfigVersion(db.sql)).toBeGreaterThan(before);
    const bundle = await loadConfigBundle(db.sql, 'US', 'en');
    const form = buildCategoryForm(bundle, cat.id as string);
    expect(form.fields.map((f) => f.key)).toEqual(['helmet_standard', 'helmet_size', 'helmet_colour']);
    expect(validateValues(form, {}).errors.map((e) => e.field)).toEqual(['helmet_standard']);
    expect(
      validateValues(form, { helmet_standard: 'CPSC', helmet_size: 'xl' }).errors.map((e) => e.code),
    ).toEqual(['picklist']);

    // An admin adds a picklist value and makes an optional field required; both are enforced at once.
    await createConfig(db.sql, admin, 'picklist-values', {
      picklist_id: pl.id,
      key: 'xl',
      label: { en: 'XL' },
      sort_order: 4,
    });
    await updateConfig(db.sql, admin, 'category-attributes', `${cat.id}:${a3.id}`, { is_required: true });
    const form2 = buildCategoryForm(await loadConfigBundle(db.sql, 'US', 'en'), cat.id as string);
    const r = validateValues(form2, { helmet_standard: 'CPSC', helmet_size: 'xl' });
    expect(r.errors.map((e) => `${e.field}:${e.code}`)).toEqual(['helmet_colour:required']);
  });

  it('cars: no barcode box and no quantity, store or price; car seats keep quantity', async () => {
    const bundle = await loadConfigBundle(db.sql, 'US', 'en');
    const id = (k: string) => bundle.categories.find((c) => c.key === k)!.id;
    const keys = (k: string) => buildCategoryForm(bundle, id(k)).fields.map((f) => f.key);
    expect(usesBarcode(bundle, id('vehicles.cars'))).toBe(false);
    expect(usesBarcode(bundle, id('vehicles.car_seats'))).toBe(true);
    expect(usesBarcode(bundle, id('food.dairy'))).toBe(true);
    expect(keys('vehicles.cars')).toEqual(expect.arrayContaining(['vin', 'purchase_date']));
    expect(keys('vehicles.cars').filter((k) => ['quantity', 'store', 'price'].includes(k))).toEqual([]);
    expect(keys('vehicles.car_seats')).toContain('quantity');
  });

  it('audits every change with actor, old and new values', async () => {
    const log = await listAuditLog(db.sql, { entityType: 'category_attribute' });
    const update = log.find((l) => l.action === 'update');
    expect(update).toMatchObject({ actor_type: 'staff', actor_id: admin.id, trace_id: 'test-trace' });
    expect((update!.before as { is_required: boolean }).is_required).toBe(false);
    expect((update!.after as { is_required: boolean }).is_required).toBe(true);
  });

  it('refuses to change immutable fields or delete configuration rows', async () => {
    const [attr] = await listConfig(db.sql, 'attributes', { filter: { key: 'helmet_colour' } });
    await expect(
      updateConfig(db.sql, admin, 'attributes', attr!.id as string, { data_type: 'number' }),
    ).rejects.toMatchObject({ code: 'validation_failed' });
    await expect(
      db.sql`delete from public.attribute_definition where id = ${attr!.id as string}`,
    ).rejects.toThrow(/cannot be deleted/);
  });

  it('accepts an edit that sends the whole row back, as the console does', async () => {
    const [row] = await listConfig(db.sql, 'category-attributes', {});
    const { created_at: _c, updated_at: _u, ...body } = row!;
    const id = `${row!.category_id as string}:${row!.attribute_id as string}`;
    const updated = await updateConfig(db.sql, admin, 'category-attributes', id, {
      ...body,
      is_required: !row!.is_required,
    });
    expect(updated.is_required).toBe(!row!.is_required);
    await expect(
      updateConfig(db.sql, admin, 'category-attributes', id, { ...body, attribute_id: newUserId() }),
    ).rejects.toThrow(/cannot be changed: attribute_id/);

    const [cat] = await listConfig(db.sql, 'categories', {});
    const { created_at: _c2, updated_at: _u2, id: catId, ...catBody } = cat!;
    const renamed = await updateConfig(db.sql, admin, 'categories', catId as string, {
      ...catBody,
      name: { en: 'Renamed in a test' },
    });
    expect(renamed.name).toEqual({ en: 'Renamed in a test' });
  });

  it('enables a recall source from its whole row, worker-kept fields included', async () => {
    const sources = await listConfig(db.sql, 'recall-sources', {});
    const src = sources.find((r) => r.key === 'us.cpsc')!;
    const { id, ...body } = JSON.parse(JSON.stringify(src)) as Record<string, unknown>;
    const updated = await updateConfig(db.sql, admin, 'recall-sources', id as string, {
      ...body,
      is_enabled: true,
    });
    expect(updated.is_enabled).toBe(true);
    const [tpl] = await listConfig(db.sql, 'notification-templates', {});
    const { id: tplId, ...tplBody } = JSON.parse(JSON.stringify(tpl)) as Record<string, unknown>;
    expect(
      (
        await updateConfig(db.sql, admin, 'notification-templates', tplId as string, {
          ...tplBody,
          body: 'Edited {{product_name}}',
        })
      ).body,
    ).toBe('Edited {{product_name}}');
    // A worker-kept field sent back with another value is ignored, not saved.
    await updateConfig(db.sql, admin, 'recall-sources', id as string, {
      ...body,
      consecutive_errors: 99,
      is_enabled: false,
    });
    const [after] =
      await db.sql`select consecutive_errors, is_enabled from public.recall_source where id = ${id as string}`;
    expect(after).toMatchObject({ consecutive_errors: 0, is_enabled: false });
  });

  it('validates cron and time-zone settings', async () => {
    await updateConfig(db.sql, admin, 'app-settings', 'recall.run.cron', { value: '*/2 * * * *' });
    await expect(
      updateConfig(db.sql, admin, 'app-settings', 'recall.run.cron', { value: 'every two minutes' }),
    ).rejects.toMatchObject({ code: 'validation_failed' });
    await expect(
      updateConfig(db.sql, admin, 'app-settings', 'recall.run.tz', { value: 'Mars/Olympus' }),
    ).rejects.toMatchObject({ code: 'validation_failed' });
  });

  it('rejects duplicates with a conflict', async () => {
    await expect(
      createConfig(db.sql, admin, 'picklists', { key: 'helmet_size', name: { en: 'x' } }),
    ).rejects.toMatchObject({ code: 'conflict' });
  });
});

describe('database rules', () => {
  it('normalizes text for case-, accent- and punctuation-insensitive matching', async () => {
    const [r] =
      await db.sql`select public.norm_text('PEANUT-butter  Crème!') as a, public.norm_compact(' lot a-100 / 2 ') as b`;
    expect(r).toEqual({ a: 'peanut butter creme', b: 'LOTA1002' });
  });

  it('blocks clients (anon/authenticated roles) from writing', async () => {
    await expect(
      db.sql.begin(async (tx) => {
        await tx`set local role authenticated`;
        await tx`insert into public.picklist (key, name) values ('x', '{}')`;
      }),
    ).rejects.toThrow(/permission denied/);
  });
});
