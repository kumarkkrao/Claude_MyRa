import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterAll, describe, expect, it } from 'vitest';
import { localMediaStore, mediaSigner, PhotoError, processPhoto } from '../src/index.js';

const dir = mkdtempSync(path.join(tmpdir(), 'mera-media-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const label = readFileSync(new URL('../../ocr/test/fixtures/label.png', import.meta.url));

describe('photos', () => {
  it('stores a smaller JPEG and a thumbnail without location data', async () => {
    const withGps = await sharp(label)
      .withExif({ IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '40/1 26/1 46/1' } })
      .jpeg()
      .toBuffer();
    expect((await sharp(withGps).metadata()).exif).toBeDefined();
    const p = await processPhoto(withGps, { maxSide: 600, thumbSide: 200 });
    const meta = await sharp(p.full).metadata();
    expect(meta.format).toBe('jpeg');
    expect(Math.max(meta.width!, meta.height!)).toBe(600);
    expect(meta.exif).toBeUndefined();
    expect(Math.max(...[(await sharp(p.thumb).metadata()).width!])).toBeLessThanOrEqual(200);
    expect(p.sha256).toMatch(/^[0-9a-f]{64}$/);
  });
  it('refuses what is not a photo', async () => {
    await expect(processPhoto(Buffer.from('nope'), { maxSide: 100, thumbSide: 50 })).rejects.toBeInstanceOf(
      PhotoError,
    );
  });
  it('keeps files in the local store and refuses paths outside it', async () => {
    const s = localMediaStore(dir);
    await s.put('h1/a.jpg', Buffer.from('x'));
    expect((await s.get('h1/a.jpg'))?.toString()).toBe('x');
    await s.remove('h1/a.jpg');
    expect(await s.get('h1/a.jpg')).toBeNull();
    await expect(s.put('../x.jpg', Buffer.from('x'))).rejects.toThrow();
  });
  it('signs links that expire and cannot be reused for another photo', () => {
    const s = mediaSigner('a-secret-of-sixteen+');
    const now = Date.UTC(2026, 11, 24);
    const q = new URLSearchParams(s.sign('p1', 'full', 60, now));
    const exp = Number(q.get('exp'));
    expect(s.verify('p1', 'full', exp, q.get('sig')!, now)).toBe(true);
    expect(s.verify('p2', 'full', exp, q.get('sig')!, now)).toBe(false);
    expect(s.verify('p1', 'thumb', exp, q.get('sig')!, now)).toBe(false);
    expect(s.verify('p1', 'full', exp, q.get('sig')!, now + 61 * 60_000)).toBe(false);
  });
});

describe('photo screening', () => {
  it('passes ordinary product photos, and applies the configured limits', async () => {
    const { nsfwScreener, screenVerdict } = await import('../src/index.js');
    const fixtures = new URL('../../ocr/test/fixtures/', import.meta.url);
    const { readFile } = await import('node:fs/promises');
    const scores = await nsfwScreener().screen(await readFile(new URL('pack-back-photo.jpg', fixtures)));
    expect(scores.Neutral).toBeGreaterThan(0.5);
    const rules = { enabled: true, block: { Porn: 0.7 }, hold: { Porn: 0.25, Sexy: 0.6 } };
    expect(screenVerdict(scores, rules)).toBe('visible');
    expect(screenVerdict({ Porn: 0.3 }, rules)).toBe('held');
    expect(screenVerdict({ Porn: 0.8 }, rules)).toBe('blocked');
    expect(screenVerdict({ Sexy: 0.61 }, rules)).toBe('held');
  }, 60_000);
});
