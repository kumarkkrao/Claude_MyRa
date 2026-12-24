import type * as TF from '@tensorflow/tfjs';
import sharp from 'sharp';

/**
 * Screening of photos that other people will see (review photos), on MERA's own server: an open
 * image model (NSFWJS, MIT licence, MobileNetV2, shipped inside the package) gives each photo a
 * probability per class: Neutral, Drawing, Sexy, Porn, Hentai. Nothing is sent anywhere. The model
 * loads once, on first use (about a second), and each photo takes about a second on a CPU.
 */
export type ScreenScores = Record<string, number>;

export interface PhotoScreener {
  screen(image: Buffer): Promise<ScreenScores>;
}

type Model = { classify(img: unknown): Promise<{ className: string; probability: number }[]> };

let model: Promise<{ model: Model; tf: typeof TF }> | null = null;

async function load() {
  const tf = await import('@tensorflow/tfjs');
  await tf.setBackend('cpu');
  const nsfw = await import('nsfwjs');
  return { model: (await nsfw.load('MobileNetV2')) as unknown as Model, tf };
}

/** The screener MERA uses. Tests pass their own. */
export function nsfwScreener(): PhotoScreener {
  return {
    async screen(image) {
      model ??= load();
      const { model: m, tf } = await model;
      const { data, info } = await sharp(image)
        .rotate()
        .resize(224, 224, { fit: 'fill' })
        .removeAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      const tensor = tf.tensor3d(new Uint8Array(data), [info.height, info.width, 3], 'int32');
      try {
        const preds = await m.classify(tensor);
        return Object.fromEntries(preds.map((p) => [p.className, Math.round(p.probability * 1000) / 1000]));
      } finally {
        tensor.dispose();
      }
    },
  };
}

export interface ScreenRules {
  enabled: boolean;
  block: Record<string, number>;
  hold: Record<string, number>;
}

/** What to do with a photo given its scores: show it, hold it for staff, or refuse it. */
export function screenVerdict(scores: ScreenScores, rules: ScreenRules): 'visible' | 'held' | 'blocked' {
  const reaches = (limits: Record<string, number>) =>
    Object.entries(limits).some(([cls, min]) => (scores[cls] ?? 0) >= min);
  if (reaches(rules.block)) return 'blocked';
  if (reaches(rules.hold)) return 'held';
  return 'visible';
}
