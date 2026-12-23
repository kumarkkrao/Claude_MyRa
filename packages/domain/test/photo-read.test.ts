import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LABEL_KEYWORDS,
  labelValuesForForm,
  readLabelDate,
  readLabelText,
} from '../src/label-read.js';
import { readReceiptText } from '../src/receipt-read.js';

const us = { dayFirst: false };
const read = (text: string) => readLabelText(text, DEFAULT_LABEL_KEYWORDS, us);
const value = (text: string, type: string) => read(text).find((f) => f.type === type)?.value;

describe('label dates', () => {
  const end = { dayFirst: false, end: true };
  it.each([
    ['03/15/2027', '2027-03-15'],
    ['03-15-27', '2027-03-15'],
    ['2027-03-15', '2027-03-15'],
    ['2027/03/15', '2027-03-15'],
    ['15 MAR 2027', '2027-03-15'],
    ['15MAR27', '2027-03-15'],
    ['MAR 15 2027', '2027-03-15'],
    ['March 15, 2027', '2027-03-15'],
    ['03/2027', '2027-03-31'],
    ['MAR 2027', '2027-03-31'],
    ['03/27', '2027-03-31'],
    ['O3/15/2O27', '2027-03-15'],
    ['20270315', '2027-03-15'],
    ['25/12/2027', '2027-12-25'],
  ])('%s → %s', (text, iso) => expect(readLabelDate(text, end)).toBe(iso));

  it('follows the country for numbers that could be either', () => {
    expect(readLabelDate('04/05/2027', { dayFirst: true, end: true })).toBe('2027-05-04');
    expect(readLabelDate('04/05/2027', { dayFirst: false, end: true })).toBe('2027-04-05');
  });
  it('a month alone is its first day for a manufacture date', () => {
    expect(readLabelDate('03/2027', { dayFirst: false, end: false })).toBe('2027-03-01');
  });
  it('rejects what is not a date', () => {
    expect(readLabelDate('13/45/2027', end)).toBeNull();
    expect(readLabelDate('L2405B', end)).toBeNull();
  });
});

describe('label text', () => {
  it('reads the test label as Tesseract read it', () => {
    const f = read(
      'Crunchwell\nHoney Oat Granola 16 oz\nBEST BY 03/15/2027\nLOT: L2405B\nDistributed by Crunchwell Foods',
    );
    expect(f).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'BEST_BEFORE', value: '2027-03-15' }),
        expect.objectContaining({ type: 'LOT', value: 'L2405B' }),
      ]),
    );
    expect(f).toHaveLength(2);
  });
  it('reads keywords in their usual forms', () => {
    expect(value('LOT NO.: 4124A', 'LOT')).toBe('4124A');
    expect(value('Batch 22-118', 'LOT')).toBe('22-118');
    expect(value('EXP 03/27', 'EXPIRY')).toBe('2027-03-31');
    expect(value('Use by: 15 MAR 2027', 'EXPIRY')).toBe('2027-03-15');
    expect(value('BEST BEFORE END 12/2026', 'BEST_BEFORE')).toBe('2026-12-31');
    expect(value('BB 2027-01-31', 'BEST_BEFORE')).toBe('2027-01-31');
    expect(value('MFG DATE 2024/06/01', 'MANUFACTURED')).toBe('2024-06-01');
    expect(value('S/N: XK2291-0042', 'SERIAL')).toBe('XK2291-0042');
    expect(value('MODEL NO. KSM150PS', 'MODEL')).toBe('KSM150PS');
    expect(value('NDC 0573-0164-40', 'NDC')).toBe('0573-0164-40');
  });
  it('takes the value from the next line', () => {
    expect(value('LOT\nA77-19', 'LOT')).toBe('A77-19');
  });
  it('reads several things on one line', () => {
    const f = read('BEST BY 03/15/2027 LOT: L2405B');
    expect(f.map((x) => x.type).sort()).toEqual(['BEST_BEFORE', 'LOT']);
  });
  it('ignores keywords inside words and lot keywords without a code', () => {
    expect(read('Pilot program. Expertly made. Lot: see top')).toEqual([]);
  });
  it('finds barcodes, drug codes and VINs without keywords', () => {
    expect(value('0 36000 29145 2', 'BARCODE')).toBe('036000291452');
    expect(value('036000291453', 'BARCODE')).toBeUndefined();
    expect(value('1HGCM82633A004352', 'VIN')).toBe('1HGCM82633A004352');
  });
  it('fills only the fields the category has', () => {
    const f = read('BEST BY 03/15/2027\nLOT: L2405B\nS/N 99812');
    const r = labelValuesForForm(f, [
      { key: 'lot_number', type: 'LOT' },
      { key: 'best_before_date', type: 'BEST_BEFORE' },
      { key: 'notes', type: null },
    ]);
    expect(r.values).toEqual({ lot_number: 'L2405B', best_before_date: '2027-03-15' });
  });
});

describe('receipt text', () => {
  const opts = {
    skipWords: [
      'subtotal',
      'total',
      'tax',
      'visa',
      'mastercard',
      'debit',
      'cash',
      'change',
      'balance',
      'savings',
      'coupon',
    ],
    totalWords: ['total', 'balance due'],
    dayFirst: false,
    maxLines: 80,
  };
  // As Tesseract read the test receipt (packages/ocr/test/fixtures/receipt.png).
  const ocr =
    'FRESHWAY MARKET\n120 MAIN ST SPRINGFIELD\n12/20/2026   14:32\n\nCRUNCHWELL GRANOLA 160Z 4.99\n2 @1.25\n\nBANANAS                   2.50\nWHOLE MILK 1GAL           3.79\nPEANUT BUTTER CRMY        5.49\nSUBTOTAL                 16.77\nTAX                        0.00\nTOTAL                    16.77\nVISA                     16.77\n';
  it('reads the store, date, total and product lines', () => {
    const r = readReceiptText(ocr, opts);
    expect(r.store).toBe('Freshway Market');
    expect(r.date).toBe('2026-12-20');
    expect(r.total).toBe(16.77);
    expect(r.lines.map((l) => [l.name, l.quantity, l.price])).toEqual([
      ['Crunchwell Granola 16 oz', 1, 4.99],
      ['Bananas', 2, 2.5],
      ['Whole Milk 1 gal', 1, 3.79],
      ['Peanut Butter Crmy', 1, 5.49],
    ]);
  });
  it('keeps a barcode printed on the line and drops discounts', () => {
    const r = readReceiptText(
      'MART\n036000291452 GRANOLA BAR 4.99 F\nCOUPON GRANOLA -1.00\nMILK 3.29 N',
      opts,
    );
    expect(r.lines.map((l) => [l.name, l.barcode])).toEqual([
      ['Granola Bar', '036000291452'],
      ['Milk', null],
    ]);
  });
});
