import { buildCategoryForm } from '@mera/config-engine';
import type { Sql, TxSql } from '@mera/db';
import { z } from 'zod';
import { findProductByIdentifier, getProducts, searchCatalog } from './catalog.js';
import { getSetting, loadConfigBundle } from './config.js';
import type { Actor } from './context.js';
import { DomainError } from './errors.js';
import { memberHouseholds } from './items.js';
import {
  DEFAULT_LABEL_KEYWORDS,
  labelValuesForForm,
  readLabelText,
  type LabelFinding,
  type LabelKeywords,
} from './label-read.js';
import { userCan } from './product-lookup.js';
import { readReceiptText } from './receipt-read.js';

/**
 * Label and receipt photos (Phase 3.4). The API reads the photo's text (packages/ocr) or takes text
 * read on the phone, and these functions turn it into form values and receipt lines. Photos are
 * never stored; a receipt's text is kept for `retention.receipt_days`, then only the lines remain.
 */

export interface OcrSettings {
  enabled: boolean;
  languages: string[];
  workers: number;
  max_side_px: number;
  timeout_seconds: number;
  max_image_kb: number;
}

export async function loadOcrSettings(sql: Sql | TxSql): Promise<OcrSettings> {
  return {
    enabled: true,
    languages: ['eng'],
    workers: 1,
    max_side_px: 2400,
    timeout_seconds: 30,
    max_image_kb: 8000,
    ...(await getSetting<Partial<OcrSettings>>(sql, 'ocr', {})),
  };
}

interface ReceiptSettings {
  skip_words: string[];
  total_words: string[];
  max_lines: number;
  match_min: number;
  fields: { date?: string; store?: string; price?: string; quantity?: string };
}

async function userContext(sql: Sql | TxSql, actor: Actor, feature: string) {
  if (actor.type !== 'user' || !actor.id) throw new DomainError('unauthenticated', 'Sign in required');
  const [h] = await memberHouseholds(sql, actor.id);
  if (!h) throw new DomainError('forbidden', 'No household');
  if (!(await userCan(sql, actor.id, feature)))
    throw new DomainError('entitlement_required', 'Your plan does not include this', { feature });
  const [country] = await sql<{ date_format: string; currency: string; default_language: string }[]>`
    select date_format, currency, default_language from public.country_config where code = ${h.country}`;
  return {
    userId: actor.id,
    household: h,
    // "DD/MM/YYYY" countries read 04/05 as 4 May; "MM/DD/YYYY" ones as April 5.
    dayFirst: /^d/i.test(country?.date_format ?? 'MM/DD/YYYY'),
    currency: country?.currency ?? 'USD',
    language: country?.default_language ?? 'en',
  };
}

export const LabelReadInput = z.object({
  text: z.string().max(20_000),
  category_id: z.uuid().optional(),
});

export interface LabelRead {
  findings: LabelFinding[];
  /** Values for the category's form, by field key (only fields the category has). */
  values: Record<string, string>;
  barcode: string | null;
  /** The catalogue product with that barcode, when MERA knows it. */
  product: { id: string; brand: string | null; name: string; category_id: string } | null;
}

/** What a label's text says, fitted to the category's form. Nothing is saved. */
export async function readLabel(sql: Sql, actor: Actor, raw: unknown): Promise<LabelRead> {
  const input = LabelReadInput.parse(raw);
  const ctx = await userContext(sql, actor, 'import.label');
  const all = await getSetting<Record<string, LabelKeywords>>(sql, 'ocr.label_keywords', {});
  const keywords = all[ctx.language] ?? all.en ?? DEFAULT_LABEL_KEYWORDS;
  const findings = readLabelText(input.text, keywords, { dayFirst: ctx.dayFirst });
  let fields: { key: string; type: string | null }[] = [];
  if (input.category_id) {
    const bundle = await loadConfigBundle(sql, ctx.household.country, ctx.language);
    if (!bundle.categories.some((c) => c.id === input.category_id && c.is_active))
      throw new DomainError('validation_failed', 'Unknown or inactive category');
    fields = buildCategoryForm(bundle, input.category_id).fields.map((f) => ({
      key: f.key,
      type: f.attribute.matching_identifier_type ?? null,
    }));
  }
  const { values, barcode } = labelValuesForForm(findings, fields);
  let product: LabelRead['product'] = null;
  if (barcode) {
    const id = await findProductByIdentifier(sql, 'GTIN', barcode);
    const p = id ? (await getProducts(sql, [id])).get(id) : undefined;
    if (p) product = { id: p.id, brand: p.brand, name: p.name, category_id: p.category_id };
  }
  return { findings, values, barcode, product };
}

export const ReceiptImportInput = z.object({ text: z.string().max(50_000) });

export interface ReceiptImportLine {
  n: number;
  text: string;
  name: string;
  quantity: number;
  price: number | null;
  barcode: string | null;
  /** A catalogue product this line most likely is (by barcode, else by a similar name). */
  product: { id: string; brand: string | null; name: string; category_id: string } | null;
  /** Values for the add form: purchase date, store, price and quantity (keys from `import.receipt`). */
  values: Record<string, unknown>;
  /** Set once the person has added this line to My items. */
  item_id: string | null;
}

export interface ReceiptImport {
  id: string;
  kind: 'receipt';
  store: string | null;
  date: string | null;
  total: number | null;
  currency: string;
  lines: ReceiptImportLine[];
  created_at: string;
}

/**
 * Read a receipt's text into lines to pick from, each with a likely catalogue product, and keep
 * them as an import the app comes back to while the person adds the lines one by one.
 */
export async function importReceipt(sql: Sql, actor: Actor, raw: unknown): Promise<ReceiptImport> {
  const input = ReceiptImportInput.parse(raw);
  const ctx = await userContext(sql, actor, 'import.receipt');
  const cfg = await getSetting<ReceiptSettings>(sql, 'import.receipt', {
    skip_words: ['total', 'tax'],
    total_words: ['total'],
    max_lines: 80,
    match_min: 0.5,
    fields: {},
  });
  const read = readReceiptText(input.text, {
    skipWords: cfg.skip_words,
    totalWords: cfg.total_words,
    dayFirst: ctx.dayFirst,
    maxLines: cfg.max_lines,
  });
  if (!read.lines.length)
    throw new DomainError('validation_failed', 'No product lines were found on this receipt', {
      errors: [{ field: 'image', code: 'no_lines', message: 'No product lines found' }],
    });
  const lines: ReceiptImportLine[] = [];
  for (const l of read.lines) {
    let id = l.barcode ? await findProductByIdentifier(sql, 'GTIN', l.barcode) : null;
    if (!id) {
      const [hit] = await searchCatalog(sql, l.name, { limit: 1, minSimilarity: cfg.match_min });
      id = hit?.id ?? null;
    }
    const p = id ? (await getProducts(sql, [id])).get(id) : undefined;
    const values: Record<string, unknown> = {};
    if (cfg.fields.date && read.date) values[cfg.fields.date] = read.date;
    if (cfg.fields.store && read.store) values[cfg.fields.store] = read.store;
    if (cfg.fields.price && l.price !== null)
      values[cfg.fields.price] = {
        value: Math.round((l.price / l.quantity) * 100) / 100,
        unit: ctx.currency,
      };
    if (cfg.fields.quantity && l.quantity > 1) values[cfg.fields.quantity] = l.quantity;
    lines.push({
      ...l,
      product: p ? { id: p.id, brand: p.brand, name: p.name, category_id: p.category_id } : null,
      values,
      item_id: null,
    });
  }
  const days = await getSetting<number>(sql, 'retention.receipt_days', 30);
  const extracted = {
    text: input.text,
    store: read.store,
    date: read.date,
    total: read.total,
    currency: ctx.currency,
    lines,
  };
  const [job] = await sql<{ id: string; created_at: string }[]>`
    insert into public.import_job (household_id, user_id, kind, status, extracted, purge_after)
    values (${ctx.household.id}, ${ctx.userId}, 'receipt', 'ready', ${sql.json(extracted as never)},
            now() + make_interval(days => ${days}))
    returning id, created_at`;
  return {
    id: job!.id,
    kind: 'receipt',
    store: read.store,
    date: read.date,
    total: read.total,
    currency: ctx.currency,
    lines,
    created_at: job!.created_at,
  };
}

/** A receipt import of one of the user's households (without the raw text). */
export async function getImport(sql: Sql, actor: Actor, id: string): Promise<ReceiptImport> {
  if (actor.type !== 'user' || !actor.id) throw new DomainError('unauthenticated', 'Sign in required');
  const households = (await memberHouseholds(sql, actor.id)).map((h) => h.id);
  const [job] = await sql<
    {
      id: string;
      kind: string;
      extracted: Omit<ReceiptImport, 'id' | 'kind' | 'created_at'> | null;
      created_at: string;
    }[]
  >`
    select id, kind, extracted, created_at from public.import_job
     where id = ${id} and household_id in ${sql(households.length ? households : ['00000000-0000-0000-0000-000000000000'])}`;
  if (!job || job.kind !== 'receipt' || !job.extracted)
    throw new DomainError('not_found', 'Import not found');
  const { store, date, total, currency, lines } = job.extracted;
  return { id: job.id, kind: 'receipt', store, date, total, currency, lines, created_at: job.created_at };
}

/** Record that a receipt line became an item (called inside the item's transaction). */
export async function markImportLine(
  tx: TxSql,
  householdId: string,
  ref: { job_id: string; line: number },
  itemId: string,
): Promise<void> {
  const [job] = await tx<{ id: string }[]>`
    update public.import_job
       set extracted = jsonb_set(extracted, ${['lines', String(ref.line), 'item_id']}::text[], to_jsonb(${itemId}::text)),
           updated_at = now()
     where id = ${ref.job_id} and household_id = ${householdId} and kind = 'receipt'
       and jsonb_typeof(extracted -> 'lines' -> ${ref.line}::int) = 'object'
     returning id`;
  if (!job) throw new DomainError('validation_failed', 'That receipt line was not found');
}

/** Clear the raw text of receipts older than their retention (the picked lines stay). */
export async function purgeImports(sql: Sql): Promise<{ purged: number }> {
  const rows = await sql`
    update public.import_job set extracted = extracted - 'text', source_storage_path = null,
                                 purge_after = null, updated_at = now()
     where purge_after is not null and purge_after <= now()
    returning id`;
  return { purged: rows.length };
}
