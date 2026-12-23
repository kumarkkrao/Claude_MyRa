import type { NormalizedRecall } from '@mera/domain';
import { parseDateLoose, parseDateText } from '@mera/matching';
import { lotSpecsIn } from './openfda.js';
import { barcodesInText, companyName, getJson, lotTextIn, type SourceAdapter } from './types.js';

/**
 * USDA Food Safety and Inspection Service: meat, poultry and egg products (FDA covers other food).
 * The API returns every recall and public health alert in one list (English and Spanish rows), so
 * each run reads it all and keeps the rows changed since the last run.
 *
 * UNVERIFIED: USDA's site refuses requests from Mera's build environment, so field names follow
 * USDA's published API documentation and must be checked against a live response (SOURCES.md).
 */
export const fsisRecalls: SourceAdapter = {
  key: 'fsis_recalls',
  async fetchRecords(ctx) {
    const url = String(ctx.config.endpoint ?? 'https://www.fsis.usda.gov/fsis/api/recall/v/1');
    const rows = (await getJson<FsisRecall[]>(ctx.fetch, url, 60_000)) ?? [];
    if (!Array.isArray(rows)) throw new Error('USDA returned something other than a list of recalls');
    const since = ctx.since.getTime();
    return rows
      .filter((r) => (r.langcode ?? 'English') === 'English' && r.field_recall_number)
      .filter((r) => {
        const changed = dateOf(r.field_last_modified_date) ?? dateOf(r.field_recall_date);
        return (
          !changed ||
          (Date.parse(changed) >= since - 86_400_000 && Date.parse(changed) <= ctx.now.getTime() + 86_400_000)
        );
      })
      .map((r) => ({ id: r.field_recall_number!, payload: r }));
  },
  normalize(record) {
    const r = record.payload as FsisRecall;
    if (!r.field_recall_number || !r.field_title) return null;
    const items = text(r.field_product_items);
    const summary = text(r.field_summary);
    const company = companyName(text(r.field_establishment) || null);
    const products = items
      .split(/\n|(?<=\.)\s+(?=\d+(?:\.\d+)?[- ](?:oz|lb|pound|ounce|g)\b)/i)
      .map((p) => p.replace(/^[-•*\s]+/, '').trim())
      .filter((p) => p.length > 3)
      .slice(0, 50);
    const closed = text(r.field_archive_recall) === 'True' || !!text(r.field_closed_date);
    return {
      sourceReference: r.field_recall_number,
      title: text(r.field_title).slice(0, 1000),
      description:
        [summary, items && `Products: ${items}`].filter(Boolean).join('\n\n').slice(0, 20000) || null,
      hazard: text(r.field_recall_reason) || null,
      severity: SEVERITY[text(r.field_risk_level).toLowerCase()] ?? 'unknown',
      severityRaw: text(r.field_recall_classification) || text(r.field_risk_level) || null,
      status: closed ? 'completed' : 'ongoing',
      officialUrl: 'https://www.fsis.usda.gov/recalls',
      publishedAt: dateOf(r.field_recall_date),
      countries: ['US'],
      categoryKeys: ['food'],
      products: (products.length ? products : [text(r.field_title)]).map((p) => ({
        brand: company,
        name: p.slice(0, 1000),
        identifiers: barcodesInText(p).map((value) => ({ type: 'UPC', value })),
        lotSpecs: lotSpecsIn(lotTextIn(p)),
        dateSpecs: parseDateText(p),
      })),
    } satisfies NormalizedRecall;
  },
};

interface FsisRecall {
  field_title?: string;
  field_recall_number?: string;
  field_recall_date?: string;
  field_last_modified_date?: string;
  field_closed_date?: string;
  field_archive_recall?: string;
  field_establishment?: string;
  field_product_items?: string;
  field_summary?: string;
  field_recall_reason?: string;
  field_recall_classification?: string;
  field_risk_level?: string;
  langcode?: string;
}

const SEVERITY: Record<string, NormalizedRecall['severity']> = {
  'high - class i': 'class_i',
  high: 'high',
  'medium - class ii': 'class_ii',
  medium: 'medium',
  'low - class iii': 'class_iii',
  low: 'low',
};

function text(v: unknown): string {
  return typeof v === 'string'
    ? v
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/[ \t]+/g, ' ')
        .trim()
    : '';
}

function dateOf(v: unknown): string | null {
  const t = text(v);
  return t ? (parseDateLoose(t.slice(0, 10))?.from ?? parseDateLoose(t)?.from ?? null) : null;
}
