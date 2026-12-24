import { tidyProductText } from '@mera/matching';
import { readLabelDate } from './label-read.js';

/**
 * Reading an order confirmation email (forwarded to the person's import address, or pasted in the
 * app) into the products bought. Two ways, best first:
 *  1. schema.org Order markup (`<script type="application/ld+json">`), which many shops add so mail
 *     apps can show the order;
 *  2. the text: lines with a quantity ("Qty: 2", "Quantity 2", "2 x Name") or table rows with a
 *     name, a quantity and a price.
 * Only order messages are read: anything else is not an order and is dropped.
 */

export interface OrderEmailParts {
  from?: string;
  subject?: string;
  text?: string;
  html?: string;
}

export interface OrderEmailLine {
  n: number;
  /** The line(s) the product was read from. */
  text: string;
  name: string;
  brand: string | null;
  quantity: number;
  /** Price paid for the line (all units), when shown. */
  price: number | null;
  barcode: string | null;
}

export interface OrderEmailRead {
  is_order: boolean;
  merchant: string | null;
  order_number: string | null;
  date: string | null;
  currency: string | null;
  lines: OrderEmailLine[];
  /** How the products were found. */
  method: 'schema.org' | 'text' | null;
}

export interface OrderEmailOptions {
  /** Words that make a message an order (subject or body). */
  orderWords: string[];
  /** Lines with these words are not products (totals, shipping, tax...). */
  skipWords: string[];
  dayFirst: boolean;
  maxLines: number;
}

// ---------------------------------------------------------------------------
// HTML to text
// ---------------------------------------------------------------------------

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  reg: '®',
  trade: '™',
  copy: '©',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  rsquo: '’',
  lsquo: '‘',
  rdquo: '”',
  ldquo: '“',
  times: '×',
};
export const decodeEntities = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1]!.toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });

/** Readable text from an email's HTML: one line per block, table cells separated by tabs. */
export function htmlToText(html: string): string {
  return decodeEntities(
    html
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/<(head|style|script|title)\b[\s\S]*?<\/\1\s*>/gi, '')
      // Line breaks in HTML source are spaces; only tags make lines.
      .replace(/\s+/g, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(td|th)\s*>/gi, '\t')
      .replace(
        /<\/?(p|div|tr|li|ul|ol|table|tbody|thead|h[1-6]|section|article|header|footer|blockquote)\b[^>]*>/gi,
        '\n',
      )
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/\u00a0/g, ' ')
    .split('\n')
    .map((l) =>
      l
        .split('\t')
        .map((c) => c.replace(/[ \f\r\v]+/g, ' ').trim())
        .filter(Boolean)
        .join('\t'),
    )
    .filter(Boolean)
    .join('\n');
}

// ---------------------------------------------------------------------------
// schema.org Order markup
// ---------------------------------------------------------------------------

type Json = Record<string, unknown>;
const asArray = (v: unknown): unknown[] => (Array.isArray(v) ? v : v == null ? [] : [v]);
const str = (v: unknown): string | null =>
  typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : null;
const typeIs = (o: Json, t: string) =>
  asArray(o['@type']).some((x) => String(x).toLowerCase() === t.toLowerCase());
const num = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v.replace(/[^0-9.]/g, '')) : NaN;
  return Number.isFinite(n) && n >= 0 ? n : null;
};

function jsonLdOrders(html: string): Json[] {
  const out: Json[] = [];
  const walk = (v: unknown) => {
    if (Array.isArray(v)) return v.forEach(walk);
    if (!v || typeof v !== 'object') return;
    const o = v as Json;
    if (typeIs(o, 'Order')) out.push(o);
    else if (o['@graph']) walk(o['@graph']);
    else if (typeIs(o, 'ParcelDelivery') && o.partOfOrder) walk(o.partOfOrder);
  };
  for (const m of html.matchAll(
    /<script[^>]*type\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi,
  )) {
    try {
      walk(JSON.parse(decodeEntities(m[1]!.trim())));
    } catch {
      // Broken markup: fall back to the text.
    }
  }
  return out;
}

function fromSchemaOrg(orders: Json[], opts: OrderEmailOptions): Omit<OrderEmailRead, 'is_order'> | null {
  const lines: OrderEmailLine[] = [];
  let merchant: string | null = null;
  let orderNumber: string | null = null;
  let date: string | null = null;
  let currency: string | null = null;
  for (const o of orders) {
    merchant ??= str((o.seller as Json | undefined)?.name) ?? str((o.merchant as Json | undefined)?.name);
    orderNumber ??= str(o.orderNumber);
    date ??= str(o.orderDate)?.slice(0, 10) ?? null;
    currency ??= str(o.priceCurrency);
    for (const offer of asArray(o.acceptedOffer)) {
      const of = offer as Json;
      const item = (asArray(of.itemOffered)[0] ?? {}) as Json;
      const name = str(item.name);
      if (!name) continue;
      const quantity = num((of.eligibleQuantity as Json | undefined)?.value) ?? num(of.quantity) ?? 1;
      const unit = num(of.price);
      const gtin = str(item.gtin14) ?? str(item.gtin13) ?? str(item.gtin12) ?? str(item.gtin) ?? null;
      currency ??= str(of.priceCurrency);
      lines.push({
        n: lines.length,
        text: name,
        name: tidyProductText(name) ?? name,
        brand: str((item.brand as Json | undefined)?.name) ?? str(item.brand),
        quantity: Math.max(1, Math.round(quantity)),
        price: unit === null ? null : Math.round(unit * Math.max(1, quantity) * 100) / 100,
        barcode: gtin && /^\d{8,14}$/.test(gtin) ? gtin : null,
      });
      if (lines.length >= opts.maxLines) break;
    }
  }
  return lines.length
    ? { merchant, order_number: orderNumber, date, currency, lines, method: 'schema.org' }
    : null;
}

// ---------------------------------------------------------------------------
// Text
// ---------------------------------------------------------------------------

const PRICE =
  /(?:US\s?)?\$\s?(\d{1,5}(?:,\d{3})*\.\d{2})(?!\d)|\b(\d{1,5}(?:,\d{3})*\.\d{2})\s?(?:USD|US\$)\b|\bUSD\s?(\d{1,5}(?:,\d{3})*\.\d{2})\b/i;
const QTY = /\b(?:qty|quantity|quant\.?)\s*[:.]?\s*(\d{1,3})\b/i;
const LEADING_QTY = /^(\d{1,3})\s*[x×]\s+(.+)$/i;
/** "Label: value" lines (Sold by:, Arriving:, Size:) are details, not product names. */
const LABEL_LINE = /^[a-z][\w ’'/-]{0,24}:\s*/i;
const ORDER_NO = /\border\s*(?:number|no\.?|num(?:ber)?|id|#)\s*[:#]?\s*#?\s*([A-Z0-9][A-Z0-9-]{4,})/i;
const ORDER_DATE =
  /\b(?:order(?:ed)?\s*(?:date|on|placed)?|placed\s*on|date\s*(?:ordered|of\s*order)|purchase\s*date)\s*[:-]?\s*(.+)$/i;

const priceOf = (s: string): number | null => {
  const m = PRICE.exec(s);
  const v = m?.[1] ?? m?.[2] ?? m?.[3];
  return v ? Number(v.replace(/,/g, '')) : null;
};
const lettersIn = (s: string) => (s.match(/\p{L}/gu) ?? []).length;

/** The original sender of a forwarded message ("---------- Forwarded message ---------\nFrom: ..."). */
function forwardedFrom(text: string): { from: string | null; date: string | null } {
  const m =
    /(?:forwarded message|begin forwarded message|original message)[\s\S]{0,40}?\n([\s\S]{0,600})/i.exec(
      text,
    );
  if (!m) return { from: null, date: null };
  const from = /^\s*from:\s*(.+)$/im.exec(m[1]!)?.[1]?.trim() ?? null;
  const date = /^\s*(?:date|sent):\s*(.+)$/im.exec(m[1]!)?.[1]?.trim() ?? null;
  return { from, date };
}

/** "Amazon.com <auto-confirm@amazon.com>" → "Amazon.com"; "orders@shop.walmart.com" → "Walmart". */
export function merchantOf(from: string | null | undefined): string | null {
  if (!from) return null;
  const name = /^\s*"?([^"<]+?)"?\s*</.exec(from)?.[1]?.trim();
  const generic = /^(no-?reply|orders?|info|support|help|customer ?service|notifications?|auto-?confirm)$/i;
  if (name && !generic.test(name) && !name.includes('@')) return name;
  const domain = /@([\w.-]+)/.exec(from)?.[1]?.toLowerCase();
  if (!domain) return null;
  // The name before the ending: shop.walmart.com → walmart; store.example.co.uk → example.
  const parts = domain.split('.');
  parts.pop();
  if (parts.length > 1 && ['co', 'com', 'org', 'net', 'ac', 'gov'].includes(parts[parts.length - 1]!))
    parts.pop();
  const base = parts[parts.length - 1];
  return base ? base[0]!.toUpperCase() + base.slice(1) : null;
}

function fromText(text: string, opts: OrderEmailOptions): OrderEmailLine[] {
  const skip = opts.skipWords.map((w) => w.toLowerCase());
  const isSkip = (s: string) => {
    const l = s.toLowerCase();
    return skip.some((w) =>
      new RegExp(`(^|[^a-z])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z]|$)`).test(l),
    );
  };
  const rows = text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const used = new Set<number>();
  const out: OrderEmailLine[] = [];
  const nameFrom = (s: string) =>
    s
      .replace(QTY, ' ')
      .replace(new RegExp(PRICE.source, 'gi'), ' ')
      .replace(/\t/g, ' ')
      .replace(/\s{2,}/g, ' ')
      .replace(/^[\s\-–•*·|]+|[\s\-–•*·|,:]+$/g, '')
      .trim();
  const candidateName = (s: string) => {
    const n = nameFrom(s);
    return lettersIn(n) >= 3 && !LABEL_LINE.test(s) && !isSkip(s) && n.length <= 160 ? n : null;
  };
  const push = (name: string, quantity: number, price: number | null, from: number[]) => {
    from.forEach((i) => used.add(i));
    out.push({
      n: out.length,
      text: from.map((i) => rows[i]).join(' / '),
      name: tidyProductText(name) ?? name,
      brand: null,
      quantity: Math.max(1, Math.min(quantity, 999)),
      price,
      barcode: null,
    });
  };

  for (let i = 0; i < rows.length && out.length < opts.maxLines; i++) {
    const row = rows[i]!;
    if (used.has(i) || isSkip(row)) continue;
    // A table row: name, quantity and price in their own cells.
    const cells = row.split('\t');
    if (cells.length >= 3) {
      const qtyCell = cells.findIndex((c) => /^(?:qty:?\s*)?\d{1,3}$/i.test(c));
      const priceCell = cells.findIndex((c) => priceOf(c) !== null && lettersIn(c.replace(/usd/i, '')) === 0);
      const nameCell = cells.findIndex((c, k) => k !== qtyCell && k !== priceCell && candidateName(c));
      if (qtyCell >= 0 && priceCell >= 0 && nameCell >= 0) {
        push(
          nameFrom(cells[nameCell]!),
          Number(cells[qtyCell]!.replace(/\D/g, '')),
          priceOf(cells[priceCell]!),
          [i],
        );
        continue;
      }
    }
    // "2 x Name  $9.98"
    const lead = LEADING_QTY.exec(row.replace(/\t/g, ' '));
    if (lead && candidateName(lead[2]!)) {
      const price =
        priceOf(lead[2]!) ??
        (rows[i + 1] && !used.has(i + 1) && lettersIn(rows[i + 1]!) === 0 ? priceOf(rows[i + 1]!) : null);
      push(
        nameFrom(lead[2]!),
        Number(lead[1]),
        price,
        price !== null && priceOf(lead[2]!) === null ? [i, i + 1] : [i],
      );
      continue;
    }
    // "Qty: 2" on the product's line or near it.
    const q = QTY.exec(row);
    if (!q) continue;
    const from = [i];
    let name = candidateName(row);
    for (let k = i - 1; !name && k >= Math.max(0, i - 3); k--) {
      if (used.has(k)) break;
      if (priceOf(rows[k]!) !== null && lettersIn(nameFrom(rows[k]!)) < 3) continue;
      name = candidateName(rows[k]!);
      if (name) from.unshift(k);
      else if (!LABEL_LINE.test(rows[k]!)) break;
    }
    if (!name) continue;
    let price = priceOf(row);
    for (const k of [i + 1, i + 2, from[0]!]) {
      if (price !== null) break;
      const r = rows[k];
      if (r === undefined || (used.has(k) && k !== from[0]) || isSkip(r) || (QTY.test(r) && k !== i))
        continue;
      if (k > i && candidateName(r)) break; // the next product
      price = priceOf(r);
      if (price !== null && k > i) from.push(k);
    }
    push(name, Number(q[1]), price, from);
  }
  return out;
}

/** What an order email says. `is_order` false: not an order message (it is not kept). */
export function readOrderEmail(input: OrderEmailParts, opts: OrderEmailOptions): OrderEmailRead {
  const html = input.html ?? (/<(html|body|table|div|p|br)\b/i.test(input.text ?? '') ? input.text! : '');
  const text = (html ? htmlToText(html) : (input.text ?? '')).replace(/\r/g, '');
  const subject = input.subject ?? '';
  const fwd = forwardedFrom(input.text && !html ? input.text : text);
  // The shop: the original sender's name, else "order from <Shop>" in the message, else its domain.
  const named = (f: string | null | undefined) => (f && /^\s*"?[^"<@]+"?\s*</.test(f) ? merchantOf(f) : null);
  const said = /\b(?:order|purchase)\s+(?:from|at|with)\s+([A-Z][\w&'’.-]*(?:\s+[A-Z][\w&'’.-]*){0,3})/.exec(
    `${subject}\n${text.slice(0, 2000)}`,
  )?.[1];
  const merchantFallback =
    named(fwd.from) ?? named(input.from) ?? said ?? merchantOf(fwd.from) ?? merchantOf(input.from);
  const haystack = `${subject}\n${text.slice(0, 4000)}`.toLowerCase();
  const orders = html ? jsonLdOrders(html) : [];
  const is_order =
    orders.length > 0 ||
    opts.orderWords.some((w) =>
      new RegExp(`(^|[^a-z0-9])${w.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^a-z0-9])`).test(
        haystack,
      ),
    );
  if (!is_order)
    return {
      is_order,
      merchant: null,
      order_number: null,
      date: null,
      currency: null,
      lines: [],
      method: null,
    };

  const orderNumber = ORDER_NO.exec(`${subject}\n${text}`)?.[1] ?? null;
  let date: string | null = null;
  for (const l of text.split('\n')) {
    const m = ORDER_DATE.exec(l);
    if (m) date = readLabelDate(m[1]!, { dayFirst: opts.dayFirst, end: false });
    if (date) break;
  }
  date ??= fwd.date
    ? readLabelDate(fwd.date.replace(/^\w{3,9},\s*/, ''), { dayFirst: opts.dayFirst, end: false })
    : null;

  const marked = orders.length ? fromSchemaOrg(orders, opts) : null;
  if (marked)
    return {
      is_order,
      ...marked,
      merchant: marked.merchant ?? merchantFallback,
      order_number: marked.order_number ?? orderNumber,
      date: marked.date ?? date,
    };
  const lines = fromText(text, opts);
  const currency = /\$/.test(text) ? 'USD' : null;
  return {
    is_order,
    merchant: merchantFallback,
    order_number: orderNumber,
    date,
    currency,
    lines,
    method: lines.length ? 'text' : null,
  };
}
