import type { Sql, TxSql } from '@mera/db';
import { normalizeIdentifier } from '@mera/matching';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { DomainError } from './errors.js';

const LotSpecSchema = z.object({
  appliesTo: z.enum(['lot', 'serial', 'model']).default('lot'),
  kind: z.enum(['exact', 'list', 'prefix', 'numeric_range', 'pattern', 'all']),
  values: z.array(z.string()).optional(),
  rangePrefix: z.string().nullish(),
  rangeStart: z.number().nullish(),
  rangeEnd: z.number().nullish(),
  pattern: z.string().nullish(),
  rawText: z.string().nullish(),
});

const DateSpecSchema = z.object({
  dateType: z.enum(['expiry', 'best_before', 'manufactured', 'sold', 'any']),
  from: z.iso.date().nullable(),
  to: z.iso.date().nullable(),
  rawText: z.string().nullish(),
});

/**
 * The one recall format every source adapter, the manufacturer API and the test simulator produce.
 * Identifiers are raw; they are normalized on the way in.
 */
export const NormalizedRecall = z.object({
  sourceReference: z.string().min(1).max(200),
  title: z.string().min(1).max(1000),
  description: z.string().max(20000).nullish(),
  hazard: z.string().max(5000).nullish(),
  remedy: z.string().max(5000).nullish(),
  severity: z
    .enum(['class_i', 'class_ii', 'class_iii', 'high', 'medium', 'low', 'unknown'])
    .default('unknown'),
  severityRaw: z.string().max(200).nullish(),
  status: z.enum(['ongoing', 'completed', 'terminated', 'withdrawn']).default('ongoing'),
  officialUrl: z.url().nullish(),
  publishedAt: z.iso.datetime({ offset: true }).or(z.iso.date()).nullish(),
  countries: z.array(z.string().length(2)).min(1),
  categoryKeys: z.array(z.string()).default([]),
  language: z.string().default('en'),
  products: z
    .array(
      z.object({
        brand: z.string().max(300).nullish(),
        name: z.string().max(1000).nullish(),
        description: z.string().max(5000).nullish(),
        categoryKey: z.string().nullish(),
        identifiers: z.array(z.object({ type: z.string().min(1), value: z.string().min(1) })).default([]),
        lotSpecs: z.array(LotSpecSchema).default([]),
        dateSpecs: z.array(DateSpecSchema).default([]),
      }),
    )
    .min(1),
});
export type NormalizedRecall = z.input<typeof NormalizedRecall>;
type ParsedRecall = z.output<typeof NormalizedRecall>;

export interface SourceRow {
  id: string;
  key: string;
  adapter_key: string;
  name: string;
  countries: string[];
  category_keys: string[] | null;
  trust_level: string;
  is_enabled: boolean;
  processing_mode: string;
  config: Record<string, unknown>;
  is_test: boolean;
  expected_max_quiet_hours: number;
  last_success_at: Date | null;
  consecutive_errors: number;
}

export async function getSource(sql: Sql | TxSql, keyOrId: string): Promise<SourceRow> {
  const [s] = await sql<SourceRow[]>`
    select id, key, adapter_key, name, countries, category_keys, trust_level, is_enabled, processing_mode, config,
           is_test, expected_max_quiet_hours, last_success_at, consecutive_errors
      from public.recall_source where key = ${keyOrId} or id::text = ${keyOrId}`;
  if (!s) throw new DomainError('not_found', `Recall source ${keyOrId} not found`);
  return s;
}

export function contentHash(payload: unknown): string {
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

/** Store a source record exactly as received. Returns null when the same content was stored before. */
export async function storeRawRecord(
  tx: TxSql,
  source: SourceRow,
  record: { id: string; payload: unknown },
  via: 'poll' | 'push' | 'api' | 'replay' | 'simulate',
  runId: string | null,
): Promise<string | null> {
  const [r] = await tx<{ id: string }[]>`
    insert into public.raw_recall_record (source_id, source_record_id, content_hash, payload, received_via, run_id)
    values (${source.id}, ${record.id}, ${contentHash(record.payload)}, ${tx.json(record.payload as never)}, ${via}, ${runId})
    on conflict (source_id, source_record_id, content_hash) do nothing returning id`;
  return r?.id ?? null;
}

export interface UpsertResult {
  recallId: string;
  outcome: 'new' | 'updated' | 'unchanged';
  revision: number;
}

/** What makes two versions of a recall materially different (and worth a new alert). */
function materialHash(r: ParsedRecall): string {
  return contentHash({
    title: r.title,
    status: r.status,
    severity: r.severity,
    products: r.products.map((p) => ({
      b: p.brand,
      n: p.name,
      i: p.identifiers,
      l: p.lotSpecs,
      d: p.dateSpecs,
    })),
  });
}

/**
 * Save a normalized recall: insert it, or update it in place with a new revision when its products,
 * lots, dates, status or severity changed. Identifiers are stored normalized (UPC/EAN/GTIN as GTIN-14).
 */
export async function upsertRecall(
  tx: TxSql,
  source: SourceRow,
  raw: unknown,
  opts: { rawRecordId?: string | null; traceId?: string; fetchedAt?: Date } = {},
): Promise<UpsertResult> {
  const parsed = NormalizedRecall.safeParse(raw);
  if (!parsed.success)
    throw new DomainError('validation_failed', 'Invalid recall', z.flattenError(parsed.error));
  const r = parsed.data;
  const cats = r.categoryKeys.length
    ? (await tx<{ id: string }[]>`select id from public.category where key in ${tx(r.categoryKeys)}`).map(
        (c) => c.id,
      )
    : [];
  const hash = materialHash(r);
  const [existing] = await tx<{ id: string; revision: number; material_hash: string | null }[]>`
    select id, revision, material_hash
      from public.recall where source_id = ${source.id} and source_reference = ${r.sourceReference} for update`;
  const fields = {
    countries: r.countries,
    category_ids: cats,
    title: r.title,
    description: r.description ?? null,
    hazard: r.hazard ?? null,
    remedy: r.remedy ?? null,
    language: r.language,
    severity: r.severity,
    severity_raw: r.severityRaw ?? null,
    status: r.status,
    trust_level: source.trust_level,
    official_url: r.officialUrl ?? null,
    published_at: r.publishedAt ? new Date(r.publishedAt) : null,
    raw_record_id: opts.rawRecordId ?? null,
    trace_id: opts.traceId ?? null,
    is_test: source.is_test,
  };
  let recallId: string;
  let revision: number;
  let outcome: UpsertResult['outcome'];
  if (!existing) {
    const [created] = await tx<{ id: string }[]>`
      insert into public.recall ${tx({
        ...fields,
        source_id: source.id,
        source_reference: r.sourceReference,
        fetched_at: opts.fetchedAt ?? new Date(),
        normalized_at: new Date(),
        material_hash: hash,
      })} returning id`;
    recallId = created!.id;
    revision = 1;
    outcome = 'new';
  } else if (existing.material_hash === hash) {
    await tx`update public.recall set ${tx({ ...fields, normalized_at: new Date() })} where id = ${existing.id}`;
    return { recallId: existing.id, outcome: 'unchanged', revision: existing.revision };
  } else {
    revision = existing.revision + 1;
    recallId = existing.id;
    outcome = 'updated';
    await tx`update public.recall set ${tx({ ...fields, revision, material_hash: hash, normalized_at: new Date() })}
             where id = ${existing.id}`;
  }

  for (const p of r.products) {
    const categoryId = p.categoryKey
      ? ((await tx<{ id: string }[]>`select id from public.category where key = ${p.categoryKey}`)[0]?.id ??
        null)
      : null;
    const [rp] = await tx<{ id: string }[]>`
      insert into public.recall_product (recall_id, brand, product_name, description, category_id, revision)
      values (${recallId}, ${p.brand ?? null}, ${p.name ?? null}, ${p.description ?? null}, ${categoryId}, ${revision})
      returning id`;
    for (const id of p.identifiers) {
      const norm = normalizeIdentifier(id.type, id.value);
      if (!norm) continue;
      await tx`insert into public.recall_product_identifier (recall_product_id, type, value, normalized_value)
               values (${rp!.id}, ${id.type.toUpperCase()}, ${id.value}, ${norm}) on conflict do nothing`;
    }
    for (const s of p.lotSpecs) {
      await tx`insert into public.recall_lot_spec (recall_product_id, applies_to, kind, "values", range_prefix, range_start, range_end, pattern, raw_text)
               values (${rp!.id}, ${s.appliesTo}, ${s.kind}, ${s.values ?? null}, ${s.rangePrefix ?? null},
                       ${s.rangeStart ?? null}, ${s.rangeEnd ?? null}, ${s.pattern ?? null}, ${s.rawText ?? null})`;
    }
    for (const d of p.dateSpecs) {
      await tx`insert into public.recall_date_spec (recall_product_id, date_type, date_from, date_to, raw_text)
               values (${rp!.id}, ${d.dateType}, ${d.from}, ${d.to}, ${d.rawText ?? null})`;
    }
  }
  return { recallId, outcome, revision };
}

export interface RecallProductData {
  id: string;
  recall_id: string;
  brand: string | null;
  product_name: string | null;
  identifiers: { type: string; value: string; normalized_value: string }[];
  lot_specs: {
    applies_to: 'lot' | 'serial' | 'model';
    kind: 'exact' | 'list' | 'prefix' | 'numeric_range' | 'pattern' | 'all';
    values: string[] | null;
    range_prefix: string | null;
    range_start: string | null;
    range_end: string | null;
    pattern: string | null;
  }[];
  date_specs: {
    date_type: 'expiry' | 'best_before' | 'manufactured' | 'sold' | 'any';
    date_from: string | null;
    date_to: string | null;
  }[];
}

/** The current product list (latest revision) of some recalls, with identifiers and specs. */
export async function recallProducts(sql: Sql | TxSql, recallIds: string[]): Promise<RecallProductData[]> {
  if (!recallIds.length) return [];
  return sql<RecallProductData[]>`
    select rp.id, rp.recall_id, rp.brand, rp.product_name,
           coalesce((select json_agg(json_build_object('type', i.type, 'value', i.value, 'normalized_value', i.normalized_value))
                       from public.recall_product_identifier i where i.recall_product_id = rp.id), '[]') as identifiers,
           coalesce((select json_agg(json_build_object('applies_to', l.applies_to, 'kind', l.kind, 'values', l."values",
                                                       'range_prefix', l.range_prefix, 'range_start', l.range_start,
                                                       'range_end', l.range_end, 'pattern', l.pattern))
                       from public.recall_lot_spec l where l.recall_product_id = rp.id), '[]') as lot_specs,
           coalesce((select json_agg(json_build_object('date_type', d.date_type, 'date_from', d.date_from, 'date_to', d.date_to))
                       from public.recall_date_spec d where d.recall_product_id = rp.id), '[]') as date_specs
      from public.recall_product rp join public.recall r on r.id = rp.recall_id
     where rp.recall_id in ${sql(recallIds)} and rp.revision = r.revision
     order by rp.created_at`;
}

export interface RecallSummary {
  id: string;
  source_key: string;
  source_name: string;
  source_reference: string;
  revision: number;
  title: string;
  hazard: string | null;
  remedy: string | null;
  severity: string;
  status: string;
  trust_level: string;
  official_url: string | null;
  published_at: string | null;
  fetched_at: string;
  normalized_at: string | null;
  first_matched_at: string | null;
  first_notified_at: string | null;
  is_test: boolean;
  match_counts: Record<string, number>;
}

export async function listRecalls(
  sql: Sql,
  opts: { q?: string; sourceKey?: string; limit?: number; before?: string } = {},
): Promise<RecallSummary[]> {
  const limit = Math.min(opts.limit ?? 50, 200);
  return sql<RecallSummary[]>`
    select r.id, s.key as source_key, s.name as source_name, r.source_reference, r.revision, r.title, r.hazard, r.remedy,
           r.severity, r.status, r.trust_level, r.official_url, r.published_at, r.fetched_at, r.normalized_at,
           r.first_matched_at, r.first_notified_at, r.is_test,
           coalesce((select json_object_agg(level, n) from (select match_level as level, count(*)::int as n
                       from public.recall_match m where m.recall_id = r.id group by match_level) x), '{}') as match_counts
      from public.recall r join public.recall_source s on s.id = r.source_id
     where (${opts.sourceKey ?? null}::text is null or s.key = ${opts.sourceKey ?? null})
       and (${opts.q ?? null}::text is null or r.title ilike ${'%' + (opts.q ?? '') + '%'} or r.source_reference = ${opts.q ?? ''})
       and (${opts.before ?? null}::timestamptz is null or r.fetched_at < ${opts.before ?? null})
     order by r.fetched_at desc limit ${limit}`;
}

export async function getRecall(sql: Sql, id: string) {
  const [r] = await sql<(RecallSummary & { description: string | null; countries: string[] })[]>`
    select r.id, s.key as source_key, s.name as source_name, r.source_reference, r.revision, r.title, r.description,
           r.hazard, r.remedy, r.severity, r.status, r.trust_level, r.official_url, r.published_at, r.fetched_at,
           r.normalized_at, r.first_matched_at, r.first_notified_at, r.is_test, r.countries
      from public.recall r join public.recall_source s on s.id = r.source_id where r.id = ${id}`;
  if (!r) throw new DomainError('not_found', 'Recall not found');
  const products = await recallProducts(sql, [id]);
  return { ...r, products };
}

/**
 * "Add from a recall page": find a known recall from a pasted link (or a source reference), so the
 * app can offer its products to add. Links are compared without protocol, "www." or a trailing slash.
 */
export async function findRecallByLink(sql: Sql, link: string) {
  const key = link
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .replace(/[#?].*$/, '')
    .replace(/\/+$/, '');
  if (!key) throw new DomainError('validation_failed', 'Paste a recall link');
  const [r] = await sql<{ id: string }[]>`
    select id from public.recall
     where regexp_replace(regexp_replace(regexp_replace(lower(official_url), '^https?://', ''), '^www\.', ''), '[#?].*$|/+$', '', 'g') = ${key}
        or lower(source_reference) = ${link.trim().toLowerCase()}
     order by fetched_at desc limit 1`;
  if (!r)
    throw new DomainError(
      'not_found',
      'We do not know this recall yet. It may arrive with the next recall check.',
    );
  // Record first, show second: only what is needed to pick the product. The recall itself
  // (hazard, advice, lots) is shown on the item's page once the product is in My items.
  const products = await recallProducts(sql, [r.id]);
  return {
    recall_id: r.id,
    products: products.map((p) => ({
      brand: p.brand,
      product_name: p.product_name,
      identifiers: p.identifiers,
    })),
  };
}

/** A recall for an app user: only one matched to an item in one of their households. */
export async function getRecallForUser(sql: Sql, userId: string, id: string) {
  const [m] = await sql`select 1 from public.recall_match rm
    join public.household_member hm on hm.household_id = rm.household_id
   where rm.recall_id = ${id} and hm.user_id = ${userId} limit 1`;
  if (!m) throw new DomainError('not_found', 'Recall not found');
  return getRecall(sql, id);
}
