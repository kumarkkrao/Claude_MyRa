import type { NormalizedRecall } from '@mera/domain';

export interface RawRecord {
  /** The source's own id for this record (recall number, campaign number ...). */
  id: string;
  payload: unknown;
}

export interface FetchContext {
  /** Fetch records published or changed since this time. */
  since: Date;
  now: Date;
  /** Non-secret options from recall_source.config (page sizes, endpoints). */
  config: Record<string, unknown>;
  /** What the run asked for (manual runs, immediate vehicle lookups, simulations). */
  payload: Record<string, unknown>;
  /** Injected so tests run without the network. */
  fetch: typeof fetch;
  /** Vehicles (make|model|year) users have, for sources searched per vehicle. */
  watchedVehicles: () => Promise<string[]>;
  log: (msg: string, extra?: Record<string, unknown>) => void;
}

export interface SourceAdapter {
  key: string;
  fetchRecords(ctx: FetchContext): Promise<RawRecord[]>;
  /** For loading history: the earliest records the source holds and the window per run. Absent: no history. */
  history?: { from: string; windowDays: number };
  /** One raw record → one recall, or null to skip it (with the reason logged by the caller). */
  normalize(record: RawRecord, ctx: Pick<FetchContext, 'config'>): NormalizedRecall | null;
}

export class SourceHttpError extends Error {
  constructor(
    readonly status: number,
    readonly url: string,
    body: string,
  ) {
    super(`HTTP ${status} from ${new URL(url).host}: ${body.slice(0, 300)}`);
  }
}

/** GET JSON with a timeout; 404 is returned as null because several APIs use it for "no results". */
export async function getJson<T>(f: typeof fetch, url: string, timeoutMs = 30_000): Promise<T | null> {
  const res = await f(url, {
    headers: { accept: 'application/json', 'user-agent': 'Mera-recall-checker/0.1' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new SourceHttpError(res.status, url, await res.text());
  return (await res.json()) as T;
}

export const ymd = (d: Date) => d.toISOString().slice(0, 10);

/** "Acme Foods, Inc." → "Acme Foods" (company suffixes say nothing about the brand). */
export function companyName(name: string | null | undefined): string | null {
  if (!name) return null;
  const s = name
    .replace(/\s*\(.*?\)\s*/g, ' ')
    .replace(
      /[,.]?\s*\b(inc|incorporated|llc|l\.l\.c|ltd|limited|co|corp|corporation|company|usa|us|lp|plc)\b\.?/gi,
      '',
    )
    .replace(/[\s,.]+$/g, '')
    .trim();
  return s || name.trim();
}

/** UPC/EAN barcodes written in free text ("UPC 0 41220 87654 3", "UPC: 041220876543"). */
export function barcodesInText(text: string | null | undefined): string[] {
  if (!text) return [];
  const out = new Set<string>();
  const re =
    /\b(?:UPC|EAN|GTIN|barcode)s?\s*(?:code|codes|number|numbers|#|no\.?)?\s*[:#]?\s*((?:\d[\d\s-]{6,20}\d)(?:\s*(?:,|and|&|\/)\s*\d[\d\s-]{6,20}\d)*)/gi;
  for (const m of text.matchAll(re)) {
    for (const part of m[1]!.split(/\s*(?:,|and|&|\/)\s*/)) {
      const digits = part.replace(/[\s-]/g, '');
      if (/^\d{8}$|^\d{12,14}$/.test(digits)) out.add(digits);
    }
  }
  return [...out];
}

const LOT_LABEL = /\b(?:lot|batch)(?:\s*(?:codes?|numbers?|nos?\.?|#))?s?\s*[:#.]?\s*/gi;
const STOP =
  /\b(?:best\s*(?:by|before|if used by)|use\s*by|exp(?:iry|iration)?(?:\s*date)?|sell\s*by|bb|upc|ean|manufactured|mfg|packed|sku|item|model|due\s+to|because)\b|[;\n)]/i;

/**
 * The lot part of free text such as "Lot Codes: 1234, 1235; Best By 01/15/2027". Everything after a
 * lot label up to the next label (or ; or a new line). "All lots" is kept as such.
 */
export function lotTextIn(text: string | null | undefined): string | null {
  if (!text) return null;
  if (/\ball\s+(?:lots|lot\s+codes|codes|products)\b/i.test(text)) return 'all lots';
  const parts: string[] = [];
  for (const m of text.matchAll(LOT_LABEL)) {
    const rest = text.slice(m.index! + m[0].length);
    const stop = rest.search(STOP);
    const part = (stop >= 0 ? rest.slice(0, stop) : rest).replace(/[.,\s]+$/, '').trim();
    if (/\d/.test(part)) parts.push(part);
  }
  return parts.length ? parts.join(', ') : null;
}
