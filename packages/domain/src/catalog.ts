import type { Sql, TxSql } from '@mera/db';
import {
  identifierFamily,
  normalizeIdentifier,
  normText,
  tidyProductText,
  parseScannedCode,
  type ScannedCode,
} from '@mera/matching';
import { z } from 'zod';
import type { Actor } from './context.js';
import { closeSettledPairs, findDuplicatesFor, qualityBonus } from './catalog-dedupe.js';
import { DomainError } from './errors.js';

/** Identifier types a catalogue product can carry (table product_identifier). */
export const PRODUCT_IDENTIFIER_TYPES = [
  'UPC',
  'EAN',
  'GTIN',
  'SKU',
  'MODEL',
  'MPN',
  'NDC',
  'VIN',
  'ASIN',
  'ISBN',
  'OTHER',
] as const;

export const IdentifierInput = z.object({
  type: z.enum(PRODUCT_IDENTIFIER_TYPES),
  value: z.string().trim().min(1).max(100),
});

/** A product's fields without the name check (a category may build the name from fields). */
export const ProductFields = z.object({
  catalog_product_id: z.uuid().optional(),
  brand: z.string().trim().max(200).nullish(),
  name: z.string().trim().min(1).max(300).optional(),
  identifiers: z.array(IdentifierInput).max(10).optional(),
  /** The outside database the details came from (a `catalog.lookup` provider key), if any. */
  source: z.string().max(60).optional(),
});
export const ProductInput = ProductFields.refine((p) => p.catalog_product_id || p.name, {
  message: 'Choose a catalogue product or enter its name',
});
export type ProductInput = z.infer<typeof ProductInput>;

export interface CatalogProduct {
  id: string;
  category_id: string;
  brand: string | null;
  name: string;
  data_quality: string;
  identifiers: { type: string; value: string; normalized_value: string }[];
}

/** Types in the same identifier family as `type` (UPC, EAN and GTIN all compare as GTIN-14). */
function familyTypes(type: string): string[] {
  const fam = identifierFamily(type);
  return PRODUCT_IDENTIFIER_TYPES.filter((t) => identifierFamily(t) === fam);
}

/** Find a product by an identifier (following merges). */
export async function findProductByIdentifier(
  sql: Sql | TxSql,
  type: string,
  value: string,
): Promise<string | null> {
  const norm = normalizeIdentifier(type, value);
  if (!norm) return null;
  const [r] = await sql<{ id: string }[]>`
    select coalesce(p.merged_into_id, p.id) as id
      from public.product_identifier pi join public.catalog_product p on p.id = pi.product_id
     where pi.normalized_value = ${norm} and pi.type in ${sql(familyTypes(type))} and pi.is_current
     order by p.data_quality = 'verified' desc, p.created_at limit 1`;
  return r?.id ?? null;
}

async function addIdentifiers(
  tx: TxSql,
  productId: string,
  ids: z.infer<typeof IdentifierInput>[],
): Promise<void> {
  for (const id of ids) {
    const norm = normalizeIdentifier(id.type, id.value);
    if (!norm) continue;
    await tx`
      insert into public.product_identifier (product_id, type, value, normalized_value)
      select ${productId}, ${id.type}, ${id.value}, ${norm}
       where not exists (select 1 from public.product_identifier
                          where product_id = ${productId} and type = ${id.type} and normalized_value = ${norm})`;
  }
  if (ids.length) await closeSettledPairs(tx, productId);
}

/**
 * The catalogue product for a new item: the one chosen, or the one with a matching identifier, or
 * the one with the same brand and name in the category, or a new user-submitted product. A
 * product found through any route gains the identifiers the user entered.
 */
export async function resolveProduct(
  tx: TxSql,
  actor: Actor,
  categoryId: string,
  input: ProductInput,
  country: string,
): Promise<string> {
  const ids = input.identifiers ?? [];
  // One way of writing names in the catalogue (see tidyProductText).
  input = { ...input, brand: tidyProductText(input.brand), name: tidyProductText(input.name) ?? input.name };
  if (input.catalog_product_id) {
    const [p] = await tx<{ id: string }[]>`
      select coalesce(merged_into_id, id) as id from public.catalog_product where id = ${input.catalog_product_id}`;
    if (!p) throw new DomainError('not_found', 'Catalogue product not found');
    await addIdentifiers(tx, p.id, ids);
    return p.id;
  }
  for (const id of ids) {
    const found = await findProductByIdentifier(tx, id.type, id.value);
    if (found) {
      await addIdentifiers(tx, found, ids);
      return found;
    }
  }
  // Same brand and name is the same product only when there is no barcode to tell them apart:
  // a 16 oz and a 40 oz jar share a name but have different barcodes.
  const brand = normText(input.brand ?? null);
  const name = normText(input.name!);
  const [same] = ids.length
    ? []
    : await tx<{ id: string }[]>`
    select id from public.catalog_product
     where category_id = ${categoryId} and status = 'active'
       and normalized_name = ${name} and normalized_brand is not distinct from ${brand}
     order by created_at limit 1`;
  if (same) {
    await addIdentifiers(tx, same.id, ids);
    return same.id;
  }
  // Details from an outside database count as such only if that database really answered for this code.
  const [fromSource] =
    input.source && ids.length
      ? await tx<{ code: string }[]>`
          select code from public.product_lookup
           where provider = ${input.source} and found and code = any(${ids.map((i) => i.value)}) limit 1`
      : [];
  const quality = fromSource ? 'external_source' : 'user_submitted';
  const [created] = await tx<{ id: string }[]>`
    insert into public.catalog_product (category_id, brand, name, country, data_quality, source, source_ref,
                                        created_by, is_test)
    values (${categoryId}, ${input.brand ?? null}, ${input.name!}, ${country}, ${quality},
            ${fromSource ? input.source! : 'user'}, ${fromSource?.code ?? null}, ${actor.id},
            coalesce((select is_test from public.app_user where id = ${actor.id}), false))
    returning id`;
  await addIdentifiers(tx, created!.id, ids);
  // Queue likely duplicates for the console (never merged automatically).
  await findDuplicatesFor(tx, created!.id);
  return created!.id;
}

export async function getProducts(sql: Sql | TxSql, ids: string[]): Promise<Map<string, CatalogProduct>> {
  if (!ids.length) return new Map();
  const rows = await sql<CatalogProduct[]>`
    select p.id, p.category_id, p.brand, p.name, p.data_quality,
           coalesce((select json_agg(json_build_object('type', i.type, 'value', i.value, 'normalized_value', i.normalized_value)
                                     order by i.created_at)
                       from public.product_identifier i where i.product_id = p.id and i.is_current), '[]'::json) as identifiers
      from public.catalog_product p where p.id in ${sql(ids)}`;
  return new Map(rows.map((r) => [r.id, r]));
}

/**
 * Search the catalogue: an identifier finds its product directly; otherwise brand and name are
 * compared after normalization (case, spacing and punctuation ignored) with trigram similarity,
 * so "PEANUT butter", "peanut-butter" and "peanut buter" find the same product.
 */
export async function searchCatalog(
  sql: Sql,
  q: string,
  opts: { categoryId?: string; limit?: number; minSimilarity?: number } = {},
): Promise<(CatalogProduct & { score: number })[]> {
  const limit = Math.min(opts.limit ?? 20, 50);
  const digits = q.replace(/\D/g, '');
  const hits: string[] = [];
  if (digits.length >= 8) {
    for (const type of ['GTIN', 'NDC'] as const) {
      const id = await findProductByIdentifier(sql, type, q);
      if (id) hits.push(id);
    }
  }
  const norm = normText(q);
  const rows = norm
    ? await sql<{ id: string; score: number }[]>`
        select id, greatest(similarity(coalesce(normalized_brand, '') || ' ' || normalized_name, ${norm}),
                            word_similarity(${norm}, coalesce(normalized_brand, '') || ' ' || normalized_name)) as score
          from public.catalog_product
         where status = 'active'
           and (${opts.categoryId ?? null}::uuid is null or category_id = ${opts.categoryId ?? null})
           and ((coalesce(normalized_brand, '') || ' ' || normalized_name) % ${norm}
                or ${norm} <% (coalesce(normalized_brand, '') || ' ' || normalized_name))
         order by score desc limit ${limit}`
    : [];
  const min = opts.minSimilarity ?? 0.3;
  const scored = new Map<string, number>(hits.map((id) => [id, 1]));
  for (const r of rows) if (r.score >= min && !scored.has(r.id)) scored.set(r.id, Number(r.score));
  const products = await getProducts(sql, [...scored.keys()]);
  // Verified products first among similar matches (setting catalog.quality_rank).
  const bonus = await qualityBonus(sql);
  return [...scored.entries()]
    .map(([id, score]) => ({ ...products.get(id)!, score }))
    .filter((p) => p.id)
    .map((p) => ({ ...p, rank: p.score + (bonus[p.data_quality] ?? 0) }))
    .sort((a, b) => b.rank - a.rank)
    .slice(0, limit)
    .map(({ rank: _rank, ...p }) => p);
}

/** A scanned or typed code, what it says, and the catalogue product it belongs to (if known). */
export interface CodeLookup {
  scan: ScannedCode;
  product: CatalogProduct | null;
  /** Identifiers to save with a new product when none was found. */
  identifiers: { type: string; value: string }[];
  /** From an outside database when MERA does not know the code (see product-lookup). */
  suggestion?: unknown;
  /** 'not_entitled' when the user's plan does not include outside lookups. */
  external?: 'asked' | 'not_entitled' | 'skipped';
}

/**
 * Look up a code from the camera or typed in: a barcode, a GS1 DataMatrix / QR (GTIN plus lot,
 * expiry and serial), or a US drug code. MERA's own catalogue first; outside databases come later.
 */
export async function lookupCode(sql: Sql | TxSql, code: string, symbology?: string): Promise<CodeLookup> {
  const scan = parseScannedCode(code, symbology);
  const identifiers: { type: string; value: string }[] = [];
  if (scan.barcode)
    identifiers.push({ type: scan.barcode.length === 13 ? 'EAN' : 'UPC', value: scan.barcode });
  else if (scan.gtin) identifiers.push({ type: 'GTIN', value: scan.gtin });
  if (scan.ndc) identifiers.push({ type: 'NDC', value: scan.ndc });
  if (scan.vin) identifiers.push({ type: 'VIN', value: scan.vin });
  let productId: string | null = null;
  for (const id of identifiers) {
    productId = await findProductByIdentifier(sql, id.type, id.value);
    if (productId) break;
  }
  const product = productId ? ((await getProducts(sql, [productId])).get(productId) ?? null) : null;
  return { scan, product, identifiers };
}
