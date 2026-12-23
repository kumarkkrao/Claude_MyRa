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

const UNITS = 'fl oz|oz|ml|l|g|kg|mg|lb|lbs|ct|qt|pt|gal|pk|pack|count';
const SMALL_WORDS = new Set(['a', 'an', 'and', 'or', 'of', 'with', 'in', 'for', 'the', 'to', 'by']);

/**
 * The one way product brands and names are written in MERA: spaces tidied, sizes as "16 oz",
 * and text typed in ALL CAPS or all lower case put in Title Case ("CRUNCHWELL" → "Crunchwell").
 * Mixed case is kept as typed ("iPhone", "McCormick"). Matching ignores case anyway; this keeps the
 * catalogue readable and consistent.
 */
export function tidyProductText(t: string | null | undefined): string | null {
  let s = (t ?? '').replace(/\s+/g, ' ').trim();
  if (!s) return null;
  const letters = s.replace(/[^A-Za-z]/g, '');
  if (letters.length >= 4 && (letters === letters.toUpperCase() || letters === letters.toLowerCase())) {
    s = s
      .toLowerCase()
      .split(' ')
      .map((w, i) =>
        i > 0 && SMALL_WORDS.has(w)
          ? w
          : w.replace(/(^|[-/(&+])([a-z])/g, (_m, p: string, c: string) => p + c.toUpperCase()),
      )
      .join(' ');
  }
  // "16oz", "16 OZ", "16 Oz." → "16 oz"; "2x" pack counts are left alone.
  s = s.replace(
    new RegExp(`(\\d)\\s*(${UNITS})\\.?(?=$|[\\s,;)/])`, 'gi'),
    (_m, d: string, u: string) => `${d} ${u.toLowerCase()}`,
  );
  return s;
}
