import { type DateSpec, dateInSpec } from './dates';
import { type Identifier, sameIdentifier } from './identifiers';
import { type LotSpec, lotMatches } from './lots';
import { nameSimilarity } from './text';

/** Score bands and similarity thresholds (app_setting match.thresholds). */
export interface MatchThresholds {
  exact_min: number;
  likely_min: number;
  possible_min: number;
  fuzzy_name_similarity: number;
  fuzzy_brand_similarity: number;
}
/** Points per kind of evidence (app_setting match.weights). */
export interface MatchWeights {
  identifier: number;
  lot_in_range: number;
  date_in_range: number;
  brand: number;
  name: number;
}
export interface MatchSettings {
  thresholds: MatchThresholds;
  weights: MatchWeights;
  /** Alerting only: days after which a recall counts as old, per main category (see the domain package). */
  maxAgeDays?: Record<string, number | null>;
}

export const DEFAULT_SETTINGS: MatchSettings = {
  thresholds: {
    exact_min: 95,
    likely_min: 75,
    possible_min: 40,
    fuzzy_name_similarity: 0.6,
    fuzzy_brand_similarity: 0.7,
  },
  weights: { identifier: 75, lot_in_range: 25, date_in_range: 20, brand: 20, name: 30 },
};

export type ItemDateType = 'expiry' | 'best_before' | 'manufactured' | 'purchase';

/** What the scorer needs to know about one physical item a user owns. */
export interface MatchItem {
  brand: string | null;
  name: string;
  identifiers: Identifier[];
  lot: string | null;
  serial: string | null;
  dates: Partial<Record<ItemDateType, string | null>>;
}

/** One product listed in a recall. */
export interface MatchRecallProduct {
  brand: string | null;
  name: string | null;
  identifiers: Identifier[];
  lotSpecs: LotSpec[];
  dateSpecs: DateSpec[];
}

export type MatchLevel = 'exact' | 'likely' | 'possible' | 'not_affected';

export interface MatchResult {
  level: MatchLevel;
  score: number;
  /** Which fields agreed, e.g. ["identifier:GTIN", "lot"]. Shown to the user. */
  matchedFields: string[];
  /** Plain-language reason, shown in the console and on "not affected" matches. */
  reason: string;
}

/** "lot", "serial", "date:best_before" → "lot number", "serial number", "best before date". */
const label = (f: string) => (f.startsWith('date:') ? `${f.slice(5).replace('_', ' ')} date` : `${f} number`);

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(n)));

interface Evidence {
  inRange: string[];
  outOfRange: string[];
  missing: string[];
}

/** Compare the item's lot, serial and dates with what the recall lists. */
function rangeEvidence(
  item: MatchItem,
  rp: MatchRecallProduct,
): Evidence & { anySpec: boolean; all: boolean } {
  const ev: Evidence = { inRange: [], outOfRange: [], missing: [] };
  let anySpec = false;
  let all = false;
  for (const appliesTo of ['lot', 'serial'] as const) {
    const specs = rp.lotSpecs.filter((s) => s.appliesTo === appliesTo);
    if (!specs.length) continue;
    if (specs.some((s) => s.kind === 'all')) {
      all = true;
      continue;
    }
    anySpec = true;
    const value = appliesTo === 'lot' ? item.lot : item.serial;
    if (!value) ev.missing.push(appliesTo);
    else if (specs.some((s) => lotMatches(s, value))) ev.inRange.push(appliesTo);
    else ev.outOfRange.push(appliesTo);
  }
  const byType = new Map<string, DateSpec[]>();
  for (const s of rp.dateSpecs) byType.set(s.dateType, [...(byType.get(s.dateType) ?? []), s]);
  for (const [type, specs] of byType) {
    anySpec = true;
    const candidates: string[] =
      type === 'any'
        ? (['expiry', 'best_before'] as const).map((t) => item.dates[t]).filter((d): d is string => !!d)
        : type === 'sold'
          ? [item.dates.purchase].filter((d): d is string => !!d)
          : [item.dates[type as ItemDateType]].filter((d): d is string => !!d);
    const field = `date:${type}`;
    if (!candidates.length) ev.missing.push(field);
    else if (candidates.some((d) => specs.some((s) => dateInSpec(s, d)))) ev.inRange.push(field);
    else ev.outOfRange.push(field);
  }
  return { ...ev, anySpec, all };
}

/**
 * Score one item against one recalled product. Returns null when nothing links them.
 *
 * - exact: an identifier matches and the item's lot, serial or date is inside what the recall lists
 *   (or the recall covers all lots).
 * - likely: an identifier matches, but the item has no lot or date yet, or the recall lists none.
 * - possible: no identifier match, but brand and name are close.
 * - not_affected: the item's lot, serial or date is clearly outside every recalled range. Stored
 *   with its reason; never alerted.
 */
export function scoreMatch(
  item: MatchItem,
  rp: MatchRecallProduct,
  settings: MatchSettings = DEFAULT_SETTINGS,
): MatchResult | null {
  const { thresholds: th, weights: w } = settings;
  const idHit = item.identifiers.find((a) => rp.identifiers.some((b) => sameIdentifier(a, b)));
  const brandSim = item.brand && rp.brand ? nameSimilarity(item.brand, rp.brand) : 0;
  const nameSim = rp.name ? nameSimilarity(item.name, rp.name) : 0;
  const ev = rangeEvidence(item, rp);
  const matchedFields: string[] = [];
  if (idHit) matchedFields.push(`identifier:${idHit.type.toUpperCase()}`);
  if (brandSim >= th.fuzzy_brand_similarity) matchedFields.push('brand');
  if (nameSim >= th.fuzzy_name_similarity) matchedFields.push('name');
  matchedFields.push(...ev.inRange);

  if (!idHit) {
    const brandOk = !rp.brand || brandSim >= th.fuzzy_brand_similarity;
    // Without a brand on either side, a name alone is too weak to alert on.
    if (!(item.brand && rp.brand) || !brandOk || nameSim < th.fuzzy_name_similarity) return null;
    if (ev.outOfRange.length)
      return {
        level: 'not_affected',
        score: 0,
        matchedFields,
        reason: `Brand and name match, but the ${ev.outOfRange.map(label).join(' and ')} is outside the recalled range`,
      };
    const raw = (brandSim * w.brand + nameSim * w.name) / Math.max(1, w.brand + w.name);
    const score = clamp(
      th.possible_min + raw * (th.likely_min - 1 - th.possible_min),
      th.possible_min,
      th.likely_min - 1,
    );
    return {
      level: 'possible',
      score,
      matchedFields,
      reason: 'Brand and product name match closely; no identifier match',
    };
  }

  if (ev.outOfRange.length) {
    return {
      level: 'not_affected',
      score: 0,
      matchedFields,
      reason: `Same product, but the ${ev.outOfRange.map(label).join(' and ')} is outside what the recall lists`,
    };
  }
  // One piece of evidence inside the recalled range is enough for exact, even if another is missing.
  if (ev.all || ev.inRange.length) {
    const bonus =
      ev.inRange.reduce((sum, f) => sum + (f.startsWith('date:') ? w.date_in_range : w.lot_in_range), 0) ||
      w.lot_in_range;
    if (ev.all && !ev.inRange.length) matchedFields.push('all_lots');
    return {
      level: 'exact',
      score: clamp(w.identifier + bonus, th.exact_min, 100),
      matchedFields,
      reason: ev.inRange.length
        ? `Identifier matches and the ${ev.inRange.map(label).join(' and ')} is in the recalled range`
        : 'Identifier matches and the recall covers all lots',
    };
  }
  const nameBonus = (nameSim * w.name + brandSim * w.brand) / Math.max(1, w.name + w.brand);
  return {
    level: 'likely',
    score: clamp(
      th.likely_min + nameBonus * (th.exact_min - 1 - th.likely_min),
      th.likely_min,
      th.exact_min - 1,
    ),
    matchedFields,
    reason: ev.missing.length
      ? `Identifier matches; add the ${ev.missing.map(label).join(' or ')} to confirm`
      : 'Identifier matches; the recall lists no lots or dates',
  };
}

/** Best result over all products in a recall (a not_affected result only wins when nothing else matched). */
export function scoreRecall(
  item: MatchItem,
  products: MatchRecallProduct[],
  settings?: MatchSettings,
): (MatchResult & { productIndex: number }) | null {
  const rank: Record<MatchLevel, number> = { exact: 3, likely: 2, possible: 1, not_affected: 0 };
  let best: (MatchResult & { productIndex: number }) | null = null;
  products.forEach((p, i) => {
    const r = scoreMatch(item, p, settings);
    if (!r) return;
    if (
      !best ||
      rank[r.level] > rank[best.level] ||
      (rank[r.level] === rank[best.level] && r.score > best.score)
    )
      best = { ...r, productIndex: i };
  });
  return best;
}
