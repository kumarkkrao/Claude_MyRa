import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

/**
 * Private photos (product photos, saved receipts): made small enough to keep, cleaned of EXIF data
 * (location included), stored in a media store, and served only through short-lived signed links.
 */

export interface StoredPhoto {
  full: Buffer;
  thumb: Buffer;
  width: number;
  height: number;
  sha256: string;
}

export class PhotoError extends Error {}

/** Upright JPEG at most `maxSide` px, a thumbnail, and no metadata. */
export async function processPhoto(
  image: Uint8Array,
  opts: { maxSide: number; thumbSide: number; quality?: number },
): Promise<StoredPhoto> {
  try {
    const base = sharp(image, { failOn: 'error' }).rotate();
    const full = await base
      .clone()
      .resize({ width: opts.maxSide, height: opts.maxSide, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: opts.quality ?? 80, mozjpeg: true })
      .toBuffer({ resolveWithObject: true });
    const thumb = await base
      .clone()
      .resize({ width: opts.thumbSide, height: opts.thumbSide, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 70 })
      .toBuffer();
    return {
      full: full.data,
      thumb,
      width: full.info.width,
      height: full.info.height,
      sha256: createHash('sha256').update(full.data).digest('hex'),
    };
  } catch (e) {
    throw new PhotoError(`Could not open the photo: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** Where photo files live. A local folder now; cloud storage (Supabase Storage, S3) later. */
export interface MediaStore {
  put(key: string, data: Buffer): Promise<void>;
  get(key: string): Promise<Buffer | null>;
  remove(key: string): Promise<void>;
}

/** MEDIA_DIR, or the `.media` folder at the top of the repository (never committed). */
export function defaultMediaDir(env: Record<string, string | undefined> = process.env): string {
  return env.MEDIA_DIR || fileURLToPath(new URL('../../../.media', import.meta.url));
}

export function localMediaStore(dir: string): MediaStore {
  const file = (key: string) => {
    if (!/^[a-z0-9/_.-]+$/i.test(key) || key.includes('..')) throw new Error('Bad media key');
    return path.join(dir, key);
  };
  return {
    async put(key, data) {
      const f = file(key);
      await mkdir(path.dirname(f), { recursive: true });
      await writeFile(f, data);
    },
    async get(key) {
      try {
        return await readFile(file(key));
      } catch {
        return null;
      }
    },
    async remove(key) {
      await rm(file(key), { force: true });
    },
  };
}

/** The keys of a photo's two files. */
export const mediaKeys = (householdId: string, id: string) => ({
  full: `${householdId}/${id}.jpg`,
  thumb: `${householdId}/${id}_thumb.jpg`,
});

export type Variant = 'full' | 'thumb';

/** A signer for photo links; without a secret, a random one (links then stop working on restart). */
export function mediaSigner(secret?: string) {
  const key = secret && secret.length >= 16 ? secret : randomBytes(32).toString('hex');
  const mac = (id: string, v: Variant, exp: number) =>
    createHmac('sha256', key).update(`${id}.${v}.${exp}`).digest('base64url');
  return {
    /** Query string for `/v1/media/{id}`: valid for `minutes`. */
    sign(id: string, v: Variant, minutes: number, now = Date.now()): string {
      const exp = Math.floor(now / 1000) + Math.round(minutes * 60);
      return `v=${v}&exp=${exp}&sig=${mac(id, v, exp)}`;
    },
    verify(id: string, v: Variant, exp: number, sig: string, now = Date.now()): boolean {
      if (!Number.isFinite(exp) || exp < now / 1000) return false;
      const want = Buffer.from(mac(id, v, exp));
      const got = Buffer.from(sig);
      return want.length === got.length && timingSafeEqual(want, got);
    },
  };
}
export * from './screen.js';
