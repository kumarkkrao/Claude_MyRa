import { parseDateText, parseLotText } from '@mera/matching';
import type { NormalizedRecall } from '@mera/domain';
import { barcodesInText, companyName, getJson, lotTextIn, type SourceAdapter } from './types.js';

/** One record of https://api.fda.gov/food/enforcement.json (fields as documented by openFDA). */
export interface OpenFdaEnforcement {
  recall_number: string;
  event_id?: string;
  status?: string;
  classification?: string;
  product_type?: string;
  recalling_firm?: string;
  product_description?: string;
  code_info?: string;
  reason_for_recall?: string;
  distribution_pattern?: string;
  product_quantity?: string;
  recall_initiation_date?: string;
  report_date?: string;
  termination_date?: string;
  voluntary_mandated?: string;
  country?: string;
}

/** parseLotText reads the lots after a label, so the label goes back in front. */
const lotSpecsIn = (t: string | null) => (t ? parseLotText(t === 'all lots' ? t : `Lot ${t}`) : []);

const yyyymmdd = (d: Date) => d.toISOString().slice(0, 10).replaceAll('-', '');
const isoFrom = (s: string | undefined) =>
  s && /^\d{8}$/.test(s) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}` : null;

const SEVERITY: Record<string, NormalizedRecall['severity']> = {
  'class i': 'class_i',
  'class ii': 'class_ii',
  'class iii': 'class_iii',
};

/** The product's name: the description's first phrase, without the barcode and pack size. */
function productName(description: string): string {
  const first =
    description.split(/(?<=\w)\.\s|;|\bUPC\b|\bNet\s*W(?:t|eight)\b|\bitem\b|\bsku\b/i)[0] ?? description;
  return first
    .replace(/\s+/g, ' ')
    .replace(/[,\s]+$/, '')
    .trim()
    .slice(0, 300);
}

/**
 * openFDA food enforcement reports (US FDA). Free, no key needed (an optional key in
 * OPENFDA_API_KEY raises the daily limit). Records are fetched by report date, newest first.
 */
export const openFdaEnforcement: SourceAdapter = {
  key: 'openfda_enforcement',
  async fetchRecords(ctx) {
    const base = String(ctx.config.endpoint ?? 'https://api.fda.gov/food/enforcement.json');
    const pageSize = Number(ctx.config.page_size ?? 100);
    const maxRecords = Number(ctx.config.max_records ?? 2000);
    const key = process.env.OPENFDA_API_KEY;
    const out: { id: string; payload: unknown }[] = [];
    for (let skip = 0; skip < maxRecords; skip += pageSize) {
      const search = `report_date:[${yyyymmdd(ctx.since)}+TO+${yyyymmdd(ctx.now)}]`;
      const url = `${base}?search=${search}&sort=report_date:desc&limit=${pageSize}&skip=${skip}${key ? `&api_key=${key}` : ''}`;
      const page = await getJson<{ meta?: { results?: { total?: number } }; results?: OpenFdaEnforcement[] }>(
        ctx.fetch,
        url,
      );
      const results = page?.results ?? [];
      for (const r of results) out.push({ id: r.recall_number, payload: r });
      const total = page?.meta?.results?.total ?? 0;
      if (results.length < pageSize || skip + pageSize >= total) break;
    }
    return out;
  },
  normalize(record, ctx) {
    const r = record.payload as OpenFdaEnforcement;
    if (!r.recall_number || !r.product_description) return null;
    const description = r.product_description;
    const codes = r.code_info ?? '';
    const name = productName(description);
    const template = ctx.config.notice_url_template as string | undefined;
    return {
      sourceReference: r.recall_number,
      title: `${companyName(r.recalling_firm) ?? 'Product'} recalls ${name}`.slice(0, 1000),
      description: [
        description,
        codes && `Codes: ${codes}`,
        r.distribution_pattern && `Distribution: ${r.distribution_pattern}`,
      ]
        .filter(Boolean)
        .join('\n\n')
        .slice(0, 20000),
      hazard: r.reason_for_recall?.slice(0, 5000) ?? null,
      remedy: null,
      severity: SEVERITY[(r.classification ?? '').toLowerCase()] ?? 'unknown',
      severityRaw: r.classification ?? null,
      status:
        r.status?.toLowerCase() === 'terminated'
          ? 'terminated'
          : r.status?.toLowerCase() === 'completed'
            ? 'completed'
            : 'ongoing',
      officialUrl: template
        ? template
            .replace('{recall_number}', encodeURIComponent(r.recall_number))
            .replace('{event_id}', r.event_id ?? '')
        : null,
      publishedAt: isoFrom(r.report_date) ?? isoFrom(r.recall_initiation_date),
      countries: ['US'],
      categoryKeys: ['food'],
      products: [
        {
          brand: companyName(r.recalling_firm),
          name,
          description: description.slice(0, 5000),
          categoryKey: 'food',
          identifiers: barcodesInText(`${description} ${codes}`).map((value) => ({ type: 'UPC', value })),
          lotSpecs: lotSpecsIn(lotTextIn(codes) ?? lotTextIn(description)),
          dateSpecs: parseDateText(codes),
        },
      ],
    };
  },
};
