import { isValidGtin, isVin, tidyProductText, type ScannedCode } from '@mera/matching';

/**
 * Reading codes and dates from the text on a product label (from a photo, or typed). Pure: the
 * keywords come from the setting `ocr.label_keywords`, per language, and nothing is saved.
 * The person always sees and confirms what was read before it is used.
 */

/** Matching identifier types a label can give, as the fields' `matching_identifier_type` names them. */
export const LABEL_TYPES = [
  'LOT',
  'EXPIRY',
  'BEST_BEFORE',
  'MANUFACTURED',
  'SERIAL',
  'MODEL',
  'NDC',
] as const;
export type LabelType = (typeof LABEL_TYPES)[number] | 'BARCODE' | 'VIN';
const DATE_TYPES = new Set<LabelType>(['EXPIRY', 'BEST_BEFORE', 'MANUFACTURED']);

export type LabelKeywords = Partial<Record<(typeof LABEL_TYPES)[number], string[]>>;

/** English keywords; the setting `ocr.label_keywords` holds these per language and can change them. */
export const DEFAULT_LABEL_KEYWORDS: LabelKeywords = {
  LOT: ['lot', 'lot no', 'lot code', 'batch', 'batch no', 'batch code', 'lot/batch'],
  EXPIRY: ['exp', 'exp date', 'expiry', 'expires', 'expiration', 'expiration date', 'use by', 'use before'],
  BEST_BEFORE: ['best by', 'best before', 'best if used by', 'best before end', 'bb', 'bbe', 'bb date'],
  MANUFACTURED: [
    'mfd',
    'mfg',
    'mfg date',
    'manufactured',
    'manufactured on',
    'date of manufacture',
    'made on',
    'packed on',
    'pack date',
    'prod date',
  ],
  SERIAL: ['s/n', 'sn', 'serial', 'serial no', 'ser no'],
  MODEL: ['model', 'model no', 'mod no', 'm/n', 'mdl', 'item model'],
  NDC: ['ndc'],
};

export interface LabelFinding {
  type: LabelType;
  /** ISO date for dates; the code as printed (upper case) otherwise. */
  value: string;
  /** The line it was read from, to show the person. */
  line: string;
}

const FULL = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
];
/** "MAR", "Mar.", "March", "SEPT" → the month; other words → undefined. */
const monthOf = (w: string) => {
  const i = FULL.findIndex((m) => m.startsWith(w) && w.length >= 3);
  return i >= 0 ? i + 1 : undefined;
};
const pad = (n: number) => String(n).padStart(2, '0');
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const year = (y: string) => (y.length === 2 ? 2000 + Number(y) : Number(y));

function iso(y: number, m: number, d: number): string | null {
  if (y < 1990 || y > 2099 || m < 1 || m > 12 || d < 1 || d > lastDay(y, m)) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}
const month = (y: number, m: number, end: boolean) => iso(y, m, end ? lastDay(y, m) : 1);

/**
 * The date at the start of `text`, as printed on packs: "03/15/2027", "15.03.27", "2027-03-15",
 * "15 MAR 2027", "15MAR27", "MAR 15 2027", "03/2027", "MAR 2027". A month without a day means its
 * last day for use-by dates (`end`) and its first day otherwise. `dayFirst` follows the country's
 * date format for numbers that could be either (a first number over 12 is always the day).
 */
export function readLabelDate(text: string, opts: { dayFirst: boolean; end: boolean }): string | null {
  // Letter O read for a zero next to digits ("O3/15/2O27").
  const t = text
    .trim()
    .replace(/(?<=\d)[Oo]|[Oo](?=\d)/g, '0')
    .toLowerCase();
  let m = /^(\d{4})[-/. ](\d{1,2})[-/. ](\d{1,2})(?!\d)/.exec(t);
  if (m) return iso(+m[1]!, +m[2]!, +m[3]!);
  m = /^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{4}|\d{2})(?!\d)/.exec(t);
  if (m) {
    let [day, mon] = opts.dayFirst ? [+m[1]!, +m[2]!] : [+m[2]!, +m[1]!];
    if (mon > 12 && day <= 12) [day, mon] = [mon, day];
    return iso(year(m[3]!), mon, day);
  }
  m = /^(\d{1,2})\s?-?\s?([a-z]{3,9})\.?\s?-?\s?(\d{4}|\d{2})(?!\d)/.exec(t);
  if (m && monthOf(m[2]!)) return iso(year(m[3]!), monthOf(m[2]!)!, +m[1]!);
  m = /^([a-z]{3,9})\.?\s(\d{1,2}),?\s(\d{4}|\d{2})(?!\d)/.exec(t);
  if (m && monthOf(m[1]!)) return iso(year(m[3]!), monthOf(m[1]!)!, +m[2]!);
  m = /^(\d{1,2})[-/. ](\d{4})(?!\d)/.exec(t);
  if (m) return month(+m[2]!, +m[1]!, opts.end);
  m = /^([a-z]{3,9})\.?\s?-?\s?(\d{4})(?!\d)/.exec(t);
  if (m && monthOf(m[1]!)) return month(+m[2]!, monthOf(m[1]!)!, opts.end);
  // Month and two-digit year ("03/27", "MAR 27") only where a use-by date is expected: on packs
  // these mean the month, not a day.
  m = /^(\d{1,2})\/(\d{2})(?!\d)/.exec(t);
  if (m && opts.end) return month(year(m[2]!), +m[1]!, true);
  m = /^(\d{4})(\d{2})(\d{2})(?!\d)/.exec(t);
  if (m && m[1]!.startsWith('20')) return iso(+m[1]!, +m[2]!, +m[3]!);
  return null;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

/** The first code at the start of `rest`: letters and digits, with at least one digit. */
function codeAt(rest: string): string | null {
  const m = /^[^A-Za-z0-9]*([A-Za-z0-9][A-Za-z0-9\-/.]{0,30})/.exec(rest);
  const v = m?.[1]?.replace(/[-/.]+$/, '');
  return v && /\d/.test(v) && v.length >= 2 ? v.toUpperCase() : null;
}

/**
 * Everything the label text says: each keyword ("LOT", "BEST BY", "EXP", "S/N", "MODEL") with the
 * value after it (or on the next line), plus barcodes, drug codes and VINs found anywhere.
 */
export function readLabelText(
  text: string,
  keywords: LabelKeywords,
  opts: { dayFirst: boolean },
): LabelFinding[] {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  const found: LabelFinding[] = [];
  const seen = new Set<string>();
  const add = (f: LabelFinding) => {
    const k = `${f.type}|${f.value}`;
    if (seen.has(k)) return;
    seen.add(k);
    found.push(f);
  };

  // Longer keywords first, so "best before" wins over "bb" and "exp date" over "exp".
  const rules = LABEL_TYPES.flatMap((type) => (keywords[type] ?? []).map((k) => ({ type, k: k.trim() })))
    .filter((r) => r.k)
    .sort((a, b) => b.k.length - a.k.length);
  lines.forEach((line, i) => {
    const taken: [number, number][] = [];
    for (const { type, k } of rules) {
      const re = new RegExp(`(?:^|[^A-Za-z0-9])(${escape(k).replace(/ /g, '\\s*')})(?![A-Za-z])`, 'gi');
      for (const m of line.matchAll(re)) {
        const start = m.index! + m[0].length - m[1]!.length;
        if (taken.some(([a, b]) => start >= a && start < b)) continue;
        taken.push([start, start + m[1]!.length]);
        // "LOT NO.: A1", "EXP: 03/27", or the value alone on the next line.
        let rest = line
          .slice(start + m[1]!.length)
          .replace(/^\s*(?:no\.?|number|num|#|date|dt)?\s*[:#.\-=]?\s*/i, '');
        if (!rest && lines[i + 1]) rest = lines[i + 1]!;
        if (DATE_TYPES.has(type)) {
          const d = readLabelDate(rest, { dayFirst: opts.dayFirst, end: type !== 'MANUFACTURED' });
          if (d) add({ type, value: d, line });
        } else if (type === 'NDC') {
          const n = /^(\d{4,5}-\d{3,4}-\d{1,2})/.exec(rest);
          if (n) add({ type, value: n[1]!, line });
        } else {
          const c = codeAt(rest);
          if (c) add({ type, value: c, line });
        }
      }
    }
    // Codes that need no keyword: their own form gives them away.
    for (const m of line.matchAll(/(?<!\d)(\d{4,5}-\d{3,4}-\d{1,2})(?![\d-])/g))
      add({ type: 'NDC', value: m[1]!, line });
    for (const m of line.matchAll(/(?<![\dA-Za-z])(\d[\d ]{10,18}\d)(?![\dA-Za-z])/g)) {
      const digits = m[1]!.replace(/ /g, '');
      if (digits.length >= 12 && digits.length <= 14 && isValidGtin(digits))
        add({ type: 'BARCODE', value: digits, line });
    }
    for (const m of line.toUpperCase().matchAll(/(?<![A-Z0-9])([A-HJ-NPR-Z0-9]{17})(?![A-Z0-9])/g))
      if (isVin(m[1]!)) add({ type: 'VIN', value: m[1]!, line });
  });
  return found;
}

/**
 * The findings that fit this form: each goes to the field whose matching type it is (the first
 * finding of a type wins). Fields the category does not have are left out.
 */
export function labelValuesForForm(
  findings: LabelFinding[],
  fields: { key: string; type: string | null }[],
): { values: Record<string, string>; barcode: string | null } {
  const values: Record<string, string> = {};
  for (const f of findings) {
    const field = fields.find((x) => x.type === f.type);
    if (field && !(field.key in values)) values[field.key] = f.value;
  }
  return { values, barcode: findings.find((f) => f.type === 'BARCODE')?.value ?? null };
}

/** What a decoded barcode or GS1 code says, as findings (they come before anything read as text). */
export function codeFindings(scan: ScannedCode, line: string): LabelFinding[] {
  const out: LabelFinding[] = [];
  const add = (type: LabelType, value: string | null) => value && out.push({ type, value, line });
  add('BARCODE', scan.barcode ?? scan.gtin);
  add('LOT', scan.lot);
  add('SERIAL', scan.serial);
  add('EXPIRY', scan.expiry);
  add('BEST_BEFORE', scan.bestBefore);
  add('MANUFACTURED', scan.manufactured);
  add('NDC', scan.ndc);
  add('VIN', scan.vin);
  return out;
}

const SIZE = /\b(\d+(?:[.,]\d+)?)\s?(fl\.?\s?oz|oz|lbs?|kg|g|ml|l|ct|count|pk|pack)\b/i;

/**
 * A guess at the brand and product name from a photo of the front of a pack: the biggest print is
 * usually the brand, the next the product, and a size like "16 OZ" is added to the name. Only a
 * suggestion, shown for the person to check; never used when a barcode gives the product.
 */
export function guessProductText(
  lines: { text: string; height: number }[],
  keywords: LabelKeywords,
): { brand: string | null; name: string } | null {
  const words = Object.values(keywords)
    .flat()
    .map((k) => k!.toLowerCase());
  const usable = lines
    .map((l) => ({
      ...l,
      text: l.text
        .replace(/[^\p{L}\p{N}&'.,%/ -]/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim(),
    }))
    .filter((l) => (l.text.match(/\p{L}/gu) ?? []).length >= 3)
    .filter(
      (l) =>
        !words.some((w) => new RegExp(`^${w.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}\\b`, 'i').test(l.text)),
    )
    .filter((l) => l.text.split(' ').length <= 8);
  if (!usable.length) return null;
  const bySize = [...usable].sort((a, b) => b.height - a.height);
  const top = bySize[0]!;
  const second = bySize.find((l) => l !== top && l.height >= top.height * 0.4);
  const size = lines.map((l) => SIZE.exec(l.text)).find(Boolean);
  const sizeText = size ? `${size[1]} ${size[2]}` : null;
  let brand: string | null = top.text;
  let name = second?.text ?? '';
  if (!name) [brand, name] = [null, top.text];
  if (sizeText && !SIZE.test(name)) name = `${name} ${sizeText}`;
  return { brand: brand ? tidyProductText(brand) : null, name: tidyProductText(name) ?? name };
}
