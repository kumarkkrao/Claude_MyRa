import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  ADAPTERS,
  barcodesInText,
  companyName,
  lotTextIn,
  type FetchContext,
} from '../src/adapters/index.js';
import { modelNumbers } from '../src/adapters/cpsc.js';

const fixture = (name: string) =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));

function ctx(
  responses: Record<string, unknown>,
  extra: Partial<FetchContext> = {},
): FetchContext & { urls: string[] } {
  const urls: string[] = [];
  return {
    since: new Date('2026-12-01T00:00:00Z'),
    now: new Date('2026-12-22T00:00:00Z'),
    config: {},
    payload: {},
    log: () => undefined,
    watchedVehicles: async () => ['HONDA|ACCORD|2020'],
    urls,
    fetch: (async (url: string) => {
      urls.push(url);
      const key = Object.keys(responses).find((k) => url.includes(k));
      return key
        ? new Response(JSON.stringify(responses[key]), { status: 200 })
        : new Response('{"error":{"code":"NOT_FOUND"}}', { status: 404 });
    }) as typeof fetch,
    ...extra,
  };
}

describe('text helpers', () => {
  it('finds barcodes, lots and company names in free text', () => {
    expect(barcodesInText('Jar. UPC 0 41220 87654 3; also UPC: 041220876550 and 041220876567')).toEqual([
      '041220876543',
      '041220876550',
      '041220876567',
    ]);
    expect(lotTextIn('Lot codes: 4123A, 4124A and 4125A; Best By 06/15/2027')).toBe('4123A, 4124A and 4125A');
    expect(lotTextIn('All lots')).toBe('all lots');
    expect(lotTextIn('Best By 06/15/2027')).toBeNull();
    expect(companyName('Acme Nut Butters, Inc.')).toBe('Acme Nut Butters');
    expect(modelNumbers('Models SB100, SB200 and SB300')).toEqual(['SB100', 'SB200', 'SB300']);
  });
});

describe('openFDA food enforcement', () => {
  const a = ADAPTERS.openfda_enforcement!;
  it('fetches by report date and reads barcode, lots, dates and class', async () => {
    const c = ctx({ 'api.fda.gov': fixture('openfda.json') });
    const records = await a.fetchRecords(c);
    expect(c.urls[0]).toContain('search=report_date:[20261201+TO+20261222]');
    expect(records.map((r) => r.id)).toEqual(['F-0412-2027', 'F-0413-2027']);
    const r = a.normalize(records[0]!, c)!;
    expect(r).toMatchObject({
      sourceReference: 'F-0412-2027',
      title: 'Acme Nut Butters recalls Acme Creamy Peanut Butter, 16 oz glass jar',
      severity: 'class_i',
      status: 'ongoing',
      publishedAt: '2026-12-17',
      countries: ['US'],
    });
    expect(r.products[0]).toMatchObject({
      brand: 'Acme Nut Butters',
      identifiers: [{ type: 'UPC', value: '041220876543' }],
      lotSpecs: [expect.objectContaining({ kind: 'list', values: ['4123A', '4124A', '4125A'] })],
      dateSpecs: [
        { dateType: 'best_before', from: '2027-06-15', to: '2027-06-30', rawText: expect.any(String) },
      ],
    });
    const all = a.normalize(records[1]!, c)!;
    expect(all.status).toBe('completed');
    expect(all.products[0]!.lotSpecs).toEqual([expect.objectContaining({ kind: 'all' })]);
  });
  it('treats "no matches" (404) as no records', async () => {
    expect(await a.fetchRecords(ctx({}))).toEqual([]);
  });
});

describe('CPSC', () => {
  it('reads models, UPCs, hazard, remedy and the notice link', async () => {
    const a = ADAPTERS.cpsc_recalls!;
    const c = ctx({ 'saferproducts.gov': fixture('cpsc.json') });
    const [rec] = await a.fetchRecords(c);
    expect(c.urls[0]).toContain('LastPublishDateStart=2026-12-01');
    const r = a.normalize(rec!, c)!;
    expect(r).toMatchObject({
      sourceReference: '27-045',
      officialUrl: 'https://www.cpsc.gov/Recalls/2027/SnuggleCo-Recalls-Baby-Bouncers',
      hazard: 'The seat can detach, posing a fall hazard.',
      remedy: 'Stop using and contact SnuggleCo for a free repair kit.',
      publishedAt: '2026-12-18',
    });
    expect(r.products[0]!.brand).toBe('SnuggleCo');
    expect(r.products[0]!.identifiers).toEqual([
      { type: 'UPC', value: '812345678905' },
      { type: 'MODEL', value: 'SB100' },
      { type: 'MODEL', value: 'SB200' },
      { type: 'MODEL', value: 'SB300' },
    ]);
  });
});

describe('NHTSA', () => {
  it('searches the vehicles users have, one record per campaign and vehicle', async () => {
    const a = ADAPTERS.nhtsa_recalls!;
    const c = ctx({ 'recallsByVehicle?make=HONDA&model=ACCORD&modelYear=2020': fixture('nhtsa.json') });
    const recs = await a.fetchRecords(c);
    expect(recs.map((r) => r.id)).toEqual(['26V812000|HONDA|ACCORD|2020']);
    const r = a.normalize(recs[0]!, c)!;
    expect(r).toMatchObject({
      title: '2020 Honda Accord: Air Bags recall (26V812000)',
      officialUrl: 'https://www.nhtsa.gov/recalls?nhtsaId=26V812000',
      publishedAt: '2026-12-04',
      products: [expect.objectContaining({ identifiers: [{ type: 'VEHICLE', value: 'HONDA|ACCORD|2020' }] })],
    });
    // A run can name the vehicles (an item just added is looked up at once).
    const c2 = ctx({}, { payload: { vehicles: ['TOYOTA|CAMRY|2018'] } });
    await a.fetchRecords(c2);
    expect(c2.urls[0]).toContain('make=TOYOTA&model=CAMRY&modelYear=2018');
  });
});
