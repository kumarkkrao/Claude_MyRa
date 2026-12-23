import type { NormalizedRecall } from '@mera/domain';
import { lotSpecsIn } from './openfda.js';
import { barcodesInText, companyName, lotTextIn, SourceHttpError, type SourceAdapter } from './types.js';

/**
 * A general reader for recall announcement feeds in standard RSS 2.0 (FDA, and many other agencies
 * and manufacturers). Everything that differs between feeds is in the source's config, so a new feed
 * is added in the console, with no code:
 *
 *   url              the feed (required)
 *   countries        where the recalls apply, e.g. ["US"] (default ["US"])
 *   category_keys    Mera categories the feed covers (optional)
 *   company_pattern  regex on the title; group 1 is the company (default: text before "Recalls",
 *                    "Issues", "Announces" ...)
 *   product_pattern  regex on the title; group 1 is the product (default: text after "Recalls",
 *                    "Recall of/for" or "Alert on", up to "Due to" / "Because")
 *   hazard_pattern   regex on the title; group 1 is the hazard (default: text after "Due to" / "Because of")
 *   include_pattern  only items whose title matches (optional, e.g. to skip safety notices)
 *
 * Announcements are early and short: they name the company and product, sometimes a barcode or lot,
 * so most matches are "possible" or "likely" until the agency's full record arrives.
 */
export const rssFeed: SourceAdapter = {
  key: 'rss',
  async fetchRecords(ctx) {
    const url = String(ctx.config.url ?? '');
    if (!url) throw new Error('This source needs "url" in its settings');
    const res = await ctx.fetch(url, {
      headers: {
        accept: 'application/rss+xml, application/xml, text/xml',
        'user-agent': 'Mera-recall-checker/0.1',
      },
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) throw new SourceHttpError(res.status, url, await res.text());
    const include = ctx.config.include_pattern ? new RegExp(String(ctx.config.include_pattern), 'i') : null;
    return parseRss(await res.text())
      .filter((i) => !i.pubDate || Date.parse(i.pubDate) >= ctx.since.getTime())
      .filter((i) => !include || include.test(i.title))
      .map((i) => ({ id: (i.guid || i.link || i.title).slice(0, 200), payload: i }));
  },
  normalize(record, ctx) {
    const i = record.payload as RssItem;
    if (!i.title) return null;
    const c = ctx.config;
    const title = i.title;
    const company = pick(title, c.company_pattern, DEFAULT_COMPANY);
    const product =
      (c.product_pattern ? pick(title, c.product_pattern, '') : productFromTitle(title)) ?? title;
    const hazard = pick(title, c.hazard_pattern, DEFAULT_HAZARD) ?? allergenFromTitle(title);
    const text = `${title}\n${i.description}`;
    const published =
      i.pubDate && !Number.isNaN(Date.parse(i.pubDate)) ? new Date(i.pubDate).toISOString() : null;
    return {
      sourceReference: record.id,
      title: title.slice(0, 1000),
      description: i.description.slice(0, 20000) || null,
      hazard: hazard?.slice(0, 5000) ?? null,
      officialUrl: /^https?:\/\//.test(i.link) ? i.link.replace(/^http:\/\//, 'https://') : null,
      publishedAt: published,
      countries: (c.countries as string[] | undefined) ?? ['US'],
      categoryKeys: (c.category_keys as string[] | undefined) ?? [],
      products: [
        {
          brand: companyName(company),
          name: product.slice(0, 1000),
          identifiers: barcodesInText(text).map((value) => ({ type: 'UPC', value })),
          // Lots only from the headline: announcement bodies mention doses and sizes ("10 mg/mL"),
          // and a wrong lot list would tell someone their product is not affected.
          lotSpecs: lotSpecsIn(lotTextIn(title)),
        },
      ],
    } satisfies NormalizedRecall;
  },
};

const DEFAULT_COMPANY =
  '^(.+?)\\s+(?:(?:Voluntarily|Expands|Issues|Announces)\\s+)*(?:Recalls?|Issues|Announces|Alert)\\b';
const DEFAULT_HAZARD = '\\b(?:Due to|Because of)\\s+(.+)$';

/** "X Issues Voluntary Nationwide Recall for Y Due to Z" → "Y"; "Allergy Alert on Undeclared Milk in Y" → "Y". */
export function productFromTitle(title: string): string | null {
  const after = /.*\b(?:Recalls?\s+(?:of|for)|Recalls|Alert\s+on)\s+(.+)$/i.exec(title)?.[1];
  if (!after) return null;
  let p = after.split(/\s+(?:Due\s+to|Because)\b/i)[0]!;
  p = p.replace(/^(?:Undeclared|Traces of)\b.*?\s+in\s+/i, '');
  p = p.replace(/^(?:(?:Select|Certain|Limited\s+Quantity\s+of|Lots?\s+of|Specific)\s+)+/i, '');
  return p.trim() || null;
}

/** "Allergy Alert on Undeclared Sesame in ..." → "Undeclared Sesame". */
function allergenFromTitle(title: string): string | null {
  return /\b((?:Undeclared|Traces of)\s+.+?)\s+in\s+/i.exec(title)?.[1] ?? null;
}

function pick(text: string, pattern: unknown, fallback: string): string | null {
  const m = new RegExp(typeof pattern === 'string' && pattern ? pattern : fallback, 'i').exec(text);
  return m?.[1]?.trim() || null;
}

export interface RssItem {
  title: string;
  link: string;
  description: string;
  pubDate: string;
  guid: string;
}

/** RSS 2.0 items, with CDATA, entities and HTML tags removed. Enough for agency feeds; not a full XML parser. */
export function parseRss(xml: string): RssItem[] {
  const tag = (block: string, name: string) => {
    const m = new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`, 'i').exec(block);
    return m ? clean(m[1]!) : '';
  };
  return [...xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)].map(([, b]) => ({
    title: tag(b!, 'title'),
    link: tag(b!, 'link'),
    description: tag(b!, 'description'),
    pubDate: tag(b!, 'pubDate'),
    guid: tag(b!, 'guid'),
  }));
}

function clean(s: string): string {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}
