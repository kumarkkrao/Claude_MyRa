import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { createWorker, OEM, PSM, type Worker } from 'tesseract.js';
import type * as ZXingReaderModule from 'zxing-wasm/reader';

type ZXingReader = typeof ZXingReaderModule;

/**
 * Text from photos (product labels, shop receipts), read on MERA's own server with Tesseract:
 * free, open source, and nothing leaves the server. The language data ships as npm packages
 * (`@tesseract.js-data/<code>`), so no download is needed at run time.
 */

export type OcrMode = 'label' | 'receipt';

export interface OcrOptions {
  /** Tesseract language codes, e.g. ["eng"]; each needs its `@tesseract.js-data/<code>` package. */
  languages?: string[];
  /** Photos read at the same time (one Tesseract worker each). */
  workers?: number;
  /** The photo's longest side is scaled to this before reading. */
  maxSidePx?: number;
  timeoutMs?: number;
}

export interface OcrLine {
  text: string;
  /** Height of the line's letters in px (bigger print is usually the brand and product name). */
  height: number;
  confidence: number;
}

/** A barcode or 2D code found in the photo. */
export interface PhotoCode {
  /** zxing's format name: EAN13, UPCA, DataMatrix, QRCode, Code128, Code39... */
  format: string;
  /** The code's content; GS1 separators are the GS character (\x1d). */
  text: string;
}

export interface OcrResult {
  text: string;
  /** 0-100, Tesseract's own estimate. */
  confidence: number;
  ms: number;
  lines: OcrLine[];
  codes: PhotoCode[];
}

export interface OcrEngine {
  read(image: Uint8Array, mode: OcrMode): Promise<OcrResult>;
  close(): Promise<void>;
}

let zxingReady: Promise<ZXingReader> | null = null;
/** zxing's decoder, loaded from the installed package (never from a CDN). */
function zxing() {
  zxingReady ??= (async () => {
    const mod = await import('zxing-wasm/reader');
    const dist = path.resolve(path.dirname(require.resolve('zxing-wasm')), '..', '..');
    const wasm = readFileSync(path.join(dist, 'reader', 'zxing_reader.wasm'));
    await mod.prepareZXingModule({
      overrides: {
        wasmBinary: wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength) as ArrayBuffer,
      },
      fireImmediately: true,
    });
    return mod;
  })();
  return zxingReady;
}

/** Barcodes, DataMatrix and QR codes in a photo (any angle; several per photo). */
export async function readPhotoCodes(images: Uint8Array[]): Promise<PhotoCode[]> {
  const z = await zxing();
  for (const image of images) {
    const found = await z.readBarcodes(image, {
      formats: ['EAN13', 'EAN8', 'UPCA', 'UPCE', 'DataMatrix', 'QRCode', 'Code128', 'Code39', 'ITF'],
      tryHarder: true,
      tryRotate: true,
      tryInvert: true,
      maxNumberOfSymbols: 8,
    });
    const ok = found.filter((r) => r.isValid && r.text);
    if (ok.length)
      return [
        ...new Map(
          ok.map((r) => [r.text, { format: r.format, text: r.text.replace(/<GS>/g, '\x1d') }]),
        ).values(),
      ];
  }
  return [];
}

export class OcrError extends Error {
  constructor(
    readonly code: 'bad_image' | 'timeout' | 'language_missing',
    message: string,
  ) {
    super(message);
  }
}

const require = createRequire(import.meta.url);

/** The folder holding every configured language's data (copied together when packages differ). */
function languageFolder(languages: string[]): string {
  const files = languages.map((code) => {
    let dir: string;
    try {
      dir = path.dirname(require.resolve(`@tesseract.js-data/${code}/package.json`));
    } catch {
      throw new OcrError(
        'language_missing',
        `OCR language "${code}" is not installed (npm package @tesseract.js-data/${code})`,
      );
    }
    return { code, dir: path.join(dir, '4.0.0_best_int') };
  });
  const dirs = [...new Set(files.map((f) => f.dir))];
  if (dirs.length === 1) return dirs[0]!;
  const target = path.join(tmpdir(), 'mera-ocr-languages');
  mkdirSync(target, { recursive: true });
  for (const f of files) {
    const to = path.join(target, `${f.code}.traineddata.gz`);
    if (!existsSync(to)) copyFileSync(path.join(f.dir, `${f.code}.traineddata.gz`), to);
  }
  return target;
}

/** Upright, grey, evenly lit and a size Tesseract reads well. */
export async function preparePhoto(image: Uint8Array, maxSidePx: number): Promise<Buffer> {
  try {
    const img = sharp(image, { failOn: 'error' }).rotate();
    const meta = await img.metadata();
    const longest = Math.max(meta.width ?? 0, meta.height ?? 0);
    if (!longest) throw new Error('no size');
    // Small crops are enlarged (text under ~20 px tall is often misread); big photos are reduced.
    const target = Math.min(maxSidePx, Math.max(longest, 2200));
    return await img
      .resize({
        width: meta.width! >= meta.height! ? target : undefined,
        height: meta.height! > meta.width! ? target : undefined,
      })
      .greyscale()
      .normalize()
      .sharpen()
      .png()
      .toBuffer();
  } catch (e) {
    throw new OcrError(
      'bad_image',
      `Could not open the photo: ${e instanceof Error ? e.message : String(e)}`,
    );
  }
}

export function createOcr(opts: OcrOptions = {}): OcrEngine {
  const languages = opts.languages?.length ? opts.languages : ['eng'];
  const size = Math.max(1, opts.workers ?? 1);
  const maxSide = opts.maxSidePx ?? 2400;
  const timeoutMs = opts.timeoutMs ?? 30_000;
  const idle: Worker[] = [];
  let started = 0;
  const waiting: ((w: Worker) => void)[] = [];
  let langPath: string | null = null;

  const start = async (): Promise<Worker> => {
    langPath ??= languageFolder(languages);
    return createWorker(languages, OEM.LSTM_ONLY, { langPath, gzip: true, cacheMethod: 'none' });
  };
  const acquire = async (): Promise<Worker> => {
    const w = idle.pop();
    if (w) return w;
    if (started < size) {
      started++;
      try {
        return await start();
      } catch (e) {
        started--;
        throw e;
      }
    }
    return new Promise((resolve) => waiting.push(resolve));
  };
  const release = (w: Worker) => {
    const next = waiting.shift();
    if (next) next(w);
    else idle.push(w);
  };

  return {
    async read(image, mode) {
      const t0 = Date.now();
      const prepared = await preparePhoto(image, maxSide);
      const worker = await acquire();
      let timer: NodeJS.Timeout | undefined;
      try {
        // Labels have scattered text; receipts are columns of lines.
        await worker.setParameters({
          tessedit_pageseg_mode: mode === 'label' ? PSM.SPARSE_TEXT : PSM.SINGLE_BLOCK,
          preserve_interword_spaces: '1',
        });
        const result = await Promise.race([
          worker.recognize(prepared, {}, { text: true, blocks: true }),
          new Promise<never>((_, reject) => {
            timer = setTimeout(
              () => reject(new OcrError('timeout', 'Reading the photo took too long')),
              timeoutMs,
            );
          }),
        ]);
        const lines: OcrLine[] = (result.data.blocks ?? [])
          .flatMap((b) => b.paragraphs.flatMap((p) => p.lines))
          .map((l) => ({
            text: l.text.trim(),
            height: Math.round(l.rowAttributes?.rowHeight ?? l.bbox.y1 - l.bbox.y0),
            confidence: Math.round(l.confidence),
          }))
          .filter((l) => l.text);
        release(worker);
        // Codes: the cleaned photo first, then the original (some print reads better in colour).
        const codes = await readPhotoCodes([prepared, image]).catch(() => []);
        return {
          text: result.data.text,
          confidence: result.data.confidence,
          ms: Date.now() - t0,
          lines,
          codes,
        };
      } catch (e) {
        // A worker that timed out may still be busy: replace it.
        started--;
        void worker.terminate().catch(() => undefined);
        const next = waiting.shift();
        if (next) void acquire().then(next);
        throw e;
      } finally {
        clearTimeout(timer);
      }
    },
    async close() {
      await Promise.all(idle.splice(0).map((w) => w.terminate()));
      started = 0;
    },
  };
}
