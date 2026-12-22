import { normCompact } from './text';

/** Which lots, serial numbers or models a recall covers. Mirrors table recall_lot_spec. */
export interface LotSpec {
  appliesTo: 'lot' | 'serial' | 'model';
  kind: 'exact' | 'list' | 'prefix' | 'numeric_range' | 'pattern' | 'all';
  values?: string[];
  rangePrefix?: string | null;
  rangeStart?: number | null;
  rangeEnd?: number | null;
  pattern?: string | null;
  rawText?: string | null;
}

/** Does a lot (or serial, or model) fall inside the spec? Values are compared in compact form. */
export function lotMatches(spec: LotSpec, raw: string | null | undefined): boolean {
  if (spec.kind === 'all') return true;
  const lot = normCompact(raw);
  if (!lot) return false;
  switch (spec.kind) {
    case 'exact':
    case 'list':
      return (spec.values ?? []).some((v) => normCompact(v) === lot);
    case 'prefix':
      return (spec.values ?? []).some((v) => {
        const p = normCompact(v);
        return !!p && lot.startsWith(p);
      });
    case 'numeric_range': {
      const prefix = normCompact(spec.rangePrefix) ?? '';
      if (!lot.startsWith(prefix)) return false;
      const rest = lot.slice(prefix.length);
      if (!/^\d+$/.test(rest)) return false;
      const n = Number(rest);
      return (
        (spec.rangeStart == null || n >= spec.rangeStart) && (spec.rangeEnd == null || n <= spec.rangeEnd)
      );
    }
    case 'pattern':
      try {
        return spec.pattern ? new RegExp(`^(?:${spec.pattern})$`, 'i').test(lot) : false;
      } catch {
        return false;
      }
  }
}

function rangeSpec(a: string, b: string, appliesTo: LotSpec['appliesTo'], raw: string): LotSpec | null {
  const ca = normCompact(a);
  const cb = normCompact(b);
  if (!ca || !cb) return null;
  const ma = /^([A-Z]*?)(\d+)$/.exec(ca);
  const mb = /^([A-Z]*?)(\d+)$/.exec(cb);
  if (!ma || !mb) return null;
  // "A1240-1250" means A1240 to A1250.
  const prefix = ma[1]!;
  if (mb[1] && mb[1] !== prefix) return null;
  const start = Number(ma[2]);
  const end = Number(mb[2]);
  if (end < start) return null;
  return {
    appliesTo,
    kind: 'numeric_range',
    rangePrefix: prefix || null,
    rangeStart: start,
    rangeEnd: end,
    rawText: raw,
  };
}

/**
 * Read lot or serial numbers out of recall text, e.g. "Lot numbers 1234, 1235 and A1240-A1250".
 * Returns no specs when the text names none. "All lots" produces an 'all' spec.
 */
export function parseLotText(
  text: string | null | undefined,
  appliesTo: LotSpec['appliesTo'] = 'lot',
): LotSpec[] {
  if (!text) return [];
  const label = appliesTo === 'serial' ? 'serial' : appliesTo === 'model' ? 'model' : 'lot|batch';
  if (new RegExp(`\\ball\\s+(?:${label})s?\\b`, 'i').test(text) && appliesTo !== 'model')
    return [{ appliesTo, kind: 'all', rawText: text }];
  const specs: LotSpec[] = [];
  const re = new RegExp(
    `\\b(?:${label})(?:\\s*(?:numbers?|nos?\\.?|codes?|#|:))*\\s*[:#]?\\s*([^.\\n]*?)(?=(?:\\.\\s|\\.$|\\n|$|\\b(?:best|use|exp|sell|upc|ndc|model|size|net)\\b))`,
    'gi',
  );
  for (const m of text.matchAll(re)) {
    const body = (m[1] ?? '').trim();
    if (!body) continue;
    const exact: string[] = [];
    // Join "1240 through 1250" into "1240-1250", then every comma, "and", "or" or space separates lots.
    const joined = body.replace(/\s*(?:–|—|\bthrough\b|\bthru\b|\bto\b)\s*/gi, '-').replace(/\s*-\s*/g, '-');
    for (const part of joined.split(/\s*(?:,|;|&|\band\b|\bor\b|\s)\s*/i)) {
      const token = part.trim().replace(/^#/, '');
      if (!token) continue;
      const range = /^([A-Za-z0-9]+)-([A-Za-z0-9]+)$/.exec(token);
      if (range) {
        const spec = rangeSpec(range[1]!, range[2]!, appliesTo, token);
        if (spec) {
          specs.push(spec);
          continue;
        }
      }
      // A lot is one token with at least one digit; words like "the" or "below" are not lots.
      if (/^[A-Za-z0-9][A-Za-z0-9-]*$/.test(token) && /\d/.test(token)) exact.push(token);
    }
    if (exact.length)
      specs.push({ appliesTo, kind: exact.length === 1 ? 'exact' : 'list', values: exact, rawText: body });
  }
  return specs;
}
