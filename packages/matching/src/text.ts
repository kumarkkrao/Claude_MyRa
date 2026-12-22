/**
 * Text normalization shared with the database. normText must give the same result as the SQL
 * function public.norm_text, and normCompact the same as public.norm_compact, because generated
 * columns and indexes use the SQL versions and the scorer uses these.
 */

const SPECIAL: Record<string, string> = {
  ß: 'ss',
  æ: 'ae',
  Æ: 'AE',
  ø: 'o',
  Ø: 'O',
  œ: 'oe',
  Œ: 'OE',
  ł: 'l',
  Ł: 'L',
  đ: 'd',
  Đ: 'D',
  þ: 'th',
  Þ: 'TH',
};

export function unaccent(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[ßæÆøØœŒłŁđĐþÞ]/g, (c) => SPECIAL[c] ?? c);
}

/** Lower case, no accents, punctuation to spaces, single spaces. Null when nothing is left. */
export function normText(t: string | null | undefined): string | null {
  const s = unaccent(t ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return s === '' ? null : s;
}

/** Letters and digits only, upper case. Used for identifiers, lots and serial numbers. */
export function normCompact(t: string | null | undefined): string | null {
  const s = unaccent(t ?? '')
    .replace(/[^A-Za-z0-9]+/g, '')
    .toUpperCase();
  return s === '' ? null : s;
}

/** Trigrams as pg_trgm builds them: each word padded with two spaces in front and one behind. */
export function trigrams(t: string | null | undefined): Set<string> {
  const out = new Set<string>();
  const norm = normText(t);
  if (!norm) return out;
  for (const word of norm.split(' ')) {
    const w = `  ${word} `;
    for (let i = 0; i + 3 <= w.length; i++) out.add(w.slice(i, i + 3));
  }
  return out;
}

/** pg_trgm similarity(): shared trigrams over all trigrams. */
export function similarity(a: string | null | undefined, b: string | null | undefined): number {
  const ta = trigrams(a);
  const tb = trigrams(b);
  if (!ta.size || !tb.size) return 0;
  let shared = 0;
  for (const g of ta) if (tb.has(g)) shared++;
  return shared / (ta.size + tb.size - shared);
}

/**
 * How well the shorter text is contained in the longer one (share of its trigrams found there).
 * Recall notices often use long product names ("Creamy Peanut Butter, 16 oz glass jars") where
 * a user types "creamy peanut butter"; plain similarity would be low for an obvious match.
 */
export function containment(a: string | null | undefined, b: string | null | undefined): number {
  const ta = trigrams(a);
  const tb = trigrams(b);
  if (!ta.size || !tb.size) return 0;
  const [small, large] = ta.size <= tb.size ? [ta, tb] : [tb, ta];
  let shared = 0;
  for (const g of small) if (large.has(g)) shared++;
  return shared / small.size;
}

/** The similarity used for matching names: the better of plain similarity and containment. */
export function nameSimilarity(a: string | null | undefined, b: string | null | undefined): number {
  return Math.max(similarity(a, b), containment(a, b));
}
