import type { Sql, TxSql } from '@mera/db';
import {
  buildCategoryForm,
  can,
  type CategoryForm,
  type ConfigBundle,
  deriveProductText,
  productIdentity,
  usesBarcode,
  validateValues,
} from '@mera/config-engine';
import { normalizeIdentifier, vehicleKey } from '@mera/matching';
import { z } from 'zod';
import {
  resolveProduct,
  ProductFields,
  type ProductInput,
  getProducts,
  type CatalogProduct,
} from './catalog.js';
import { getSetting, loadConfigBundle, loadFlags, loadPlans, loadTrial } from './config.js';
import { markImportLine } from './imports.js';
import { type Actor, withTx } from './context.js';
import { DomainError } from './errors.js';
import { fillFromCodes, type FetchFn } from './product-lookup.js';
import { addDays, type HouseholdClock, householdToday } from './time.js';

export const ENTRY_MODES = [
  'search',
  'barcode',
  'label_ocr',
  'receipt',
  'email',
  'recall_page',
  'manual',
  'bulk_import',
] as const;

export const CreateItemInput = z.object({
  household_id: z.uuid().optional(),
  category_id: z.uuid(),
  /** Brand and name, unless the category builds them from fields (cars). */
  product: ProductFields.default({}),
  values: z.record(z.string(), z.unknown()).default({}),
  entry_mode: z.enum(ENTRY_MODES).default('manual'),
  /** The receipt line this item comes from (Phase 3.4), so the receipt shows it as added. */
  import_line: z.object({ job_id: z.uuid(), line: z.number().int().min(0) }).optional(),
});
export type CreateItemInput = z.input<typeof CreateItemInput>;

export const UpdateItemInput = z
  .object({
    values: z.record(z.string(), z.unknown()).default({}),
    /** A different product (e.g. a typo in the name fixed). Categories that build it from fields ignore this. */
    product: ProductFields.optional(),
    /** Optimistic concurrency: the version the client last saw. */
    version: z.number().int().positive().optional(),
    reminder_offsets_override: z
      .record(z.string(), z.array(z.number().int().min(0).max(3650)))
      .nullable()
      .optional(),
  })
  .strict();

export const ItemActionInput = z.object({
  action: z.enum(['used', 'discarded', 'restore', 'extend', 'snooze']),
  /** New expiry date for "extend"; snooze-until date for "snooze". */
  date: z.iso.date().optional(),
});

export interface WritableHousehold extends HouseholdClock {
  id: string;
  country: string;
  role: string;
  plan_key: string;
}

/** Columns of user_item that attributes can map to (attribute_definition.storage_column). */
const STORAGE_COLUMNS = new Set([
  'quantity',
  'lot',
  'serial',
  'purchase_date',
  'expiry_date',
  'best_before_date',
  'opened_date',
  'warranty_end_date',
  'service_due_date',
  'store',
  'price_amount',
  'location',
]);

export interface ItemRow {
  id: string;
  household_id: string;
  catalog_product_id: string;
  category_id: string;
  added_by: string;
  entry_mode: string;
  quantity: string;
  lot: string | null;
  serial: string | null;
  purchase_date: string | null;
  expiry_date: string | null;
  best_before_date: string | null;
  opened_date: string | null;
  warranty_end_date: string | null;
  service_due_date: string | null;
  expiry_estimated: boolean;
  store: string | null;
  price_amount: string | null;
  price_currency: string | null;
  location: string | null;
  country: string;
  attributes: Record<string, unknown>;
  status: string;
  reminder_offsets_override: Record<string, number[]> | null;
  version: number;
  created_at: string;
  updated_at: string;
}

const ITEM_COLUMNS = `id, household_id, catalog_product_id, category_id, added_by, entry_mode, quantity, lot, serial,
  to_char(purchase_date, 'YYYY-MM-DD') as purchase_date, to_char(expiry_date, 'YYYY-MM-DD') as expiry_date,
  to_char(best_before_date, 'YYYY-MM-DD') as best_before_date, to_char(opened_date, 'YYYY-MM-DD') as opened_date,
  to_char(warranty_end_date, 'YYYY-MM-DD') as warranty_end_date, to_char(service_due_date, 'YYYY-MM-DD') as service_due_date,
  expiry_estimated, store, price_amount, price_currency, location, country, attributes, status,
  reminder_offsets_override, version, created_at, updated_at`;

/** The households a user can see, or one of them for writing (viewers cannot write). */
export async function memberHouseholds(sql: Sql | TxSql, userId: string): Promise<WritableHousehold[]> {
  return sql<WritableHousehold[]>`
    select h.id, h.country, h.time_zone, h.is_test, h.clock_offset_seconds, m.role,
           coalesce((select p.key from public.subscription s join public.plan p on p.id = s.plan_id
                      where s.household_id = h.id and s.status in ('trialing', 'active', 'grace', 'billing_retry')
                      order by p.sort_order desc limit 1),
                    (select key from public.plan where is_default limit 1), 'free') as plan_key
      from public.household h join public.household_member m on m.household_id = h.id
     where m.user_id = ${userId} and m.invite_status = 'active' and h.deleted_at is null
     order by h.is_personal desc, h.created_at`;
}

async function writableHousehold(
  sql: Sql | TxSql,
  userId: string,
  householdId?: string,
): Promise<WritableHousehold> {
  const all = await memberHouseholds(sql, userId);
  const h = householdId ? all.find((x) => x.id === householdId) : all[0];
  if (!h) throw new DomainError(householdId ? 'not_found' : 'forbidden', 'Household not found');
  if (h.role === 'viewer') throw new DomainError('forbidden', 'Viewers cannot change items');
  return h;
}

/** Split validated values into user_item columns and the attributes JSON. */
function splitValues(form: CategoryForm, cleaned: Record<string, unknown>) {
  const columns: Record<string, unknown> = {};
  const attributes: Record<string, unknown> = {};
  for (const f of form.fields) {
    if (!(f.key in cleaned)) continue;
    const v = cleaned[f.key];
    const col = f.attribute.storage_column;
    if (col && STORAGE_COLUMNS.has(col)) {
      if (col === 'price_amount') {
        const p = v as { value?: number; unit?: string } | null;
        columns.price_amount = p?.value ?? null;
        columns.price_currency = p?.unit ?? null;
      } else columns[col] = v === '' ? null : v;
    } else attributes[f.key] = v;
  }
  return { columns, attributes };
}

/** Values of an existing item in form shape (system fields back from their columns). */
export function itemValues(form: CategoryForm, item: ItemRow): Record<string, unknown> {
  const out: Record<string, unknown> = { ...item.attributes };
  for (const f of form.fields) {
    const col = f.attribute.storage_column;
    if (!col || !STORAGE_COLUMNS.has(col)) continue;
    if (col === 'price_amount') {
      if (item.price_amount != null)
        out[f.key] = { value: Number(item.price_amount), unit: item.price_currency };
    } else if (col === 'quantity') out[f.key] = Number(item.quantity);
    else {
      const v = (item as unknown as Record<string, unknown>)[col];
      if (v != null) out[f.key] = v;
    }
  }
  return out;
}

/** Matching keys an item carries besides its catalogue identifiers: model, VIN, NDC, vehicle. */
export function itemMatchKeys(
  form: CategoryForm,
  values: Record<string, unknown>,
): { key: string; normalized_value: string }[] {
  const keys = new Map<string, { key: string; normalized_value: string }>();
  for (const f of form.fields) {
    const type = f.attribute.matching_identifier_type;
    if (!f.attribute.is_matching_key || !type || !['MODEL', 'VIN', 'NDC'].includes(type)) continue;
    const v = values[f.key];
    if (typeof v !== 'string' || !v.trim()) continue;
    const norm = normalizeIdentifier(type, v);
    if (norm) keys.set(`${type}:${norm}`, { key: type, normalized_value: norm });
  }
  const vk = vehicleKey(values.vehicle_make as string, values.vehicle_model as string, values.model_year);
  if (vk) keys.set(`VEHICLE:${vk}`, { key: 'VEHICLE', normalized_value: vk });
  return [...keys.values()];
}

async function writeMatchKeys(
  tx: TxSql,
  item: { id: string; household_id: string },
  keys: { key: string; normalized_value: string }[],
) {
  await tx`delete from public.user_item_match_key where household_id = ${item.household_id} and item_id = ${item.id}`;
  for (const k of keys) {
    await tx`insert into public.user_item_match_key (household_id, item_id, key, normalized_value)
             values (${item.household_id}, ${item.id}, ${k.key}, ${k.normalized_value}) on conflict do nothing`;
  }
}

/** The date each reminder type counts down to. */
function reminderTargets(item: ItemRow, form: CategoryForm): { type: string; date: string }[] {
  const types = new Set(form.category.expiry_date_types);
  const out: { type: string; date: string }[] = [];
  if (types.has('expiry') && item.expiry_date) out.push({ type: 'expiry', date: item.expiry_date });
  if (types.has('best_before') && item.best_before_date)
    out.push({ type: 'best_before', date: item.best_before_date });
  if (types.has('warranty_end') && item.warranty_end_date)
    out.push({ type: 'warranty_end', date: item.warranty_end_date });
  if (types.has('service_due') && item.service_due_date)
    out.push({ type: 'service_due', date: item.service_due_date });
  if (types.has('opened_shelf_life') && item.opened_date) {
    const days = [...form.lineage].reverse().find((c) => c.opened_shelf_life_days)?.opened_shelf_life_days;
    if (days) out.push({ type: 'opened_shelf_life', date: addDays(item.opened_date, days) });
  }
  return out;
}

function reminderOffsets(
  type: string,
  item: ItemRow,
  form: CategoryForm,
  fallback: Record<string, number[]>,
): number[] {
  const pick = (o: Record<string, unknown> | null | undefined, t: string) =>
    Array.isArray(o?.[t]) ? (o![t] as number[]) : undefined;
  const fromItem = pick(item.reminder_offsets_override, type);
  if (fromItem) return fromItem;
  for (const c of [...form.lineage].reverse()) {
    const o = pick(c.default_reminder_offsets as Record<string, unknown>, type);
    if (o) return o;
  }
  // "Opened on" reminders use the expiry offsets unless a category sets its own.
  if (type === 'opened_shelf_life') return reminderOffsets('expiry', item, form, fallback);
  return fallback[type] ?? fallback.expiry ?? [7, 1, 0];
}

/**
 * Recalculate an item's reminders: one row per date type and offset, due on the target date minus
 * the offset. Rows already sent stay; pending rows that no longer apply are cancelled.
 */
export async function rebuildReminders(
  tx: TxSql,
  item: ItemRow,
  form: CategoryForm,
  h: HouseholdClock,
): Promise<void> {
  const today = householdToday(h);
  const fallback = await getSetting<Record<string, number[]>>(tx, 'reminder.default_offsets', {
    expiry: [7, 1, 0],
  });
  const wanted: { type: string; target: string; offset: number; on: string }[] = [];
  if (item.status === 'active') {
    for (const t of reminderTargets(item, form)) {
      for (const offset of new Set(reminderOffsets(t.type, item, form, fallback))) {
        const on = addDays(t.date, -offset);
        if (on >= today) wanted.push({ type: t.type, target: t.date, offset, on });
      }
    }
  }
  const keep = wanted.map((w) => `${w.type}|${w.target}|${w.offset}`);
  await tx`update public.expiry_reminder set status = 'cancelled', updated_at = now()
            where household_id = ${item.household_id} and item_id = ${item.id} and status in ('pending', 'snoozed')
              and not ((date_type || '|' || target_date::text || '|' || offset_days::text) = any(${keep}::text[]))`;
  for (const w of wanted) {
    await tx`insert into public.expiry_reminder (household_id, item_id, date_type, target_date, offset_days, remind_on)
             values (${item.household_id}, ${item.id}, ${w.type}, ${w.target}, ${w.offset}, ${w.on})
             on conflict (household_id, item_id, date_type, target_date, offset_days)
             do update set status = 'pending', updated_at = now() where public.expiry_reminder.status = 'cancelled'`;
  }
}

async function bundleFor(sql: Sql | TxSql, country: string, language = 'en'): Promise<ConfigBundle> {
  return loadConfigBundle(sql as Sql, country, language);
}

function formOrThrow(bundle: ConfigBundle, categoryId: string): CategoryForm {
  const cat = bundle.categories.find((c) => c.id === categoryId);
  if (!cat || !cat.is_active) throw new DomainError('validation_failed', 'Unknown or inactive category');
  return buildCategoryForm(bundle, categoryId);
}

function validationError(errors: { field: string; message: string; code: string }[]): never {
  throw new DomainError('validation_failed', 'Some details need fixing', { errors });
}

async function enforceItemLimit(sql: Sql | TxSql, userId: string, h: WritableHousehold) {
  const [flags, plans, trial, [usage]] = await Promise.all([
    loadFlags(sql),
    loadPlans(sql),
    loadTrial(sql),
    sql<{ n: number }[]>`select count(*)::int as n from public.user_item
                          where household_id = ${h.id} and deleted_at is null and status = 'active'`,
  ]);
  const [u] = await sql<{ is_test: boolean }[]>`select is_test from public.app_user where id = ${userId}`;
  const r = can(
    { userId, country: h.country, planKey: h.plan_key, isTest: !!u?.is_test || h.is_test },
    'products.max',
    { flags, plans, trial },
    (usage?.n ?? 0) + 1,
  );
  if (!r.allowed)
    throw new DomainError('limit_reached', 'Your plan’s product limit is reached', {
      reason: r.reason,
      limit: r.limit,
      upgrade: true,
    });
}

/** Add an item. Validates against the category's configuration, the same rules the app shows. */
export async function createItem(
  sql: Sql,
  actor: Actor,
  raw: unknown,
  opts: SaveItemOptions = {},
): Promise<ItemRow> {
  if (actor.type !== 'user' || !actor.id) throw new DomainError('unauthenticated', 'Sign in required');
  const parsed = CreateItemInput.safeParse(raw);
  if (!parsed.success)
    throw new DomainError('validation_failed', 'Invalid item', z.flattenError(parsed.error));
  const input = parsed.data;
  const h = await writableHousehold(sql, actor.id, input.household_id);
  await enforceItemLimit(sql, actor.id, h);
  const bundle = await bundleFor(sql, h.country);
  const form = formOrThrow(bundle, input.category_id);
  const given = opts.lookup
    ? (await fillFromCodes(sql, actor.id, form, input.values, opts.lookup)).values
    : input.values;
  const v = validateValues(form, given, { today: householdToday(h) });
  if (!v.ok) validationError(v.errors);
  const product = productForCategory(bundle, form, input.product, v.cleaned);
  const { columns, attributes } = splitValues(form, v.cleaned);

  // A category with a typical shelf life suggests an expiry date, marked as estimated.
  let estimated = false;
  const shelf = [...form.lineage].reverse().find((c) => c.typical_shelf_life_days)?.typical_shelf_life_days;
  if (!columns.expiry_date && shelf && form.category.expiry_date_types.includes('expiry')) {
    columns.expiry_date = addDays((columns.purchase_date as string) ?? householdToday(h), shelf);
    estimated = true;
  }

  return withTx(sql, actor, async (tx) => {
    const productId = await resolveProduct(tx, actor, input.category_id, product, h.country);
    const row = {
      household_id: h.id,
      catalog_product_id: productId,
      category_id: input.category_id,
      added_by: actor.id!,
      entry_mode: input.entry_mode,
      country: h.country,
      attributes: tx.json(attributes as never),
      expiry_estimated: estimated,
      ...columns,
    };
    const [item] = await tx<
      ItemRow[]
    >`insert into public.user_item ${tx(row)} returning ${tx.unsafe(ITEM_COLUMNS)}`;
    await writeMatchKeys(tx, item!, itemMatchKeys(form, v.cleaned));
    await rebuildReminders(tx, item!, form, h);
    if (input.import_line) await markImportLine(tx, h.id, actor.id!, input.import_line, item!.id);
    return item!;
  });
}

/** Options for saving an item from the API: outside lookups that may fill empty fields. */
export interface SaveItemOptions {
  /** Look up codes the item carries (a VIN) to fill fields left empty. Off when not given. */
  lookup?: { fetchFn?: FetchFn };
}

const BARCODE_TYPES = new Set(['UPC', 'EAN', 'GTIN', 'GTIN14', 'GTIN13', 'GTIN12', 'GTIN8']);

/**
 * The product as the category's form defines it: a category that builds the brand and name from
 * fields (cars: make, model, year) always does so; a category without shop barcodes takes none;
 * a VIN belongs to the item (one vehicle), never to the shared product.
 */
function productForCategory(
  bundle: ConfigBundle,
  form: CategoryForm,
  product: ProductInput,
  values: Record<string, unknown>,
): ProductInput {
  const ids = (product.identifiers ?? []).filter((i) => i.type.toUpperCase() !== 'VIN');
  if (!usesBarcode(bundle, form.category.id) && ids.some((i) => BARCODE_TYPES.has(i.type.toUpperCase())))
    throw new DomainError('validation_failed', 'Products in this category have no shop barcode', {
      errors: [{ field: 'barcode', code: 'not_used', message: 'This category has no barcode' }],
    });
  const identity = productIdentity(bundle, form.category.id);
  if (!identity.brand.derive && !identity.name.derive) {
    if (!product.catalog_product_id && !product.name)
      validationError([
        { field: 'product', code: 'required', message: 'Choose a catalogue product or enter its name' },
      ]);
    return { ...product, identifiers: ids };
  }
  const brand = identity.brand.derive
    ? deriveProductText(form, identity.brand.derive, values)
    : product.brand;
  const name = identity.name.derive ? deriveProductText(form, identity.name.derive, values) : product.name;
  if (!name)
    validationError([
      { field: 'product', code: 'required', message: 'Fill in the fields the product name is built from' },
    ]);
  return {
    brand: brand ?? null,
    name: name!,
    identifiers: ids,
    ...(product.source && { source: product.source }),
  };
}

async function loadItemForWrite(sql: Sql | TxSql, userId: string, itemId: string) {
  const households = await memberHouseholds(sql, userId);
  if (!households.length) throw new DomainError('not_found', 'Item not found');
  const [item] = await sql<ItemRow[]>`
    select ${sql.unsafe(ITEM_COLUMNS)} from public.user_item
     where household_id in ${sql(households.map((h) => h.id))} and id = ${itemId} and deleted_at is null`;
  if (!item) throw new DomainError('not_found', 'Item not found');
  const h = households.find((x) => x.id === item.household_id)!;
  if (h.role === 'viewer') throw new DomainError('forbidden', 'Viewers cannot change items');
  return { item, h };
}

/** Change an item's details. Changing the lot or a date re-scores its matches (see matching). */
export async function updateItem(
  sql: Sql,
  actor: Actor,
  itemId: string,
  raw: unknown,
  opts: SaveItemOptions = {},
): Promise<ItemRow> {
  if (!actor.id) throw new DomainError('unauthenticated', 'Sign in required');
  const parsed = UpdateItemInput.safeParse(raw);
  if (!parsed.success)
    throw new DomainError('validation_failed', 'Invalid item', z.flattenError(parsed.error));
  const { item, h } = await loadItemForWrite(sql, actor.id, itemId);
  if (parsed.data.version !== undefined && parsed.data.version !== item.version)
    throw new DomainError('conflict', 'This item was changed elsewhere; reload it and try again');
  const bundle = await bundleFor(sql, h.country);
  const form = formOrThrow(bundle, item.category_id);
  const previous = itemValues(form, item);
  let merged: Record<string, unknown> = { ...previous, ...parsed.data.values };
  for (const [k, val] of Object.entries(parsed.data.values)) if (val === null) delete merged[k];
  if (opts.lookup) merged = (await fillFromCodes(sql, actor.id, form, merged, opts.lookup)).values;
  const v = validateValues(form, merged, { today: householdToday(h), previous });
  if (!v.ok) validationError(v.errors);
  const { columns, attributes } = splitValues(form, v.cleaned);
  // Columns for fields that were cleared go back to null.
  for (const f of form.fields) {
    const col = f.attribute.storage_column;
    if (col && STORAGE_COLUMNS.has(col) && !(f.key in v.cleaned) && col !== 'quantity') {
      columns[col] = null;
      if (col === 'price_amount') columns.price_currency = null;
    }
  }
  if ('expiry_date' in parsed.data.values) columns.expiry_estimated = false;
  // A new product when one was given, or when the category builds it from fields that changed.
  const identity = productIdentity(bundle, form.category.id);
  const derived = !!(identity.brand.derive || identity.name.derive);
  const newProduct =
    derived || parsed.data.product
      ? productForCategory(bundle, form, parsed.data.product ?? {}, v.cleaned)
      : null;
  return withTx(sql, actor, async (tx) => {
    const set: Record<string, unknown> = {
      ...columns,
      attributes: tx.json(attributes as never),
      version: item.version + 1,
    };
    if (newProduct)
      set.catalog_product_id = await resolveProduct(tx, actor, item.category_id, newProduct, h.country);
    if (parsed.data.reminder_offsets_override !== undefined)
      set.reminder_offsets_override = parsed.data.reminder_offsets_override
        ? tx.json(parsed.data.reminder_offsets_override)
        : null;
    const [updated] = await tx<ItemRow[]>`
      update public.user_item set ${tx(set)}
       where household_id = ${item.household_id} and id = ${item.id} and version = ${item.version}
       returning ${tx.unsafe(ITEM_COLUMNS)}`;
    if (!updated)
      throw new DomainError('conflict', 'This item was changed elsewhere; reload it and try again');
    await writeMatchKeys(tx, updated, itemMatchKeys(form, v.cleaned));
    await rebuildReminders(tx, updated, form, h);
    return updated;
  });
}

/** Hide an item for its household. The catalogue product, its recalls and matches remain. */
export async function deleteItem(sql: Sql, actor: Actor, itemId: string): Promise<void> {
  if (!actor.id) throw new DomainError('unauthenticated', 'Sign in required');
  const { item } = await loadItemForWrite(sql, actor.id, itemId);
  await withTx(sql, actor, async (tx) => {
    await tx`update public.user_item set deleted_at = now(), deleted_by = ${actor.id}, version = version + 1
              where household_id = ${item.household_id} and id = ${item.id}`;
    await tx`update public.expiry_reminder set status = 'cancelled', updated_at = now()
              where household_id = ${item.household_id} and item_id = ${item.id} and status in ('pending', 'snoozed')`;
  });
}

/** Used, thrown away, restored, extended (new expiry date) or snoozed: each stops or moves the reminders. */
export async function itemAction(sql: Sql, actor: Actor, itemId: string, raw: unknown): Promise<ItemRow> {
  if (!actor.id) throw new DomainError('unauthenticated', 'Sign in required');
  const parsed = ItemActionInput.safeParse(raw);
  if (!parsed.success)
    throw new DomainError('validation_failed', 'Invalid action', z.flattenError(parsed.error));
  const { action, date } = parsed.data;
  const { item, h } = await loadItemForWrite(sql, actor.id, itemId);
  if ((action === 'extend' || action === 'snooze') && !date)
    throw new DomainError('validation_failed', `Choose a date to ${action} to`);
  const form = formOrThrow(await bundleFor(sql, h.country), item.category_id);
  return withTx(sql, actor, async (tx) => {
    if (action === 'snooze') {
      await tx`update public.expiry_reminder set status = 'snoozed', snoozed_until = ${date!}, updated_at = now()
                where household_id = ${item.household_id} and item_id = ${item.id} and status = 'pending'
                  and remind_on <= ${date!}`;
      return item;
    }
    const set: Record<string, unknown> =
      action === 'used'
        ? { status: 'used' }
        : action === 'discarded'
          ? { status: 'discarded' }
          : action === 'restore'
            ? { status: 'active' }
            : { expiry_date: date!, expiry_estimated: false, status: 'active' };
    const [updated] = await tx<ItemRow[]>`
      update public.user_item set ${tx(set)}, version = version + 1
       where household_id = ${item.household_id} and id = ${item.id} returning ${tx.unsafe(ITEM_COLUMNS)}`;
    await rebuildReminders(tx, updated!, form, h);
    return updated!;
  });
}

export interface ItemSummary extends ItemRow {
  product: Pick<CatalogProduct, 'id' | 'brand' | 'name' | 'identifiers'>;
  category_key: string;
  /** Strongest open recall match (exact > likely > possible), if any. */
  top_match: { level: string; score: number; recall_title: string; match_id: string } | null;
  next_reminder_on: string | null;
}

/** A household's items for the list screen. */
export async function listItems(
  sql: Sql,
  userId: string,
  opts: { householdId?: string; status?: string; itemId?: string; productId?: string } = {},
): Promise<ItemSummary[]> {
  const households = (await memberHouseholds(sql, userId)).filter(
    (h) => !opts.householdId || h.id === opts.householdId,
  );
  if (!households.length) return [];
  const rows = await sql<
    (ItemRow & {
      category_key: string;
      top_match: ItemSummary['top_match'];
      next_reminder_on: string | null;
    })[]
  >`
    select i.*, c.key as category_key,
           (select json_build_object('level', m.match_level, 'score', m.score, 'recall_title', r.title, 'match_id', m.id)
              from public.recall_match m join public.recall r on r.id = m.recall_id
             where m.household_id = i.household_id and m.user_item_id = i.id
               and m.match_level in ('exact', 'likely', 'possible') and m.status in ('new', 'confirmed')
             order by case m.match_level when 'exact' then 3 when 'likely' then 2 else 1 end desc, m.score desc
             limit 1) as top_match,
           (select to_char(min(coalesce(e.snoozed_until, e.remind_on)), 'YYYY-MM-DD') from public.expiry_reminder e
             where e.household_id = i.household_id and e.item_id = i.id and e.status in ('pending', 'snoozed')) as next_reminder_on
      from (select ${sql.unsafe(ITEM_COLUMNS)} from public.user_item
             where household_id in ${sql(households.map((h) => h.id))} and deleted_at is null
               and (${opts.status ?? null}::text is null or status = ${opts.status ?? null})
               and (${opts.itemId ?? null}::uuid is null or id = ${opts.itemId ?? null})
               and (${opts.productId ?? null}::uuid is null or catalog_product_id = ${opts.productId ?? null})
             order by created_at desc limit 500) i
      join public.category c on c.id = i.category_id
     order by i.created_at desc`;
  const products = await getProducts(sql, [...new Set(rows.map((r) => r.catalog_product_id))]);
  return rows.map((r) => {
    const p = products.get(r.catalog_product_id);
    return {
      ...r,
      product: {
        id: r.catalog_product_id,
        brand: p?.brand ?? null,
        name: p?.name ?? '',
        identifiers: p?.identifiers ?? [],
      },
    };
  });
}

export interface ItemDetail extends ItemSummary {
  values: Record<string, unknown>;
  matches: {
    id: string;
    recall_id: string;
    level: string;
    score: number;
    matched_fields: string[];
    reason: string | null;
    status: string;
    recall_title: string;
    recall_hazard: string | null;
    recall_remedy: string | null;
    official_url: string | null;
    published_at: string | null;
    source_name: string;
    matched_at: string;
  }[];
  reminders: {
    date_type: string;
    target_date: string;
    offset_days: number;
    remind_on: string;
    status: string;
    snoozed_until: string | null;
  }[];
}

/** One item with its matches (score, matched fields, link to the official notice) and reminders. */
export async function getItem(sql: Sql, userId: string, itemId: string): Promise<ItemDetail> {
  const households = await memberHouseholds(sql, userId);
  const [summary] = await listItems(sql, userId, { itemId });
  if (!summary || !households.length) throw new DomainError('not_found', 'Item not found');
  const h = households.find((x) => x.id === summary.household_id)!;
  const form = buildCategoryForm(await bundleFor(sql, h.country), summary.category_id, {
    includeInactive: true,
  });
  const matches = await sql<ItemDetail['matches']>`
    select m.id, m.recall_id, m.match_level as level, m.score, m.matched_fields, m.reason, m.status,
           r.title as recall_title, r.hazard as recall_hazard, r.remedy as recall_remedy, r.official_url,
           r.published_at, s.name as source_name, m.matched_at
      from public.recall_match m join public.recall r on r.id = m.recall_id join public.recall_source s on s.id = r.source_id
     where m.household_id = ${summary.household_id} and m.user_item_id = ${itemId}
     order by case m.match_level when 'exact' then 4 when 'likely' then 3 when 'possible' then 2 else 1 end desc, m.score desc`;
  const reminders = await sql<ItemDetail['reminders']>`
    select date_type, to_char(target_date, 'YYYY-MM-DD') as target_date, offset_days, to_char(remind_on, 'YYYY-MM-DD') as remind_on,
           status, to_char(snoozed_until, 'YYYY-MM-DD') as snoozed_until
      from public.expiry_reminder where household_id = ${summary.household_id} and item_id = ${itemId}
       and status in ('pending', 'snoozed', 'sent') order by remind_on`;
  return { ...summary, values: itemValues(form, summary), matches, reminders };
}
