import { readFileSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import { createOcr, OcrError } from '../src/index.js';

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url));
const ocr = createOcr({ workers: 1 });
afterAll(() => ocr.close());

describe('ocr', () => {
  it('reads a product label', async () => {
    const r = await ocr.read(fixture('label.png'), 'label');
    expect(r.text).toMatch(/L2405B/);
    expect(r.text).toMatch(/03\/15\/2027/);
    expect(r.confidence).toBeGreaterThan(50);
  }, 60_000);

  it('reads a tilted, blurred phone-style photo', async () => {
    const r = await ocr.read(fixture('label-photo.jpg'), 'label');
    expect(r.text).toMatch(/L2405B/);
    expect(r.text).toMatch(/BEST BY/i);
  }, 60_000);

  it('reads a receipt line by line', async () => {
    const r = await ocr.read(fixture('receipt.png'), 'receipt');
    expect(r.text).toMatch(/BANANAS\s+2\.50/);
    expect(r.text).toMatch(/TOTAL\s+16\.77/);
  }, 60_000);

  it('refuses something that is not an image', async () => {
    await expect(ocr.read(new TextEncoder().encode('not a photo'), 'label')).rejects.toBeInstanceOf(OcrError);
  });
});

describe('pack photos', () => {
  it('decodes the barcode and the GS1 DataMatrix on the back of a pack, even tilted', async () => {
    for (const f of ['pack-back.png', 'pack-back-photo.jpg']) {
      const r = await ocr.read(fixture(f), 'label');
      const texts = r.codes.map((c) => c.text);
      expect(texts).toContain('0036000291452');
      expect(texts.some((t) => t.includes('0100036000291452') && t.includes('L2405B'))).toBe(true);
    }
  }, 60_000);

  it('gives each text line its height (the biggest print is the brand)', async () => {
    const r = await ocr.read(fixture('pack-front.png'), 'label');
    const biggest = [...r.lines].sort((a, b) => b.height - a.height)[0]!;
    expect(biggest.text).toMatch(/CRUNCHWELL/);
    expect(r.lines.find((l) => /Honey Oat Granola/.test(l.text))).toBeDefined();
  }, 60_000);
});
