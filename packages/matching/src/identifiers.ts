import { normCompact } from './text';

/**
 * Identifier types and their normalized forms. Values of one family compare with each other:
 * a UPC on the package matches an EAN or GTIN-14 in a recall for the same product.
 */
export const IDENTIFIER_TYPES = [
  'UPC',
  'EAN',
  'GTIN',
  'ISBN',
  'NDC',
  'VIN',
  'MODEL',
  'MPN',
  'SKU',
  'ASIN',
  'VEHICLE',
  'OTHER',
] as const;
export type IdentifierType = (typeof IDENTIFIER_TYPES)[number];

export type IdentifierFamily = 'GTIN' | 'NDC' | 'VIN' | 'MODEL' | 'VEHICLE' | 'SKU' | 'OTHER';

export function identifierFamily(type: string): IdentifierFamily {
  switch (type.toUpperCase()) {
    case 'UPC':
    case 'EAN':
    case 'GTIN':
    case 'ISBN':
      return 'GTIN';
    case 'NDC':
      return 'NDC';
    case 'VIN':
      return 'VIN';
    case 'MODEL':
    case 'MPN':
      return 'MODEL';
    case 'VEHICLE':
      return 'VEHICLE';
    case 'SKU':
    case 'ASIN':
      return 'SKU';
    default:
      return 'OTHER';
  }
}

/** GS1 check digit for the digits before it (works for GTIN-8, -12, -13 and -14). */
export function gs1CheckDigit(body: string): number {
  let sum = 0;
  for (let i = 0; i < body.length; i++) {
    const d = Number(body[body.length - 1 - i]);
    sum += i % 2 === 0 ? d * 3 : d;
  }
  return (10 - (sum % 10)) % 10;
}

export function isValidGtin(digits: string): boolean {
  if (!/^\d{8}$|^\d{12,14}$/.test(digits)) return false;
  return gs1CheckDigit(digits.slice(0, -1)) === Number(digits.slice(-1));
}

/**
 * Any UPC, EAN or GTIN as a 14-digit GTIN. An 11-digit UPC (printed without its check digit, as
 * recall notices sometimes do) gets its check digit added. Other lengths keep their digits.
 */
export function toGtin14(value: string): string | null {
  const digits = value.replace(/\D/g, '');
  if (!digits) return null;
  if (digits.length === 11 || digits.length === 7) {
    const full = digits + String(gs1CheckDigit(digits));
    return full.padStart(14, '0');
  }
  if (digits.length === 8 || (digits.length >= 12 && digits.length <= 14)) return digits.padStart(14, '0');
  return digits;
}

/**
 * NDC (US drug code) candidates in the 11-digit 5-4-2 form, or the 9-digit labeler+product form.
 * Hyphenated codes are unambiguous; a plain 10-digit code could be 4-4-2, 5-3-2 or 5-4-1, so it
 * yields all three readings.
 */
export function ndcForms(value: string): string[] {
  const parts = value
    .trim()
    .split(/[-\s]+/)
    .filter(Boolean);
  if (parts.length === 3 && parts.every((p) => /^\d+$/.test(p))) {
    return [parts[0]!.padStart(5, '0') + parts[1]!.padStart(4, '0') + parts[2]!.padStart(2, '0')];
  }
  if (parts.length === 2 && parts.every((p) => /^\d+$/.test(p))) {
    return [parts[0]!.padStart(5, '0') + parts[1]!.padStart(4, '0')];
  }
  const digits = value.replace(/\D/g, '');
  if (digits.length === 11 || digits.length === 9) return [digits];
  if (digits.length === 10) {
    return [
      '0' + digits, // 4-4-2
      digits.slice(0, 5) + '0' + digits.slice(5), // 5-3-2
      digits.slice(0, 9) + '0' + digits.slice(9), // 5-4-1
    ];
  }
  if (digits.length === 8) return ['0' + digits, digits.slice(0, 5) + '0' + digits.slice(5)]; // 4-4 or 5-3
  return digits ? [digits] : [];
}

/** A vehicle as make, model and model year: "HONDA|ACCORD|2020". */
export function vehicleKey(
  make: string | null | undefined,
  model: string | null | undefined,
  year: unknown,
): string | null {
  const m = normCompact(make);
  const mo = normCompact(model);
  const y = typeof year === 'number' ? String(year) : typeof year === 'string' ? year.trim() : '';
  if (!m || !mo || !/^\d{4}$/.test(y)) return null;
  return `${m}|${mo}|${y}`;
}

/** The normalized value stored for an identifier (in product_identifier and recall_product_identifier). */
export function normalizeIdentifier(type: string, value: string): string | null {
  switch (identifierFamily(type)) {
    case 'GTIN':
      return toGtin14(value);
    case 'NDC':
      return ndcForms(value)[0] ?? null;
    case 'VEHICLE':
      return value
        .split('|')
        .map((p) => normCompact(p) ?? '')
        .join('|');
    default:
      return normCompact(value);
  }
}

export interface Identifier {
  type: string;
  value: string;
}

/** Do two identifiers name the same product? Compares within a family, with NDC's ambiguities. */
export function sameIdentifier(a: Identifier, b: Identifier): boolean {
  const fam = identifierFamily(a.type);
  if (fam !== identifierFamily(b.type)) return false;
  if (fam === 'NDC') {
    const fa = ndcForms(a.value);
    const fb = ndcForms(b.value);
    return fa.some((x) =>
      fb.some((y) => x === y || (x.length !== y.length && x.slice(0, 9) === y.slice(0, 9))),
    );
  }
  const na = normalizeIdentifier(a.type, a.value);
  return na !== null && na === normalizeIdentifier(b.type, b.value);
}
