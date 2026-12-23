import type { Sql, TxSql } from '@mera/db';
import { isValidGtin, normalizeIdentifier, normText, tidyProductText } from '@mera/matching';
import { z } from 'zod';
import { findProductByIdentifier } from './catalog.js';
import { closeSettledPairs, dedupeSettings, findDuplicatesFor } from './catalog-dedupe.js';
import { getSetting } from './config.js';
import { type Actor, withTx } from './context.js';
import { DomainError } from './errors.js';
import { matchItem } from './matching.js';

// ---------------------------------------------------------------------------------------------
// Duplicates

/** Check the whole catalogue (newest first, up to `scan_limit` products). */
export async function scanForDuplicates(
  sql: Sql,
  actor: Actor,
): Promise<{ checked: number; queued: number }> {
  const st = await dedupeSettings(sql);
  const ids = await sql<{ id: string }[]>`
    select id from public.catalog_product where status = 'active' order by created_at desc limit ${st.scan_limit}`;
  let queued = 0;
  await withTx(sql, actor, async (tx) => {
    for (const { id } of ids) queued += await findDuplicatesFor(tx, id);
  });
  return { checked: ids.length, queued };
}

const PRODUCT_COLS = `p.id, p.category_id, c.key as category_key, p.brand, p.name, p.manufacturer, p.data_quality,
  p.source, p.source_ref, p.status, p.merged_into_id, p.is_test, p.created_at, p.created_by,
  (select count(*)::int from public.user_item i where i.catalog_product_id = p.id and i.deleted_at is null) as item_count,
  coalesce((select jsonb_agg(jsonb_build_object('type', pi.type, 'value', pi.value, 'current', pi.is_current)
                              order by pi.created_at)
              from public.product_identifier pi where pi.product_id = p.id), '[]'::jsonb) as identifiers`;

export async function listDuplicateCandidates(sql: Sql, opts: { status?: string; limit?: number } = {}) {
  return sql`
    select d.id, d.similarity::float8 as similarity, d.reason, d.status, d.created_at, d.reviewed_at,
           (select to_jsonb(x) from (select ${sql.unsafe(PRODUCT_COLS)} from public.catalog_product p
                                       join public.category c on c.id = p.category_id where p.id = d.product_a) x) as a,
           (select to_jsonb(x) from (select ${sql.unsafe(PRODUCT_COLS)} from public.catalog_product p
                                       join public.category c on c.id = p.category_id where p.id = d.product_b) x) as b
      from public.duplicate_candidate d
     where d.status = ${opts.status ?? 'open'}
     order by d.similarity desc, d.created_at limit ${Math.min(opts.limit ?? 100, 500)}`;
}

// ---------------------------------------------------------------------------------------------
// Merge

const QUALITY_ORDER = ['verified', 'external_source', 'user_submitted', 'llm_extracted'];

/**
 * Merge `duplicateId` into `survivorId`. Nothing is deleted: the duplicate stays, marked merged and
 * pointing at the survivor; its identifiers move to the survivor (the old rows are kept, not
 * current); users' items move to the survivor and are matched against recalls again.
 */
export async function mergeProducts(sql: Sql, actor: Actor, survivorId: string, duplicateId: string) {
  if (survivorId === duplicateId) throw new DomainError('validation_failed', 'Choose two different products');
  const moved = await withTx(sql, actor, async (tx) => {
    const rows = await tx<
      {
        id: string;
        status: string;
        brand: string | null;
        manufacturer: string | null;
        data_quality: string;
      }[]
    >`select id, status, brand, manufacturer, data_quality from public.catalog_product
       where id in (${survivorId}, ${duplicateId}) for update`;
    const keep = rows.find((r) => r.id === survivorId);
    const dup = rows.find((r) => r.id === duplicateId);
    if (!keep || !dup) throw new DomainError('not_found', 'Product not found');
    if (keep.status !== 'active' || dup.status !== 'active')
      throw new DomainError('conflict', 'Only active products can be merged');

    const ids = await tx<
      { id: string; type: string; value: string; normalized_value: string; issuer: string }[]
    >`
      update public.product_identifier set is_current = false
       where product_id = ${duplicateId} and is_current returning id, type, value, normalized_value, issuer`;
    for (const i of ids) {
      await tx`
        insert into public.product_identifier (product_id, type, value, normalized_value, issuer)
        select ${survivorId}, ${i.type}, ${i.value}, ${i.normalized_value}, ${i.issuer}
         where not exists (select 1 from public.product_identifier
                            where type = ${i.type} and normalized_value = ${i.normalized_value}
                              and issuer = ${i.issuer} and is_current)`;
    }
    const best = [keep.data_quality, dup.data_quality].sort(
      (a, b) => QUALITY_ORDER.indexOf(a) - QUALITY_ORDER.indexOf(b),
    )[0]!;
    await tx`
      update public.catalog_product k
         set brand = coalesce(k.brand, d.brand), manufacturer = coalesce(k.manufacturer, d.manufacturer),
             attributes = d.attributes || k.attributes, data_quality = ${best}, updated_at = now()
        from public.catalog_product d where k.id = ${survivorId} and d.id = ${duplicateId}`;
    await tx`update public.catalog_product set status = 'merged', merged_into_id = ${survivorId}, updated_at = now()
              where id = ${duplicateId}`;
    // Products merged into the duplicate earlier now point straight at the survivor.
    await tx`update public.catalog_product set merged_into_id = ${survivorId}, updated_at = now()
              where merged_into_id = ${duplicateId}`;
    const items = await tx<{ id: string; household_id: string }[]>`
      update public.user_item set catalog_product_id = ${survivorId}, updated_at = now()
       where catalog_product_id = ${duplicateId} returning id, household_id`;
    await tx`
      update public.duplicate_candidate
         set status = 'merged', reviewed_by = ${actor.id}, reviewed_at = now()
       where status = 'open' and (product_a = ${duplicateId} or product_b = ${duplicateId})`;
    await findDuplicatesFor(tx, survivorId);
    return { items, identifiers: ids.length };
  });
  // The survivor may carry identifiers the moved items did not have: match them again.
  for (const item of moved.items) await matchItem(sql, item, actor);
  return {
    survivor_id: survivorId,
    merged_id: duplicateId,
    items_moved: moved.items.length,
    identifiers_moved: moved.identifiers,
  };
}

export const ResolveDuplicateInput = z.object({
  action: z.enum(['merge_into_a', 'merge_into_b', 'not_duplicate']),
});

export async function resolveDuplicate(sql: Sql, actor: Actor, candidateId: string, raw: unknown) {
  const { action } = ResolveDuplicateInput.parse(raw);
  const [d] = await sql<{ product_a: string; product_b: string; status: string }[]>`
    select product_a, product_b, status from public.duplicate_candidate where id = ${candidateId}`;
  if (!d) throw new DomainError('not_found', 'Candidate not found');
  if (d.status !== 'open') throw new DomainError('conflict', 'This pair was already reviewed');
  if (action === 'not_duplicate') {
    await withTx(
      sql,
      actor,
      (tx) => tx`
      update public.duplicate_candidate set status = 'not_duplicate', reviewed_by = ${actor.id}, reviewed_at = now()
       where id = ${candidateId}`,
    );
    return { status: 'not_duplicate' };
  }
  const [keep, dup] = action === 'merge_into_a' ? [d.product_a, d.product_b] : [d.product_b, d.product_a];
  return mergeProducts(sql, actor, keep, dup);
}

// ---------------------------------------------------------------------------------------------
// Browse and edit

export async function listCatalog(
  sql: Sql,
  opts: { q?: string; quality?: string; status?: string; categoryKey?: string; limit?: number } = {},
) {
  const norm = opts.q ? normText(opts.q) : null;
  const digits = opts.q?.replace(/\D/g, '') ?? '';
  return sql`
    select ${sql.unsafe(PRODUCT_COLS)}
      from public.catalog_product p join public.category c on c.id = p.category_id
     where (${opts.status ?? null}::text is null or p.status = ${opts.status ?? null})
       and (${opts.quality ?? null}::text is null or p.data_quality = ${opts.quality ?? null})
       and (${opts.categoryKey ?? null}::text is null or c.key = ${opts.categoryKey ?? null}
            or c.parent_id = (select id from public.category where key = ${opts.categoryKey ?? null}))
       and (${norm}::text is null
            or (coalesce(p.normalized_brand, '') || ' ' || p.normalized_name) % ${norm}
            or (coalesce(p.normalized_brand, '') || ' ' || p.normalized_name) like '%' || ${norm} || '%'
            or (${digits.length >= 6} and exists (select 1 from public.product_identifier pi
                                                   where pi.product_id = p.id and pi.normalized_value like '%' || ${digits} || '%')))
     order by p.created_at desc limit ${Math.min(opts.limit ?? 100, 500)}`;
}

export async function adminCatalogProduct(sql: Sql, id: string) {
  const [p] = await sql`
    select ${sql.unsafe(PRODUCT_COLS)} from public.catalog_product p join public.category c on c.id = p.category_id
     where p.id = ${id}`;
  if (!p) throw new DomainError('not_found', 'Product not found');
  const mergedFrom =
    await sql`select id, brand, name from public.catalog_product where merged_into_id = ${id}`;
  const candidates = await sql`
    select d.id, d.similarity::float8 as similarity, d.reason, d.status,
           case when d.product_a = ${id} then d.product_b else d.product_a end as other_id
      from public.duplicate_candidate d where ${id} in (d.product_a, d.product_b) order by d.created_at desc`;
  return { ...p, merged_from: mergedFrom, duplicate_candidates: candidates };
}

export const UpdateCatalogProductInput = z
  .object({
    brand: z.string().trim().max(200).nullable(),
    name: z.string().trim().min(1).max(300),
    manufacturer: z.string().trim().max(200).nullable(),
    category_id: z.uuid(),
    data_quality: z.enum(['verified', 'external_source', 'user_submitted', 'llm_extracted']),
    status: z.enum(['active', 'inactive']),
  })
  .partial()
  .strict();

/** Edit a product (never delete: set status inactive). Editing brand or name re-checks duplicates. */
export async function updateCatalogProduct(sql: Sql, actor: Actor, id: string, raw: unknown) {
  const parsed = UpdateCatalogProductInput.safeParse(raw);
  if (!parsed.success)
    throw new DomainError('validation_failed', 'Invalid product', z.flattenError(parsed.error));
  const patch = parsed.data;
  await withTx(sql, actor, async (tx) => {
    const [p] = await tx<
      { status: string }[]
    >`select status from public.catalog_product where id = ${id} for update`;
    if (!p) throw new DomainError('not_found', 'Product not found');
    if (p.status === 'merged')
      throw new DomainError('conflict', 'A merged product cannot be edited; edit the one it was merged into');
    if (Object.keys(patch).length)
      await tx`update public.catalog_product set ${tx(patch as Record<string, unknown>)}, updated_at = now() where id = ${id}`;
    if (
      patch.brand !== undefined ||
      patch.name !== undefined ||
      patch.category_id !== undefined ||
      patch.status === 'active'
    )
      await findDuplicatesFor(tx, id);
  });
  return adminCatalogProduct(sql, id);
}

// ---------------------------------------------------------------------------------------------
// CSV import

/** RFC 4180 CSV: quoted fields, doubled quotes, commas and line breaks inside quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const s = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (quoted) {
      if (ch === '"' && s[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"' && field === '') quoted = true;
    else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += ch;
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((f) => f.trim() !== ''));
}

/** CSV columns and the identifier type each one holds. */
const ID_COLUMNS: Record<string, string> = {
  upc: 'UPC',
  ean: 'EAN',
  gtin: 'GTIN',
  model: 'MODEL',
  ndc: 'NDC',
  sku: 'SKU',
};
const COLUMNS = ['category', 'brand', 'name', 'manufacturer', ...Object.keys(ID_COLUMNS)];

export const CatalogImportInput = z.object({
  csv: z.string().min(1),
  dry_run: z.boolean().default(true),
  data_quality: z.enum(['verified', 'external_source', 'user_submitted']).default('verified'),
  file_name: z.string().max(200).optional(),
});

interface ImportRow {
  line: number;
  outcome: 'created' | 'matched' | 'error';
  product_id?: string;
  label?: string;
  message?: string;
}

class DryRun extends Error {}

/**
 * Import catalogue products from CSV (columns: category, brand, name, manufacturer, upc, ean, gtin,
 * model, ndc, sku). A row whose identifier or brand-and-name is already in the catalogue adds its
 * missing identifiers to that product; otherwise a product is created. Likely duplicates are queued.
 * A dry run does everything and then rolls it back, so the report shows exactly what would happen.
 */
export async function importCatalogCsv(sql: Sql, actor: Actor, raw: unknown) {
  const input = CatalogImportInput.parse(raw);
  const rows = parseCsv(input.csv);
  const header = (rows.shift() ?? []).map((h) => h.trim().toLowerCase());
  const unknown = header.filter((h) => h && !COLUMNS.includes(h));
  if (unknown.length || !header.includes('category') || !header.includes('name'))
    throw new DomainError('validation_failed', 'The first row must name the columns', {
      unknown,
      required: ['category', 'name'],
      allowed: COLUMNS,
    });
  const max = await getSetting<number>(sql, 'catalog.import.max_rows', 5000);
  if (rows.length > max) throw new DomainError('validation_failed', `At most ${max} rows per import`);

  const results: ImportRow[] = [];
  const run = async (tx: TxSql) => {
    const catRows = await tx<
      { id: string; key: string; parent_id: string | null; uses_barcode: boolean | null }[]
    >`
      select id, key, parent_id, uses_barcode from public.category where is_active`;
    const cats = new Map(catRows.map((c) => [c.key, c.id]));
    // Whether a category's products carry a shop barcode: the nearest category that says so decides,
    // as in the app's form.
    const byId = new Map(catRows.map((c) => [c.id, c]));
    const barcodeIn = (id: string): boolean => {
      for (let c = byId.get(id); c; c = c.parent_id ? byId.get(c.parent_id) : undefined)
        if (c.uses_barcode != null) return c.uses_barcode;
      return true;
    };
    const [u] = await tx<{ is_test: boolean }[]>`select is_test from public.app_user where id = ${actor.id}`;
    for (const [i, r] of rows.entries()) {
      const line = i + 2;
      const get = (k: string) => {
        const idx = header.indexOf(k);
        const v = idx >= 0 ? (r[idx] ?? '').trim() : '';
        return v === '' ? null : v;
      };
      const categoryId = cats.get(get('category') ?? '');
      const name = tidyProductText(get('name'));
      if (!categoryId) {
        results.push({ line, outcome: 'error', message: `Unknown category "${get('category') ?? ''}"` });
        continue;
      }
      if (!name) {
        results.push({ line, outcome: 'error', message: 'Name is missing' });
        continue;
      }
      const ids: { type: string; value: string; norm: string }[] = [];
      const bad: string[] = [];
      for (const [col, type] of Object.entries(ID_COLUMNS)) {
        const v = get(col);
        if (!v) continue;
        const norm = normalizeIdentifier(type, v);
        // Barcodes must pass their check digit: a typo would otherwise create a wrong product.
        const barcodeOk = !['UPC', 'EAN', 'GTIN'].includes(type) || isValidGtin(v.replace(/\D/g, ''));
        if (norm && barcodeOk) ids.push({ type, value: v, norm });
        else bad.push(`${col} "${v}"`);
      }
      if (bad.length) {
        results.push({ line, outcome: 'error', message: `Not a valid ${bad.join(', ')}` });
        continue;
      }
      if (!barcodeIn(categoryId) && ids.some((x) => ['UPC', 'EAN', 'GTIN'].includes(x.type))) {
        results.push({
          line,
          outcome: 'error',
          message: `Products in ${get('category')} have no shop barcode`,
        });
        continue;
      }
      const brand = tidyProductText(get('brand'));
      const label = [brand, name].filter(Boolean).join(' ');
      let productId: string | null = null;
      for (const id of ids) {
        productId = await findProductByIdentifier(tx, id.type, id.value);
        if (productId) break;
      }
      if (!productId && !ids.length) {
        const [same] = await tx<{ id: string }[]>`
          select id from public.catalog_product
           where category_id = ${categoryId} and status = 'active' and normalized_name = public.norm_text(${name})
             and normalized_brand is not distinct from public.norm_text(${brand})
           limit 1`;
        productId = same?.id ?? null;
      }
      const outcome = productId ? 'matched' : 'created';
      if (!productId) {
        const [created] = await tx<{ id: string }[]>`
          insert into public.catalog_product (category_id, brand, name, manufacturer, data_quality, source, source_ref,
                                              created_by, is_test)
          values (${categoryId}, ${brand}, ${name}, ${get('manufacturer')}, ${input.data_quality}, 'import',
                  ${input.file_name ?? null}, ${actor.id}, ${!!u?.is_test})
          returning id`;
        productId = created!.id;
      }
      for (const id of ids)
        await tx`
          insert into public.product_identifier (product_id, type, value, normalized_value)
          select ${productId}, ${id.type}, ${id.value}, ${id.norm}
           where not exists (select 1 from public.product_identifier
                              where type = ${id.type} and normalized_value = ${id.norm} and issuer = '' and is_current)`;
      if (outcome === 'created') await findDuplicatesFor(tx, productId);
      else if (ids.length) await closeSettledPairs(tx, productId);
      results.push({ line, outcome, product_id: productId, label });
    }
    if (input.dry_run) throw new DryRun();
  };
  try {
    await withTx(sql, actor, run);
  } catch (e) {
    if (!(e instanceof DryRun)) throw e;
  }
  const count = (o: ImportRow['outcome']) => results.filter((r) => r.outcome === o).length;
  return {
    dry_run: input.dry_run,
    rows: results.length,
    created: count('created'),
    matched: count('matched'),
    errors: results.filter((r) => r.outcome === 'error'),
    results: results.slice(0, 500),
  };
}
