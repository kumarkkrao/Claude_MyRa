import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  parseScannedCode,
  isVin,
  tidyProductText,
  type MatchItem,
  type MatchRecallProduct,
  gs1CheckDigit,
  isValidGtin,
  lotMatches,
  nameSimilarity,
  ndcForms,
  normCompact,
  normText,
  normalizeIdentifier,
  parseDateLoose,
  parseDateText,
  parseLotText,
  sameIdentifier,
  scoreMatch,
  scoreRecall,
  similarity,
  toGtin14,
  vehicleKey,
} from '../src/index';

describe('text normalization', () => {
  it('matches the SQL functions', () => {
    // Same expectation as the database check: norm_text('PEANUT-butter Crème!') = 'peanut butter creme'.
    expect(normText('PEANUT-butter Crème!')).toBe('peanut butter creme');
    expect(normText('  ---  ')).toBeNull();
    expect(normCompact('lot # a12-b 3')).toBe('LOTA12B3');
    expect(normCompact('Ærø ß')).toBe('AEROSS');
  });

  it('treats spelling variants of the same name as similar', () => {
    expect(similarity('PEANUT butter', 'peanut-butter')).toBe(1);
    expect(similarity('peanut butter', 'peanut buter')).toBeGreaterThan(0.6);
    expect(nameSimilarity('creamy peanut butter', 'Creamy Peanut Butter, 16 oz glass jars')).toBeGreaterThan(
      0.9,
    );
    expect(nameSimilarity('almond milk', 'peanut butter')).toBeLessThan(0.2);
  });
});

describe('identifiers', () => {
  it('computes GS1 check digits', () => {
    expect(gs1CheckDigit('03600029145')).toBe(2); // UPC-A 036000291452
    expect(isValidGtin('036000291452')).toBe(true);
    expect(isValidGtin('036000291453')).toBe(false);
  });

  it('makes UPC, EAN and GTIN the same length', () => {
    expect(toGtin14('0 36000 29145 2')).toBe('00036000291452');
    expect(toGtin14('0036000291452')).toBe('00036000291452');
    expect(toGtin14('03600029145')).toBe('00036000291452'); // printed without check digit
    expect(
      sameIdentifier({ type: 'UPC', value: '036000291452' }, { type: 'GTIN', value: '00036000291452' }),
    ).toBe(true);
    expect(
      sameIdentifier({ type: 'UPC', value: '036000291452' }, { type: 'MODEL', value: '036000291452' }),
    ).toBe(false);
  });

  it('reads NDC codes in every format', () => {
    expect(ndcForms('0002-3227-30')).toEqual(['00002322730']);
    expect(ndcForms('50090-1234')).toEqual(['500901234']);
    expect(ndcForms('0002322730')).toHaveLength(3);
    expect(
      sameIdentifier({ type: 'NDC', value: '0002-3227-30' }, { type: 'NDC', value: '00002-3227-30' }),
    ).toBe(true);
    // Product-level code matches any package of that product.
    expect(sameIdentifier({ type: 'NDC', value: '0002-3227' }, { type: 'NDC', value: '00002-3227-30' })).toBe(
      true,
    );
    expect(
      sameIdentifier({ type: 'NDC', value: '0002-3228-30' }, { type: 'NDC', value: '00002-3227-30' }),
    ).toBe(false);
  });

  it('normalizes models and vehicles', () => {
    expect(normalizeIdentifier('MODEL', 'kx-200 b')).toBe('KX200B');
    expect(vehicleKey('Honda', 'Accord', 2020)).toBe('HONDA|ACCORD|2020');
    expect(vehicleKey('Honda', '', 2020)).toBeNull();
    expect(
      sameIdentifier(
        { type: 'VEHICLE', value: 'honda|accord|2020' },
        { type: 'VEHICLE', value: 'HONDA|ACCORD|2020' },
      ),
    ).toBe(true);
  });
});

describe('lot specs', () => {
  it('parses lists, ranges and "all lots"', () => {
    const specs = parseLotText('Lot numbers 1234, 1235 and A1240-A1250 with best by dates through 2027');
    expect(specs).toEqual([
      expect.objectContaining({ kind: 'numeric_range', rangePrefix: 'A', rangeStart: 1240, rangeEnd: 1250 }),
      expect.objectContaining({ kind: 'list', values: ['1234', '1235'] }),
    ]);
    expect(parseLotText('All lots are affected')).toEqual([expect.objectContaining({ kind: 'all' })]);
    expect(parseLotText('Lot # 22A3B.')).toEqual([
      expect.objectContaining({ kind: 'exact', values: ['22A3B'] }),
    ]);
    expect(parseLotText('No other products are affected.')).toEqual([]);
  });

  it('checks a lot against each kind of spec, ignoring spaces and dashes', () => {
    const range = {
      appliesTo: 'lot' as const,
      kind: 'numeric_range' as const,
      rangePrefix: 'A',
      rangeStart: 1240,
      rangeEnd: 1250,
    };
    expect(lotMatches(range, 'a-1245')).toBe(true);
    expect(lotMatches(range, 'A1251')).toBe(false);
    expect(lotMatches(range, 'B1245')).toBe(false);
    expect(lotMatches({ appliesTo: 'lot', kind: 'list', values: ['22 A3B'] }, '22a3b')).toBe(true);
    expect(lotMatches({ appliesTo: 'lot', kind: 'prefix', values: ['L23'] }, 'L23-0099')).toBe(true);
    expect(lotMatches({ appliesTo: 'lot', kind: 'pattern', pattern: 'L2[3-4]\\d{4}' }, 'L240099')).toBe(true);
    expect(lotMatches({ appliesTo: 'lot', kind: 'all' }, null)).toBe(true);
  });
});

describe('date specs', () => {
  it('parses dates and whole months', () => {
    expect(parseDateLoose('01/15/2027')).toEqual({ from: '2027-01-15', to: '2027-01-15' });
    expect(parseDateLoose('June 2027')).toEqual({ from: '2027-06-01', to: '2027-06-30' });
    expect(parseDateLoose('Feb 3, 2027')).toEqual({ from: '2027-02-03', to: '2027-02-03' });
    expect(parseDateLoose('02/30/2027')).toBeNull();
    // A typo in an FDA record ("Best By: 8/22/205") is not the year 205.
    expect(parseDateLoose('8/22/205')).toBeNull();
  });

  it('reads labelled date ranges from recall text', () => {
    expect(parseDateText('Best By dates 01/15/2027 through 03/01/2027, lot 1234')).toEqual([
      expect.objectContaining({ dateType: 'best_before', from: '2027-01-15', to: '2027-03-01' }),
    ]);
    expect(parseDateText('Use by June 2027')).toEqual([
      expect.objectContaining({ dateType: 'expiry', from: '2027-06-01', to: '2027-06-30' }),
    ]);
    expect(parseDateText('Recalled for undeclared milk.')).toEqual([]);
  });
});

const upc = { type: 'UPC', value: '036000291452' };
const recalled = (over: Partial<MatchRecallProduct> = {}): MatchRecallProduct => ({
  brand: 'Acme Foods',
  name: 'Creamy Peanut Butter 16 oz',
  identifiers: [upc],
  lotSpecs: [{ appliesTo: 'lot', kind: 'list', values: ['1234', '1235'] }],
  dateSpecs: [],
  ...over,
});
const owned = (over: Partial<MatchItem> = {}): MatchItem => ({
  brand: 'ACME foods',
  name: 'creamy peanut butter',
  identifiers: [{ type: 'GTIN', value: '00036000291452' }],
  lot: null,
  serial: null,
  dates: {},
  ...over,
});

describe('scoreMatch', () => {
  it('is exact when the identifier matches and the lot is in range', () => {
    const r = scoreMatch(owned({ lot: '12-34' }), recalled())!;
    expect(r.level).toBe('exact');
    expect(r.score).toBeGreaterThanOrEqual(95);
    expect(r.matchedFields).toEqual(expect.arrayContaining(['identifier:GTIN', 'lot']));
  });

  it('is likely without a lot, and asks for it', () => {
    const r = scoreMatch(owned(), recalled())!;
    expect(r.level).toBe('likely');
    expect(r.score).toBeGreaterThanOrEqual(75);
    expect(r.score).toBeLessThanOrEqual(94);
    expect(r.reason).toContain('lot number');
  });

  it('is likely when the recall lists no lots or dates', () => {
    const r = scoreMatch(owned({ lot: '9999' }), recalled({ lotSpecs: [] }))!;
    expect(r.level).toBe('likely');
  });

  it('is exact when the recall covers all lots', () => {
    expect(scoreMatch(owned(), recalled({ lotSpecs: [{ appliesTo: 'lot', kind: 'all' }] }))!.level).toBe(
      'exact',
    );
  });

  it('is not affected when the lot is outside the recalled range', () => {
    const r = scoreMatch(owned({ lot: '9999' }), recalled())!;
    expect(r).toMatchObject({ level: 'not_affected', score: 0 });
    expect(r.reason).toContain('lot number is outside');
  });

  it('uses dates the same way as lots', () => {
    const rp = recalled({
      lotSpecs: [],
      dateSpecs: [{ dateType: 'best_before', from: '2027-01-15', to: '2027-03-01' }],
    });
    expect(scoreMatch(owned({ dates: { best_before: '2027-02-01' } }), rp)!.level).toBe('exact');
    expect(scoreMatch(owned({ dates: { best_before: '2027-04-01' } }), rp)!.level).toBe('not_affected');
    expect(scoreMatch(owned(), rp)!.reason).toContain('best before date');
  });

  it('is possible on a close brand and name without an identifier', () => {
    const r = scoreMatch(owned({ identifiers: [], name: 'Creamy Peanut Buter' }), recalled())!;
    expect(r.level).toBe('possible');
    expect(r.score).toBeGreaterThanOrEqual(40);
    expect(r.score).toBeLessThanOrEqual(74);
  });

  it('does not match on name alone, or on a different brand', () => {
    expect(scoreMatch(owned({ identifiers: [], brand: null }), recalled())).toBeNull();
    expect(scoreMatch(owned({ identifiers: [], brand: 'Other Brand Co' }), recalled())).toBeNull();
    expect(scoreMatch(owned({ identifiers: [], name: 'strawberry jam' }), recalled())).toBeNull();
  });

  it('reads thresholds and weights from settings', () => {
    const strict = {
      ...DEFAULT_SETTINGS,
      thresholds: { ...DEFAULT_SETTINGS.thresholds, fuzzy_name_similarity: 0.99 },
    };
    expect(
      scoreMatch(owned({ identifiers: [], name: 'Creamy Peanut Buter' }), recalled(), strict),
    ).toBeNull();
  });

  it('picks the strongest product in a recall', () => {
    const best = scoreRecall(owned({ lot: '1234' }), [
      recalled({ identifiers: [{ type: 'UPC', value: '111111111117' }] }),
      recalled(),
    ])!;
    expect(best).toMatchObject({ level: 'exact', productIndex: 1 });
  });
});

describe('scanned codes (GS1)', () => {
  it('reads a plain UPC and EAN', () => {
    expect(parseScannedCode('041220876549')).toMatchObject({
      gtin: '00041220876549',
      barcode: '041220876549',
    });
    expect(parseScannedCode('4006381333931')).toMatchObject({
      gtin: '04006381333931',
      barcode: '4006381333931',
    });
  });

  it('reads a medicine DataMatrix: GTIN, expiry, lot and serial in one scan', () => {
    // Raw scanner output: FNC1 is the GS character (0x1d) after each variable-length field.
    const scan = parseScannedCode(']d201003001234567851727013110A1B2C3\x1d21SN998877');
    expect(scan).toMatchObject({
      gtin: '00300123456785',
      barcode: '300123456785',
      ndc: '0012345678',
      expiry: '2027-01-31',
      lot: 'A1B2C3',
      serial: 'SN998877',
    });
  });

  it('reads the printed form with brackets, and day 00 as the end of the month', () => {
    expect(parseScannedCode('(01)00041220876549(17)270200(10)LOT 42')).toMatchObject({
      gtin: '00041220876549',
      expiry: '2027-02-28',
      lot: 'LOT 42',
    });
  });

  it('writes product names one way', () => {
    expect(tidyProductText('  CRUNCHWELL  ')).toBe('Crunchwell');
    expect(tidyProductText('HONEY-OAT GRANOLA 16OZ')).toBe('Honey-Oat Granola 16 oz');
    expect(tidyProductText('sparkling water with lime 12 fl oz')).toBe('Sparkling Water with Lime 12 fl oz');
    expect(tidyProductText('iPhone 15 Case')).toBe('iPhone 15 Case');
    expect(tidyProductText('McCormick Black Pepper 3oz.')).toBe('McCormick Black Pepper 3 oz');
    expect(tidyProductText('3M')).toBe('3M');
    expect(tidyProductText('   ')).toBeNull();
  });

  it('expands a UPC-E barcode to its UPC-A', () => {
    // 04252614 is the UPC-E form of 042100005264.
    expect(parseScannedCode('04252614', 'upc_e')).toMatchObject({ barcode: '042100005264' });
  });

  it('reads a VIN, checking the North American check digit', () => {
    expect(parseScannedCode('1HGCM82633A004352')).toMatchObject({ vin: '1HGCM82633A004352', barcode: null });
    expect(parseScannedCode('I1HGCM82633A004352', 'code39').vin).toBe('1HGCM82633A004352');
    expect(parseScannedCode('1HGCM82634A004352').vin).toBeNull(); // check digit wrong
    expect(isVin('WVWZZZ1JZXW000001')).toBe(true); // European: no check digit
  });

  it('leaves unknown text alone (a QR link is not a product)', () => {
    expect(parseScannedCode('https://example.com/menu')).toMatchObject({ gtin: null, lot: null });
    expect(parseScannedCode('041220876543')).toMatchObject({ gtin: null }); // bad check digit
  });
});
