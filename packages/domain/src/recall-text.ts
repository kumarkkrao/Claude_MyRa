import { parseDateLoose, parseLotText, tidyProductText } from '@mera/matching';
import type { NormalizedRecall } from './recalls.js';

/**
 * Recalls written by people: the email template manufacturers fill in, and the console's recall CSV.
 * Both use the same field names (any case, spaces or underscores), so one set of rules reads both.
 */

type Get = (key: string) => string | null;

/** Field names people may use, each mapped to the one MERA reads. */
const ALIASES: Record<string, string[]> = {
  recall_number: ['recall_number', 'recall_no', 'recall_id', 'reference', 'recall_reference', 'number'],
  title: ['title', 'subject', 'headline'],
  description: ['description', 'details'],
  hazard: ['hazard', 'problem', 'reason'],
  remedy: ['remedy', 'what_to_do', 'action'],
  severity: ['severity', 'class', 'classification'],
  status: ['status'],
  countries: ['countries', 'country'],
  category: ['category', 'category_key'],
  published: ['published', 'date', 'recall_date', 'published_date'],
  url: ['url', 'official_url', 'link', 'notice_url'],
  brand: ['brand'],
  name: ['name', 'product', 'product_name'],
  upc: ['upc', 'barcode'],
  ean: ['ean'],
  gtin: ['gtin'],
  model: ['model', 'model_number', 'models'],
  ndc: ['ndc'],
  sku: ['sku'],
  lots: ['lots', 'lot', 'lot_numbers', 'batch', 'batches'],
  serials: ['serials', 'serial', 'serial_numbers'],
  best_before: ['best_before', 'best_by', 'bb'],
  expiry: ['expiry', 'expiration', 'use_by', 'exp'],
  sold: ['sold', 'sold_between', 'sale_dates'],
  manufactured: ['manufactured', 'manufacture_date', 'mfd'],
};

export const RECALL_FIELDS = Object.keys(ALIASES);

/** "Recall number", "RECALL-NUMBER", "recall_no" → "recall_number"; unknown names → null. */
export function fieldName(raw: string): string | null {
  const k = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
  for (const [field, names] of Object.entries(ALIASES)) if (names.includes(k)) return field;
  return null;
}

const SEVERITY: Record<string, NonNullable<NormalizedRecall['severity']>> = {
  high: 'high',
  medium: 'medium',
  low: 'low',
  'class i': 'class_i',
  'class ii': 'class_ii',
  'class iii': 'class_iii',
  class_i: 'class_i',
  class_ii: 'class_ii',
  class_iii: 'class_iii',
  i: 'class_i',
  ii: 'class_ii',
  iii: 'class_iii',
};

/** "2027-01-01 to 2027-03-31", "Jan 2027 - Mar 2027", "2027-02-28": one date range. */
function dateRange(text: string | null, dateType: 'expiry' | 'best_before' | 'sold' | 'manufactured') {
  if (!text) return [];
  const parts = text.split(/\s+(?:to|through|thru|until)\s+|\s+-\s+|\s*–\s*/i);
  const a = parseDateLoose(parts[0]!.trim());
  const b = parseDateLoose((parts[1] ?? parts[0]!).trim());
  if (!a || !b) return null;
  return [{ dateType, from: a.from, to: b.to, rawText: text }];
}

export interface FieldErrors {
  errors: string[];
}

/** One affected product from its fields. Lots and serials take lists and ranges ("A100-A199, B7"). */
export function productFrom(get: Get, errors: string[]): NormalizedRecall['products'][number] | null {
  const identifiers: { type: string; value: string }[] = [];
  for (const [field, type] of [
    ['upc', 'UPC'],
    ['ean', 'EAN'],
    ['gtin', 'GTIN'],
    ['ndc', 'NDC'],
    ['sku', 'SKU'],
  ] as const) {
    for (const v of (get(field) ?? '').split(/[,;]\s*/).filter(Boolean))
      identifiers.push({ type, value: v.trim() });
  }
  for (const v of (get('model') ?? '').split(/[,;]\s*/).filter(Boolean))
    identifiers.push({ type: 'MODEL', value: v.trim() });
  const lotsText = get('lots');
  const lotSpecs = lotsText
    ? /^all( lots)?$/i.test(lotsText.trim())
      ? parseLotText('all lots')
      : parseLotText(`Lot ${lotsText}`)
    : [];
  if (lotsText && !lotSpecs.length) errors.push(`Could not read the lots "${lotsText}"`);
  const serialText = get('serials');
  const serialSpecs = serialText ? parseLotText(`Serial ${serialText}`, 'serial') : [];
  const dateSpecs = [];
  for (const [field, type] of [
    ['best_before', 'best_before'],
    ['expiry', 'expiry'],
    ['sold', 'sold'],
    ['manufactured', 'manufactured'],
  ] as const) {
    const d = dateRange(get(field), type);
    if (d === null) errors.push(`Could not read the date "${get(field)}" (${field.replace('_', ' ')})`);
    else dateSpecs.push(...d);
  }
  const brand = tidyProductText(get('brand'));
  const name = tidyProductText(get('name'));
  if (!brand && !name && !identifiers.length) return null;
  return {
    brand,
    name,
    categoryKey: get('category'),
    identifiers,
    lotSpecs: [...lotSpecs, ...serialSpecs],
    dateSpecs,
  };
}

/** The recall itself (everything but its products). */
export function recallFrom(get: Get, errors: string[]): Omit<NormalizedRecall, 'products'> | null {
  const ref = get('recall_number');
  const title = get('title');
  if (!ref) errors.push('Recall number is missing');
  if (!title) errors.push('Title is missing');
  const sevRaw = get('severity');
  const severity = sevRaw ? SEVERITY[sevRaw.trim().toLowerCase()] : 'unknown';
  if (sevRaw && !severity)
    errors.push(`Severity "${sevRaw}" is not one of high, medium, low, Class I, II or III`);
  const published = get('published');
  const pub = published ? parseDateLoose(published) : null;
  if (published && !pub) errors.push(`Could not read the published date "${published}"`);
  const url = get('url');
  if (url && !/^https?:\/\//i.test(url)) errors.push(`The link "${url}" must start with https://`);
  const status = (get('status') ?? 'ongoing').toLowerCase();
  if (!['ongoing', 'completed', 'terminated', 'withdrawn'].includes(status))
    errors.push(`Status "${status}" is not one of ongoing, completed, terminated or withdrawn`);
  const countries = (get('countries') ?? 'US')
    .split(/[,;\s]+/)
    .filter(Boolean)
    .map((c) => c.toUpperCase());
  if (countries.some((c) => !/^[A-Z]{2}$/.test(c)))
    errors.push('Countries must be two-letter codes such as US');
  if (!ref || !title) return null;
  return {
    sourceReference: ref,
    title,
    description: get('description'),
    hazard: get('hazard'),
    remedy: get('remedy'),
    severity: severity ?? 'unknown',
    severityRaw: sevRaw,
    status: status as NormalizedRecall['status'],
    officialUrl: url && /^https?:\/\//i.test(url) ? url : null,
    publishedAt: pub?.from ?? null,
    countries,
    categoryKeys: get('category') ? [get('category')!] : [],
  };
}

/**
 * The email template: "Field: value" lines. Recall fields first; then each product starts with a
 * line "Product" (or "Product 2", "--- Product ---") followed by its own fields.
 */
export function recallFromEmail(text: string): { recall: NormalizedRecall | null; errors: string[] } {
  const errors: string[] = [];
  const top = new Map<string, string>();
  const products: Map<string, string>[] = [];
  let current: Map<string, string> | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/^>+\s?/, '').trim(); // quoted replies
    if (!line) continue;
    if (/^[-=*\s]*product\s*\d*\s*[-=*:\s]*$/i.test(line)) {
      current = new Map();
      products.push(current);
      continue;
    }
    const m = /^([A-Za-z][A-Za-z0-9 _/-]{0,40}?)\s*:\s*(.*)$/.exec(line);
    if (!m) continue;
    const field = fieldName(m[1]!);
    const value = m[2]!.trim();
    if (!field || !value) continue;
    // Product fields written before any "Product" line belong to a first product.
    const isProductField = [
      'brand',
      'name',
      'upc',
      'ean',
      'gtin',
      'model',
      'ndc',
      'sku',
      'lots',
      'serials',
      'best_before',
      'expiry',
      'sold',
      'manufactured',
    ].includes(field);
    if (isProductField && !current) {
      current = new Map();
      products.push(current);
    }
    (isProductField ? current! : top).set(field, value);
  }
  const getTop: Get = (k) => top.get(k) ?? null;
  const base = recallFrom(getTop, errors);
  const items = products
    .map((p) =>
      productFrom((k) => p.get(k) ?? (k === 'category' ? (top.get('category') ?? null) : null), errors),
    )
    .filter((p): p is NonNullable<typeof p> => !!p);
  if (!items.length)
    errors.push('No product: add a "Product" section with at least a brand, name or barcode');
  return { recall: base && items.length && !errors.length ? { ...base, products: items } : null, errors };
}

/** The recall CSV: one row per affected product; rows with the same recall number form one recall. */
export function recallsFromRows(
  header: string[],
  rows: string[][],
): { recalls: { line: number; recall: NormalizedRecall }[]; errors: { line: number; message: string }[] } {
  const fields = header.map((h) => fieldName(h));
  const unknown = header.filter((h, i) => h.trim() && !fields[i]);
  if (unknown.length)
    return { recalls: [], errors: [{ line: 1, message: `Unknown columns: ${unknown.join(', ')}` }] };
  const groups = new Map<string, { line: number; get: Get }[]>();
  const errors: { line: number; message: string }[] = [];
  rows.forEach((r, i) => {
    const get: Get = (k) => {
      const idx = fields.indexOf(k);
      const v = idx >= 0 ? (r[idx] ?? '').trim() : '';
      return v === '' ? null : v;
    };
    const ref = get('recall_number');
    if (!ref) return void errors.push({ line: i + 2, message: 'Recall number is missing' });
    groups.set(ref, [...(groups.get(ref) ?? []), { line: i + 2, get }]);
  });
  const recalls: { line: number; recall: NormalizedRecall }[] = [];
  for (const rowsOf of groups.values()) {
    const first = rowsOf[0]!;
    const errs: string[] = [];
    const base = recallFrom(first.get, errs);
    const products = rowsOf
      .map((r) => productFrom(r.get, errs))
      .filter((p): p is NonNullable<typeof p> => !!p);
    if (!products.length) errs.push('No product: give a brand, name or barcode');
    if (errs.length || !base) errors.push(...errs.map((message) => ({ line: first.line, message })));
    else recalls.push({ line: first.line, recall: { ...base, products } });
  }
  return { recalls, errors };
}

/** The email template manufacturers are given (also shown in the console). */
export const RECALL_EMAIL_TEMPLATE = `Recall number: ABC-2026-001
Title: Crunchwell Honey Oat Granola recalled for undeclared peanuts
Hazard: Contains peanuts not listed on the label
Remedy: Do not eat. Return it to the store for a refund.
Severity: Class I
Countries: US
Category: food.packaged
Published: 2026-12-23
Official URL: https://www.example.com/recalls/abc-2026-001

Product
Brand: Crunchwell
Name: Honey Oat Granola 16 oz
UPC: 036000291452
Lots: L2401, L2405-L2410
Best before: 2027-01-01 to 2027-03-31

Product
Brand: Crunchwell
Name: Honey Oat Granola 32 oz
UPC: 036000291469
Lots: all`;
