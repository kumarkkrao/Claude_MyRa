import { buildCategoryForm } from '@mera/config-engine';
import type { Sql, TxSql } from '@mera/db';
import { z } from 'zod';
import { parseScannedCode } from '@mera/matching';
import { findProductByIdentifier, getProducts, searchCatalog } from './catalog.js';
import { getSetting, loadConfigBundle } from './config.js';
import type { MediaStore, StoredPhoto } from '@mera/media';
import type { Actor } from './context.js';
import { deleteMediaFile, linkPhoto, saveMediaFile } from './media.js';
import { DomainError } from './errors.js';
import { memberHouseholds } from './items.js';
import {
  codeFindings,
  DEFAULT_LABEL_KEYWORDS,
  guessProductText,
  labelValuesForForm,
  readLabelText,
  type LabelFinding,
  type LabelKeywords,
} from './label-read.js';
import { lookupCodeForUser, userCan, type FetchFn } from './product-lookup.js';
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

export async function userContext(sql: Sql | TxSql, actor: Actor, feature: string) {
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
  /** Barcodes and GS1 codes decoded from the photo. */
  codes: z
    .array(z.object({ format: z.string(), text: z.string().max(2000) }))
    .max(10)
    .optional(),
  /** The photo's text lines with their print height (for the brand and name guess). */
  lines: z
    .array(z.object({ text: z.string().max(500), height: z.number() }))
    .max(300)
    .optional(),
});

type ProductRef = { id: string; brand: string | null; name: string; category_id: string };

export interface LabelRead {
  findings: LabelFinding[];
  /** Values for the category's form, by field key (only fields the category has). */
  values: Record<string, unknown>;
  barcode: string | null;
  /** The catalogue product with that barcode, when MERA knows it. */
  product: ProductRef | null;
  /** From an outside database (barcode or VIN), when MERA does not know the product. */
  suggestion: { provider_name: string; brand: string | null; name: string; size: string | null } | null;
  /** The biggest print on the pack, when no code gave the product. */
  guess: { brand: string | null; name: string } | null;
}

/**
 * Everything a photo of a pack says, fitted to the category's form: codes decoded from the image
 * (barcode, GS1 DataMatrix with lot and dates, VIN), the printed lot, dates, serial and model, and
 * the product (by barcode from MERA or an outside database, else a guess from the biggest print).
 * Nothing is saved. Each photo of a different side adds what the others missed.
 */
export async function readLabel(
  sql: Sql,
  actor: Actor,
  raw: unknown,
  opts: { fetchFn?: FetchFn } = {},
): Promise<LabelRead> {
  const input = LabelReadInput.parse(raw);
  const ctx = await userContext(sql, actor, 'import.label');
  const all = await getSetting<Record<string, LabelKeywords>>(sql, 'ocr.label_keywords', {});
  const keywords = all[ctx.language] ?? all.en ?? DEFAULT_LABEL_KEYWORDS;
  const scans = (input.codes ?? []).map((c) => ({ c, scan: parseScannedCode(c.text, c.format) }));
  const findings = [
    ...scans.flatMap(({ c, scan }) => codeFindings(scan, c.format)),
    ...readLabelText(input.text, keywords, { dayFirst: ctx.dayFirst }),
  ];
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
  const fitted = labelValuesForForm(findings, fields);
  const values: Record<string, unknown> = { ...fitted.values };
  let product: ProductRef | null = null;
  let suggestion: LabelRead['suggestion'] = null;
  // The product: by barcode (or VIN, which also gives make, model and year), MERA first.
  const code = fitted.barcode ?? findings.find((f) => f.type === 'VIN')?.value ?? null;
  if (code) {
    const r = await lookupCodeForUser(sql, ctx.userId, code, undefined, opts);
    if (r.product)
      product = {
        id: r.product.id,
        brand: r.product.brand,
        name: r.product.name,
        category_id: r.product.category_id,
      };
    const s = r.suggestion as
      | {
          provider_name: string;
          brand: string | null;
          name: string;
          size: string | null;
          values?: Record<string, unknown>;
        }
      | null
      | undefined;
    if (s) {
      suggestion = { provider_name: s.provider_name, brand: s.brand, name: s.name, size: s.size };
      for (const [k, v] of Object.entries(s.values ?? {}))
        if (fields.some((f) => f.key === k) && values[k] === undefined) values[k] = v;
    }
  }
  const guess =
    !product && !suggestion && input.lines?.length ? guessProductText(input.lines, keywords) : null;
  return { findings, values, barcode: fitted.barcode, product, suggestion, guess };
}

export const ReceiptImportInput = z.object({ text: z.string().max(50_000) });

/** A receipt photo to keep with the products added from it (already processed for storage). */
export interface KeptReceipt {
  store: MediaStore;
  photo: StoredPhoto;
}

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
  /** receipt: a receipt photo; email: an order email (forwarded or pasted). */
  kind: 'receipt' | 'email';
  store: string | null;
  date: string | null;
  total: number | null;
  currency: string;
  lines: ReceiptImportLine[];
  created_at: string;
  /** The kept receipt photo (each item added from it gets it too), or null. */
  media_id: string | null;
  /** Order emails: the shop's order number and the email's subject. */
  order_number?: string | null;
  subject?: string | null;
}

/** Settings shared by receipt and order-email imports. */
export interface ImportLineSettings {
  match_min: number;
  fields: { date?: string; store?: string; price?: string; quantity?: string };
}

/**
 * Lines read from a receipt or an order email, each with the catalogue product it most likely is
 * (by barcode, else by a similar name) and the add form's values (date, shop, unit price, quantity).
 */
export async function importLines(
  sql: Sql,
  cfg: ImportLineSettings,
  read: {
    date: string | null;
    store: string | null;
    currency: string;
    lines: {
      n: number;
      text: string;
      name: string;
      quantity: number;
      price: number | null;
      barcode: string | null;
      brand?: string | null;
    }[];
  },
): Promise<ReceiptImportLine[]> {
  const lines: ReceiptImportLine[] = [];
  for (const l of read.lines) {
    let id = l.barcode ? await findProductByIdentifier(sql, 'GTIN', l.barcode) : null;
    if (!id) {
      const q =
        l.brand && !l.name.toLowerCase().startsWith(l.brand.toLowerCase()) ? `${l.brand} ${l.name}` : l.name;
      const [hit] = await searchCatalog(sql, q, { limit: 1, minSimilarity: cfg.match_min });
      id = hit?.id ?? null;
    }
    const p = id ? (await getProducts(sql, [id])).get(id) : undefined;
    const values: Record<string, unknown> = {};
    if (cfg.fields.date && read.date) values[cfg.fields.date] = read.date;
    if (cfg.fields.store && read.store) values[cfg.fields.store] = read.store;
    if (cfg.fields.price && l.price !== null)
      values[cfg.fields.price] = {
        value: Math.round((l.price / l.quantity) * 100) / 100,
        unit: read.currency,
      };
    if (cfg.fields.quantity && l.quantity > 1) values[cfg.fields.quantity] = l.quantity;
    lines.push({
      n: l.n,
      text: l.text,
      name: l.name,
      quantity: l.quantity,
      price: l.price,
      barcode: l.barcode,
      product: p ? { id: p.id, brand: p.brand, name: p.name, category_id: p.category_id } : null,
      values,
      item_id: null,
    });
  }
  return lines;
}

/**
 * Read a receipt's text into lines to pick from, each with a likely catalogue product, and keep
 * them as an import the app comes back to while the person adds the lines one by one.
 */
export async function importReceipt(
  sql: Sql,
  actor: Actor,
  raw: unknown,
  keep?: KeptReceipt,
): Promise<ReceiptImport> {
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
  const lines = await importLines(sql, cfg, {
    date: read.date,
    store: read.store,
    currency: ctx.currency,
    lines: read.lines,
  });
  const days = await getSetting<number>(sql, 'retention.receipt_days', 30);
  const extracted = {
    text: input.text,
    store: read.store,
    date: read.date,
    total: read.total,
    currency: ctx.currency,
    lines,
  };
  const mediaId = keep
    ? await saveMediaFile(
        sql,
        keep.store,
        { householdId: ctx.household.id, userId: ctx.userId },
        'receipt',
        keep.photo,
      )
    : null;
  const [job] = await sql<{ id: string; created_at: string }[]>`
    insert into public.import_job (household_id, user_id, kind, status, extracted, purge_after, media_id)
    values (${ctx.household.id}, ${ctx.userId}, 'receipt', 'ready', ${sql.json(extracted as never)},
            now() + make_interval(days => ${days}), ${mediaId})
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
    media_id: mediaId,
  };
}

/** A receipt or order-email import of one of the user's households (without the raw text). */
export async function getImport(sql: Sql, actor: Actor, id: string): Promise<ReceiptImport> {
  if (actor.type !== 'user' || !actor.id) throw new DomainError('unauthenticated', 'Sign in required');
  const households = (await memberHouseholds(sql, actor.id)).map((h) => h.id);
  if (!households.length) throw new DomainError('not_found', 'Import not found');
  const [job] = await sql<
    {
      id: string;
      kind: string;
      extracted: Omit<ReceiptImport, 'id' | 'kind' | 'created_at' | 'media_id'> | null;
      created_at: string;
      media_id: string | null;
    }[]
  >`
    select j.id, j.kind, j.extracted, j.created_at,
           (select m.id from public.media_file m where m.id = j.media_id and m.deleted_at is null) as media_id
      from public.import_job j where j.id = ${id} and j.household_id in ${sql(households)}`;
  if (!job || !IMPORT_KINDS[job.kind] || !job.extracted)
    throw new DomainError('not_found', 'Import not found');
  const { store, date, total, currency, lines, order_number, subject } = job.extracted;
  return {
    id: job.id,
    kind: IMPORT_KINDS[job.kind]!,
    ...(job.kind === 'email_forward' && { order_number: order_number ?? null, subject: subject ?? null }),
    store,
    date,
    total,
    currency,
    lines,
    created_at: job.created_at,
    media_id: job.media_id,
  };
}

/** Import kinds people add lines from, as stored → as shown. */
const IMPORT_KINDS: Record<string, 'receipt' | 'email'> = { receipt: 'receipt', email_forward: 'email' };

/** Record that a receipt or order-email line became an item (called inside the item's transaction). */
export async function markImportLine(
  tx: TxSql,
  householdId: string,
  userId: string,
  ref: { job_id: string; line: number },
  itemId: string,
): Promise<void> {
  const [job] = await tx<{ id: string; media_id: string | null }[]>`
    update public.import_job
       set extracted = jsonb_set(extracted, ${['lines', String(ref.line), 'item_id']}::text[], to_jsonb(${itemId}::text)),
           updated_at = now()
     where id = ${ref.job_id} and household_id = ${householdId} and kind in ('receipt', 'email_forward')
       and jsonb_typeof(extracted -> 'lines' -> ${ref.line}::int) = 'object'
     returning id, (select m.id from public.media_file m where m.id = media_id and m.deleted_at is null) as media_id`;
  if (!job) throw new DomainError('validation_failed', 'That receipt line was not found');
  // A kept receipt goes with each item added from it.
  if (job.media_id)
    await linkPhoto(tx, { householdId, itemId, userId, mediaId: job.media_id, kind: 'receipt' });
}

/**
 * Receipts past `retention.receipt_days`: their text is cleared (the lines stay), and a kept receipt
 * photo that no item uses is deleted. Without a store, files are left for a run that has one.
 */
export async function purgeImports(sql: Sql, store?: MediaStore): Promise<{ purged: number; files: number }> {
  const rows = await sql<{ id: string; media_id: string | null }[]>`
    update public.import_job set extracted = extracted - 'text', source_storage_path = null,
                                 purge_after = null, status = 'completed', updated_at = now()
     where purge_after is not null and purge_after <= now()
    returning id, media_id`;
  let files = 0;
  if (store)
    for (const r of rows) {
      if (!r.media_id) continue;
      const [use] = await sql<{ n: number }[]>`
        select count(*)::int as n from public.user_item_photo where media_id = ${r.media_id} and deleted_at is null`;
      if (!use?.n) {
        await deleteMediaFile(sql, store, r.media_id);
        files++;
      }
    }
  return { purged: rows.length, files };
}
