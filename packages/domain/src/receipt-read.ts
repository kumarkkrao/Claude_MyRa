import { isValidGtin, tidyProductText } from '@mera/matching';
import { readLabelDate } from './label-read.js';

/**
 * Reading a shop receipt's text (from a photo): the store, the date, and each line bought with its
 * quantity and price. Pure: the words that mark non-product lines (totals, tax, payment) come from
 * the setting `import.receipt`. The person picks the lines to add; nothing is added by itself.
 */

export interface ReceiptLine {
  /** Position on the receipt, 0 first. */
  n: number;
  /** The line as read. */
  text: string;
  /** The product's name, tidied ("CRUNCHWELL GRANOLA 16OZ" → "Crunchwell Granola 16 oz"). */
  name: string;
  quantity: number;
  /** The line's total, in the receipt's currency. */
  price: number | null;
  /** A barcode printed on the line (some shops print it), when its check digit is right. */
  barcode: string | null;
}

export interface ReceiptRead {
  store: string | null;
  date: string | null;
  total: number | null;
  lines: ReceiptLine[];
}

export interface ReceiptReadOptions {
  /** Words that mark a line as not a product: "total", "tax", "visa", "change". */
  skipWords: string[];
  /** Words for the receipt total (the first such line's amount is the total). */
  totalWords: string[];
  dayFirst: boolean;
  maxLines: number;
}

const PRICE_AT_END = /^(.*?[A-Za-z].*?)\s+[$€£]?\s?(-?\d{1,6}[.,]\d{2})(?:\s*-)?(?:\s+[A-Z*]{1,2})?$/;
const QTY_LINE =
  /^(\d{1,3})\s*[@xX]\s*[$€£]?\s?(\d{1,6}[.,]\d{2})(?:\s*(?:ea|each|\/ea))?(?:\s+[$€£]?\s?(\d{1,6}[.,]\d{2}))?$/i;
const WEIGHT_LINE = /\d[.,]\d+\s*(?:lb|lbs|kg|g|oz)\s*@/i;
const money = (s: string) => Number(s.replace(',', '.'));

export function readReceiptText(text: string, opts: ReceiptReadOptions): ReceiptRead {
  const raw = text
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  const words = (list: string[]) =>
    new RegExp(
      `(?:^|[^A-Za-z])(?:${list.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![A-Za-z])`,
      'i',
    );
  const skip = opts.skipWords.length ? words(opts.skipWords) : null;
  const totalRe = opts.totalWords.length ? words(opts.totalWords) : null;

  let store: string | null = null;
  let date: string | null = null;
  let total: number | null = null;
  const lines: ReceiptLine[] = [];
  const rowOf = new Map<ReceiptLine, number>();
  const quantities: { at: number; qty: number; unit: number; amount: number | null }[] = [];

  raw.forEach((line, i) => {
    if (!date) {
      const d = /(\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4})/.exec(line);
      if (d) date = readLabelDate(d[1]!, { dayFirst: opts.dayFirst, end: false });
    }
    const q = QTY_LINE.exec(line);
    if (q)
      return void quantities.push({
        at: i,
        qty: +q[1]!,
        unit: money(q[2]!),
        amount: q[3] ? money(q[3]) : null,
      });
    if (WEIGHT_LINE.test(line)) return;
    const m = PRICE_AT_END.exec(line);
    if (!m) {
      // The store's name is the first line with words, before any product line.
      if (!store && !lines.length && /[A-Za-z]{3}/.test(line) && !/\d{3,}/.test(line))
        store = tidyProductText(line);
      return;
    }
    const amount = money(m[2]!);
    if (totalRe?.test(m[1]!) && !/sub/i.test(m[1]!) && total === null) total = amount;
    if (skip?.test(m[1]!) || amount <= 0 || lines.length >= opts.maxLines) return;
    let name = m[1]!.trim();
    // Item codes printed before or after the name ("0036000291452 GRANOLA" or "GRANOLA 291452").
    let barcode: string | null = null;
    const code = /^(\d{6,14})\s+|\s+(\d{6,14})$/.exec(name);
    if (code) {
      const digits = code[1] ?? code[2]!;
      if (digits.length >= 12 && isValidGtin(digits)) barcode = digits;
      name = name.replace(code[0], ' ').trim();
    }
    // "16OZ" is often read as "160Z".
    name = name.replace(/(\d)0Z\b/gi, '$1OZ');
    if (!/[A-Za-z]{2}/.test(name)) return;
    const entry = {
      n: lines.length,
      text: line,
      name: tidyProductText(name) ?? name,
      quantity: 1,
      price: amount,
      barcode,
    };
    lines.push(entry);
    rowOf.set(entry, i);
  });

  // "2 @ 1.25" belongs to the product line next to it whose amount it explains (above or below).
  for (const q of quantities) {
    const near = lines.filter((l) => Math.abs(rowOf.get(l)! - q.at) === 1);
    const expected = q.amount ?? Math.round(q.qty * q.unit * 100) / 100;
    const hit = near.find((l) => l.price !== null && Math.abs(l.price - expected) < 0.011) ?? null;
    if (hit) hit.quantity = q.qty;
  }
  return { store, date, total, lines };
}
