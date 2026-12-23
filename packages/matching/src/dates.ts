/** Date ranges a recall covers. Mirrors table recall_date_spec. Dates are ISO yyyy-mm-dd. */
export interface DateSpec {
  dateType: 'expiry' | 'best_before' | 'manufactured' | 'sold' | 'any';
  from: string | null;
  to: string | null;
  rawText?: string | null;
}

export function dateInSpec(spec: DateSpec, date: string): boolean {
  return (!spec.from || date >= spec.from) && (!spec.to || date <= spec.to);
}

const MONTHS: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  sept: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

const pad = (n: number) => String(n).padStart(2, '0');
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const fullYear = (y: number) => (y < 100 ? 2000 + y : y);

function iso(y: number, m: number, d: number): string | null {
  // Years outside 1900-2199 are typos in the source ("Best By 8/22/205"), not dates.
  if (y < 1900 || y > 2199 || m < 1 || m > 12 || d < 1 || d > lastDay(y, m)) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

/**
 * One date as the first and last day it can mean: "01/15/2027" is one day, "01/2027" or
 * "January 2027" is the whole month. US order (month first) for slashed dates.
 */
export function parseDateLoose(text: string): { from: string; to: string } | null {
  const t = text.trim().replace(/,/g, ' ').replace(/\s+/g, ' ');
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
  if (m) {
    const d = iso(+m[1]!, +m[2]!, +m[3]!);
    return d ? { from: d, to: d } : null;
  }
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/.exec(t);
  if (m) {
    const d = iso(fullYear(+m[3]!), +m[1]!, +m[2]!);
    return d ? { from: d, to: d } : null;
  }
  m = /^(\d{1,2})[/.-](\d{4})$/.exec(t);
  if (m) {
    const y = +m[2]!;
    const mo = +m[1]!;
    const a = iso(y, mo, 1);
    return a ? { from: a, to: iso(y, mo, lastDay(y, mo))! } : null;
  }
  m = /^([A-Za-z]{3,9})\.? (\d{1,2}) (\d{4})$/.exec(t);
  if (m) {
    const mo = MONTHS[m[1]!.slice(0, 4).toLowerCase()] ?? MONTHS[m[1]!.slice(0, 3).toLowerCase()];
    const d = mo ? iso(+m[3]!, mo, +m[2]!) : null;
    return d ? { from: d, to: d } : null;
  }
  m = /^(\d{1,2}) ([A-Za-z]{3,9})\.? (\d{4})$/.exec(t);
  if (m) {
    const mo = MONTHS[m[2]!.slice(0, 3).toLowerCase()];
    const d = mo ? iso(+m[3]!, mo, +m[1]!) : null;
    return d ? { from: d, to: d } : null;
  }
  m = /^([A-Za-z]{3,9})\.? (\d{4})$/.exec(t);
  if (m) {
    const mo = MONTHS[m[1]!.slice(0, 3).toLowerCase()];
    if (!mo) return null;
    const y = +m[2]!;
    const a = iso(y, mo, 1);
    return a ? { from: a, to: iso(y, mo, lastDay(y, mo))! } : null;
  }
  return null;
}

const DATE = String.raw`(?:\d{4}-\d{1,2}-\d{1,2}|\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}|\d{1,2}[/.-]\d{4}|[A-Za-z]{3,9}\.? \d{1,2},? \d{4}|\d{1,2} [A-Za-z]{3,9}\.? \d{4}|[A-Za-z]{3,9}\.? \d{4})`;

const LABELS: { re: RegExp; type: DateSpec['dateType'] }[] = [
  { re: /\b(?:best[\s-]*(?:if[\s-]*used[\s-]*)?(?:by|before)|bb)\b/i, type: 'best_before' },
  { re: /\b(?:use[\s-]*by|exp(?:iration|iry)?\.?(?:\s*dates?)?|expires?)\b/i, type: 'expiry' },
  { re: /\b(?:sell[\s-]*by|sold|purchased)\b/i, type: 'sold' },
  { re: /\b(?:manufactured|production|produced|packed|pack\s*dates?|made)\b/i, type: 'manufactured' },
];

/**
 * Read date ranges out of recall text: "best by dates 01/15/2027 through 03/01/2027",
 * "Use by June 2027", "expiration date 2027-02-01". Each labelled date or range becomes a spec.
 */
export function parseDateText(text: string | null | undefined): DateSpec[] {
  if (!text) return [];
  const specs: DateSpec[] = [];
  for (const { re, type } of LABELS) {
    const label = new RegExp(re.source, 'gi');
    for (const lm of text.matchAll(label)) {
      const after = text.slice((lm.index ?? 0) + lm[0].length, (lm.index ?? 0) + lm[0].length + 120);
      const range = new RegExp(
        String.raw`^[^0-9A-Za-z]*(?:dates?\s*)?(?:of\s*|:|between\s*|from\s*)*(${DATE})(?:\s*(?:-|–|—|to|through|thru|and)\s*(${DATE}))?`,
        'i',
      ).exec(after);
      if (!range) continue;
      const a = parseDateLoose(range[1]!);
      const b = range[2] ? parseDateLoose(range[2]) : null;
      if (!a) continue;
      specs.push({ dateType: type, from: a.from, to: (b ?? a).to, rawText: range[0].trim() });
    }
  }
  return specs;
}
