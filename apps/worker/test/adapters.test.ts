import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  ADAPTERS,
  barcodesInText,
  companyName,
  lotTextIn,
  type FetchContext,
} from '../src/adapters/index.js';
import { codesAfter, modelNumbers } from '../src/adapters/cpsc.js';
import { datesBefore, productName } from '../src/adapters/openfda.js';
import { productFromTitle } from '../src/adapters/rss.js';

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
        ? new Response(typeof responses[key] === 'string' ? responses[key] : JSON.stringify(responses[key]), {
            status: 200,
          })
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
    // Real CPSC wording (December 2026 notices).
    expect(
      codesAfter('with model numbers P100, P160, P200, P230 and P1100 printed on the back', 'model'),
    ).toEqual(['P100', 'P160', 'P200', 'P230', 'P1100']);
    expect(codesAfter('model number “OC-H01” on the underside of the unit', 'model')).toEqual(['OC-H01']);
    expect(codesAfter('Model 424, Coleman Single Fuel 2 Burner Camping Stove Model 425', 'model')).toEqual([
      '424',
      '425',
    ]);
    expect(codesAfter('model number: RC-01, SKU: CZRC-001FN', 'sku')).toEqual(['CZRC-001FN']);
    expect(codesAfter('Model Year 2024-2026 Brawley GTS Electric ROVs', 'model')).toEqual([]);
    expect(codesAfter('model blade includes 80 carbide teeth', 'model')).toEqual([]);
    expect(codesAfter('The model numbers printed on them', 'model')).toEqual([]);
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
  it('reads real FDA wording (December 2026 reports)', () => {
    const a = ADAPTERS.openfda_enforcement!;
    expect(
      productName(
        'Item # 010851, 1/40 CT Created Fresh, Bulk 40 CT Breakfast Sandwich Sausage Egg\tBest by Date 03/25',
      ),
    ).toBe('1/40 CT Created Fresh, Bulk 40 CT Breakfast Sandwich Sausage Egg');
    expect(datesBefore('All dates prior to OCT 27 2026  are all recalled')).toEqual([
      { dateType: 'any', from: null, to: '2026-10-26', rawText: 'prior to OCT 27 2026' },
    ]);
    const huel = a.normalize(
      {
        id: 'H-0285-2027',
        payload: {
          recall_number: 'H-0285-2027',
          recalling_firm: 'HUEL',
          product_description: 'Huel Unflavored, UPC 5060925298123',
          code_info: 'MK6201, MK6238',
        },
      },
      { config: {} },
    )!;
    expect(huel.products[0]!.lotSpecs).toEqual([
      expect.objectContaining({ kind: 'list', values: ['MK6201', 'MK6238'] }),
    ]);
    const best = a.normalize(
      { id: 'x', payload: { recall_number: 'x', product_description: 'Salad', code_info: 'Best by 3/25' } },
      { config: {} },
    )!;
    expect(best.products[0]!.lotSpecs).toEqual([]);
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

describe('RSS announcements (FDA feed, December 2026)', () => {
  const xml = readFileSync(new URL('./fixtures/fda-rss.xml', import.meta.url), 'utf8');
  const a = ADAPTERS.rss!;
  const config = { url: 'https://www.fda.gov/recalls/rss.xml', category_keys: ['food'] };

  it('reads company, product, hazard and headline lots from the title', async () => {
    const c = ctx({ 'fda.gov': xml }, { config });
    const records = await a.fetchRecords(c);
    expect(records).toHaveLength(4);
    const recalls = records.map((r) => a.normalize(r, c)!);
    expect(recalls[0]).toMatchObject({
      title: expect.stringContaining('Little Gems Salad Kit'),
      hazard: 'Undeclared Egg',
      officialUrl: expect.stringMatching(/^https:\/\/www\.fda\.gov\/safety\//),
      categoryKeys: ['food'],
      products: [{ brand: 'Church Brothers Farms', name: 'Little Gems Salad Kit, Champagne' }],
    });
    expect(recalls[1]).toMatchObject({
      hazard: 'Undeclared Sesame',
      products: [{ brand: 'California Snax', name: 'Raw Sprouted Organic Hummus and Flavor Variants' }],
    });
    const neem = recalls.find((r) => r.title.includes('Neem'))!;
    expect(neem.products[0]!.lotSpecs).toEqual([expect.objectContaining({ values: ['25247'] })]);
    // Doses in the body ("10 mg/mL") are never read as lot numbers.
    const drug = recalls.find((r) => r.title.includes('Phytonadione'))!;
    expect(drug.products[0]!.lotSpecs).toEqual([]);
    expect(drug.products[0]!.name).toMatch(/^Phytonadione Injectable Emulsion/);
  });

  it('keeps only items published since the last run', async () => {
    const c = ctx({ 'fda.gov': xml }, { config, since: new Date('2026-12-20T00:00:00Z') });
    expect(await a.fetchRecords(c)).toHaveLength(2);
  });

  it('takes the product from common headline shapes', () => {
    expect(productFromTitle('Flowers Foods Issues Recall of Select Products Due to Foreign Matter')).toBe(
      'Products',
    );
    expect(productFromTitle('GoMacro Voluntarily Recalls Select Lots of Cherries MacroBar Due to Pits')).toBe(
      'Cherries MacroBar',
    );
    expect(
      productFromTitle("Klein's Issues Allergy Alert on Traces of Milk Allergen in Chocolate Lentils"),
    ).toBe('Chocolate Lentils');
  });

  it('needs a url in its settings', async () => {
    await expect(a.fetchRecords(ctx({}))).rejects.toThrow(/url/);
  });
});

describe('USDA FSIS (shape from its documentation; not yet checked live)', () => {
  it('keeps English rows changed since the last run and reads each product line', async () => {
    const c = ctx({ 'fsis.usda.gov': fixture('fsis.json') });
    const records = await ADAPTERS.fsis_recalls!.fetchRecords(c);
    expect(records.map((r) => r.id)).toEqual(['001-2027']);
    const n = ADAPTERS.fsis_recalls!.normalize(records[0]!, c)!;
    expect(n).toMatchObject({
      sourceReference: '001-2027',
      severity: 'class_i',
      status: 'ongoing',
      publishedAt: '2026-12-20',
      hazard: 'Product Contamination',
      categoryKeys: ['food'],
    });
    expect(n.products).toHaveLength(2);
    expect(n.products[0]).toMatchObject({ brand: 'Example Farms' });
    expect(n.products[0]!.lotSpecs).toEqual([expect.objectContaining({ values: ['4321'] })]);
    expect(n.products[0]!.dateSpecs).toEqual([expect.objectContaining({ from: '2027-01-15' })]);
  });
});
