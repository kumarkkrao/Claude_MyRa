import { isValidGtin } from './identifiers.js';

/** What a scanned code tells us about the product in hand. */
export interface ScannedCode {
  /** The raw text the scanner returned. */
  raw: string;
  /** GTIN-14 from a GS1 code (AI 01), or the UPC/EAN digits from a 1D barcode. */
  gtin: string | null;
  /** UPC-A or EAN-13 as printed (12 or 13 digits) when the GTIN has one. */
  barcode: string | null;
  lot: string | null;
  serial: string | null;
  /** YYYY-MM-DD; a GS1 day of 00 means the end of that month. */
  expiry: string | null;
  bestBefore: string | null;
  manufactured: string | null;
  /** US drug code inside a GTIN that starts with 03 (10 digits, no dashes). */
  ndc: string | null;
  /** A vehicle identification number (17 characters), e.g. from the door-frame barcode. */
  vin: string | null;
}

/** Fixed-length GS1 Application Identifiers (data length after the AI). Others run to a separator. */
const FIXED: Record<string, number> = {
  '00': 18,
  '01': 14,
  '02': 14,
  '11': 6,
  '12': 6,
  '13': 6,
  '15': 6,
  '16': 6,
  '17': 6,
  '20': 2,
};
const GS = '\x1d';

/**
 * Read a scanned code: a plain UPC/EAN, or a GS1 element string from a DataMatrix, GS1-128 or
 * GS1 QR code. Accepts the scanner's raw form (FNC1 as the GS character, optional "]d2" / "]C1" /
 * "]Q3" prefix) and the printed form with brackets ("(01)00312345678906(17)270131(10)A1B2").
 */
export function parseScannedCode(text: string, symbology?: string): ScannedCode {
  const raw = text;
  const out: ScannedCode = {
    raw,
    gtin: null,
    barcode: null,
    lot: null,
    serial: null,
    expiry: null,
    bestBefore: null,
    manufactured: null,
    ndc: null,
    vin: null,
  };
  const t = text.trim().replace(/^\][A-Za-z]\d/, '');
  // VIN barcodes often carry a leading "I" (import) marker: 18 characters.
  const vin = t
    .toUpperCase()
    .replace(/[\s-]/g, '')
    .replace(/^I(?=[A-HJ-NPR-Z0-9]{17}$)/, '');
  if (isVin(vin)) return { ...out, vin };
  let digits = t.replace(/[\s-]/g, '');
  if (/upc_?e/i.test(symbology ?? '') && /^\d{8}$/.test(digits)) digits = expandUpcE(digits) ?? digits;
  if (/^\d{8}$|^\d{12,14}$/.test(digits) && !t.includes('(') && !t.includes(GS) && isValidGtin(digits)) {
    return withGtin(out, digits);
  }
  const fields = t.startsWith('(') ? bracketed(t) : elementString(t.startsWith(GS) ? t.slice(1) : t);
  if (!fields) return out;
  for (const [ai, v] of fields) {
    if (ai === '01' || ai === '02') {
      if (isValidGtin(v)) withGtin(out, v);
    } else if (ai === '10') out.lot = v;
    else if (ai === '21') out.serial = v;
    else if (ai === '17') out.expiry = gs1Date(v);
    else if (ai === '15' || ai === '16') out.bestBefore = gs1Date(v);
    else if (ai === '11') out.manufactured = gs1Date(v);
  }
  return out;
}

function withGtin(out: ScannedCode, digits: string): ScannedCode {
  const g = digits.padStart(14, '0');
  out.gtin = g;
  // GTIN-14 with indicator 0: the UPC-A (leading 00) or EAN-13 (leading 0) printed on the pack.
  out.barcode = g.startsWith('00') ? g.slice(2) : g.startsWith('0') ? g.slice(1) : null;
  // US medicines: GTIN 003 + 10-digit NDC + check digit (the UPC is "3" + NDC + check).
  if (g.startsWith('003')) out.ndc = g.slice(3, 13);
  return out;
}

/** "(01)0031...(17)270131(10)A1B2" → AI/value pairs. */
function bracketed(t: string): [string, string][] | null {
  const parts = [...t.matchAll(/\((\d{2,4})\)([^(]*)/g)];
  return parts.length ? parts.map((m) => [m[1]!, m[2]!.trim()]) : null;
}

/** Raw GS1 element string: fixed-length AIs run on; variable ones end at GS or the end. */
function elementString(t: string): [string, string][] | null {
  const out: [string, string][] = [];
  let i = 0;
  while (i < t.length) {
    if (t[i] === GS) {
      i++;
      continue;
    }
    const ai2 = t.slice(i, i + 2);
    if (!/^\d\d$/.test(ai2)) return out.length ? out : null;
    if (FIXED[ai2] !== undefined) {
      const v = t.slice(i + 2, i + 2 + FIXED[ai2]!);
      out.push([ai2, v]);
      i += 2 + FIXED[ai2]!;
      continue;
    }
    // Three- and four-digit AIs used on consumer goods: 240/241/250/400 (variable), 310x-369x (6 digits).
    let ai = ai2;
    if (/^3[1-6]/.test(ai2)) {
      ai = t.slice(i, i + 4);
      out.push([ai, t.slice(i + 4, i + 10)]);
      i += 10;
      continue;
    }
    if (/^(24|25|40|41|42|70|71|72|80|81)/.test(ai2)) ai = t.slice(i, i + 3);
    if (/^(70|80)/.test(ai2)) ai = t.slice(i, i + 4);
    const start = i + ai.length;
    const end = t.indexOf(GS, start);
    out.push([ai, t.slice(start, end === -1 ? undefined : end)]);
    i = end === -1 ? t.length : end + 1;
  }
  return out.length ? out : null;
}

/** GS1 YYMMDD (DD 00 = last day of the month). Years 51-99 are 1951-1999, per the GS1 rule of thumb. */
function gs1Date(v: string): string | null {
  const m = /^(\d\d)(\d\d)(\d\d)$/.exec(v);
  if (!m) return null;
  const yy = +m[1]!;
  const y = yy >= 51 ? 1900 + yy : 2000 + yy;
  const mo = +m[2]!;
  if (mo < 1 || mo > 12) return null;
  const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  const d = +m[3]! === 0 ? last : +m[3]!;
  if (d > last) return null;
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** UPC-E (8 digits, zeros suppressed) → the UPC-A it stands for, or null if it is not valid. */
export function expandUpcE(code: string): string | null {
  if (!/^[01]\d{7}$/.test(code)) return null;
  const [ns, d1, d2, d3, d4, d5, d6, check] = code.split('');
  const m = d6!;
  const body =
    m === '0' || m === '1' || m === '2'
      ? `${ns}${d1}${d2}${m}0000${d3}${d4}${d5}`
      : m === '3'
        ? `${ns}${d1}${d2}${d3}00000${d4}${d5}`
        : m === '4'
          ? `${ns}${d1}${d2}${d3}${d4}00000${d5}`
          : `${ns}${d1}${d2}${d3}${d4}${d5}0000${m}`;
  const upcA = body + check;
  return isValidGtin(upcA) ? upcA : null;
}

const VIN_VALUES: Record<string, number> = Object.fromEntries(
  [...'ABCDEFGHJKLMNPRSTUVWXYZ'].map((c) => [
    c,
    [1, 2, 3, 4, 5, 6, 7, 8, 1, 2, 3, 4, 5, 7, 9, 2, 3, 4, 5, 6, 7, 8, 9][
      'ABCDEFGHJKLMNPRSTUVWXYZ'.indexOf(c)
    ]!,
  ]),
);
const VIN_WEIGHTS = [8, 7, 6, 5, 4, 3, 2, 10, 0, 9, 8, 7, 6, 5, 4, 3, 2];

/**
 * A 17-character VIN (no I, O or Q) with letters and digits. North American VINs (first character 1-5)
 * must also pass their check digit (position 9); others have none to check.
 */
export function isVin(v: string): boolean {
  if (!/^[A-HJ-NPR-Z0-9]{17}$/.test(v) || !/[A-Z]/.test(v) || !/\d/.test(v)) return false;
  if (!/^[1-5]/.test(v)) return true;
  const sum = [...v].reduce(
    (acc, c, i) => acc + (/\d/.test(c) ? Number(c) : VIN_VALUES[c]!) * VIN_WEIGHTS[i]!,
    0,
  );
  const check = sum % 11 === 10 ? 'X' : String(sum % 11);
  return v[8] === check;
}
