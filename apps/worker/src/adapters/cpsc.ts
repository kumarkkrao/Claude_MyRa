import type { NormalizedRecall } from '@mera/domain';
import { barcodesInText, companyName, getJson, ymd, type SourceAdapter } from './types.js';

/** One recall of the CPSC Recalls REST API (saferproducts.gov/RestWebServices/Recall). */
export interface CpscRecall {
  RecallID: number;
  RecallNumber?: string;
  RecallDate?: string;
  LastPublishDate?: string;
  Title?: string;
  Description?: string;
  URL?: string;
  ConsumerContact?: string;
  Products?: {
    Name?: string;
    Description?: string;
    Model?: string;
    Type?: string;
    CategoryID?: string;
    NumberOfUnits?: string;
  }[];
  Manufacturers?: { Name?: string }[];
  Retailers?: { Name?: string }[];
  Importers?: { Name?: string }[];
  Distributors?: { Name?: string }[];
  Hazards?: { Name?: string }[];
  Remedies?: { Name?: string }[];
  ProductUPCs?: { UPC?: string }[];
  Injuries?: { Name?: string }[];
}

const names = (xs: { Name?: string }[] | undefined) =>
  (xs ?? []).map((x) => x.Name?.trim()).filter((x): x is string => !!x);

/** "Models 1234 and 5678", "1234, 5678" → ["1234", "5678"]. Words without a digit are not models. */
export function modelNumbers(text: string | null | undefined): string[] {
  if (!text) return [];
  return [
    ...new Set(
      text
        .replace(/\b(?:model|models|model numbers?|item|items|nos?\.?|#)\b[:#]?/gi, ' ')
        .split(/\s*(?:,|;|\band\b|&|\/|\s{2,})\s*/i)
        .map((s) => s.trim().replace(/[.)\s]+$/, ''))
        .filter((s) => /\d/.test(s) && /^[A-Za-z0-9][A-Za-z0-9 .\-_]{1,40}$/.test(s)),
    ),
  ];
}

const SKIP = /^(?:numbers?|nos?\.?|#|:|is|are|includes?)$/i;

/**
 * Codes written after a label in free text: "model numbers P100, P160 and P200", "model number
 * “OC-H01” on the underside", "SKU ARCI1106". Reading stops at the first ordinary word, so
 * "Model Year 2024" and "model blade includes" give nothing.
 */
export function codesAfter(text: string | null | undefined, label: 'model' | 'sku'): string[] {
  if (!text) return [];
  const re = label === 'model' ? /\bmodels?\b/gi : /\b(?:sku|item)s?\b/gi;
  const out = new Set<string>();
  for (const m of text.matchAll(re)) {
    const rest = text.slice(m.index! + m[0].length, m.index! + m[0].length + 200);
    const tokens = rest.split(/[\s,;()]+|\band\b|\bor\b|&/i).filter(Boolean);
    let started = false;
    for (const raw of tokens) {
      const tok = raw.replace(/^[\s:#"“”'‘’]+|[\s.:"“”'‘’]+$/g, '');
      if (!tok) continue;
      if (!started && SKIP.test(tok)) continue;
      if (/\d/.test(tok) && /^[A-Za-z0-9][A-Za-z0-9./_-]{1,40}$/.test(tok)) {
        out.add(tok);
        started = true;
        continue;
      }
      break;
    }
  }
  return [...out];
}

/**
 * US Consumer Product Safety Commission recalls (toys, baby gear, appliances, electronics ...).
 * Free, no key. Records are fetched by last publish date, so changed recalls come back too.
 */
export const cpscRecalls: SourceAdapter = {
  key: 'cpsc_recalls',
  // About 300 recalls a year; consumer products from before 1990 are out of scope by default.
  history: { from: '1990-01-01', windowDays: 365 },
  async fetchRecords(ctx) {
    const base = String(ctx.config.endpoint ?? 'https://www.saferproducts.gov/RestWebServices/Recall');
    const url = `${base}?format=json&LastPublishDateStart=${ymd(ctx.since)}&LastPublishDateEnd=${ymd(ctx.now)}`;
    const rows = (await getJson<CpscRecall[]>(ctx.fetch, url, 60_000)) ?? [];
    return rows.map((r) => ({ id: String(r.RecallNumber || r.RecallID), payload: r }));
  },
  normalize(record) {
    const r = record.payload as CpscRecall;
    if (!r.RecallID || !r.Title) return null;
    const brand = companyName(
      names(r.Manufacturers)[0] ?? names(r.Importers)[0] ?? names(r.Distributors)[0] ?? null,
    );
    const upcs = [
      ...new Set([
        ...(r.ProductUPCs ?? []).map((u) => u.UPC?.replace(/\D/g, '') ?? ''),
        ...barcodesInText(r.Description),
      ]),
    ].filter((u) => /^\d{8}$|^\d{12,14}$/.test(u));
    const products: NormalizedRecall['products'] = (
      r.Products?.length ? r.Products : [{ Name: r.Title }]
    ).map((p) => ({
      brand,
      name: (p.Name ?? r.Title!).slice(0, 1000),
      description: p.Description?.slice(0, 5000) ?? null,
      identifiers: [
        ...upcs.map((value) => ({ type: 'UPC', value })),
        ...[...new Set([...modelNumbers(p.Model), ...codesAfter(r.Description, 'model')])].map((value) => ({
          type: 'MODEL',
          value,
        })),
        ...codesAfter(r.Description, 'sku').map((value) => ({ type: 'SKU', value })),
      ].slice(0, 50),
    }));
    return {
      sourceReference: String(r.RecallNumber || r.RecallID),
      title: r.Title.slice(0, 1000),
      description:
        [r.Description, r.ConsumerContact && `Contact: ${r.ConsumerContact}`]
          .filter(Boolean)
          .join('\n\n')
          .slice(0, 20000) || null,
      hazard: names(r.Hazards).join('\n').slice(0, 5000) || null,
      remedy: names(r.Remedies).join('\n').slice(0, 5000) || null,
      severity: 'unknown',
      status: 'ongoing',
      officialUrl: r.URL || null,
      publishedAt: r.RecallDate?.slice(0, 10) ?? null,
      countries: ['US'],
      categoryKeys: [],
      products,
    };
  },
};
