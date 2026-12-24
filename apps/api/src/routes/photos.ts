import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import {
  addItemPhoto,
  deleteItemPhoto,
  DomainError,
  listItemPhotos,
  loadMediaSettings,
  readMediaFile,
  type ItemPhoto,
} from '@mera/domain';
import { mediaSigner, PhotoError, processPhoto, type StoredPhoto, type Variant } from '@mera/media';
import { bodyLimit } from 'hono/body-limit';
import type { AppDeps, AppEnv } from '../types.js';
import { AnyObject, bearer, errorResponses, IdempotencyHeader, json, userActor } from './common.js';

const HARD_LIMIT = 16 * 1024 * 1024;

/** The photo in a request (base64, a data: URL prefix allowed), within the size limit. */
export function decodeImage(image: string, maxKb: number): Buffer {
  const bytes = Buffer.from(image.replace(/^data:[^,]*,/, ''), 'base64');
  if (!bytes.length)
    throw new DomainError('validation_failed', 'Send a photo', {
      errors: [{ field: 'image', code: 'required', message: 'Send a photo' }],
    });
  if (bytes.length > maxKb * 1024)
    throw new DomainError('validation_failed', 'The photo is too large', {
      errors: [{ field: 'image', code: 'too_large', message: `Up to ${maxKb} KB` }],
    });
  return bytes;
}

/** Make a photo ready to keep: a smaller JPEG without location data, and a thumbnail. */
export async function photoForStorage(deps: AppDeps, image: string): Promise<StoredPhoto> {
  const s = await loadMediaSettings(deps.sql);
  try {
    return await processPhoto(decodeImage(image, s.max_image_kb), {
      maxSide: s.max_side_px,
      thumbSide: s.thumb_px,
    });
  } catch (e) {
    if (e instanceof PhotoError)
      throw new DomainError('validation_failed', e.message, {
        errors: [{ field: 'image', code: 'bad_image', message: e.message }],
      });
    throw e;
  }
}

const ItemParam = z.object({ id: z.uuid() });

/**
 * Private item photos: product photos and kept receipts. Only the item's household sees them;
 * the files are served through links that work for `media.url_minutes` and name one photo each.
 */
export function photoRoutes(deps: AppDeps) {
  const app = new OpenAPIHono<AppEnv>();
  const signer = deps.signer ?? mediaSigner(deps.env.MEDIA_URL_SECRET);
  app.use('/v1/items/*', bodyLimit({ maxSize: HARD_LIMIT }));

  const withLinks = async (photos: ItemPhoto[]) => {
    const { url_minutes } = await loadMediaSettings(deps.sql);
    // Relative to the API's own address: the app adds the address it reaches the API at (on a
    // phone that is the computer's network address, not localhost).
    const link = (id: string, v: Variant) => `/v1/media/${id}?${signer.sign(id, v, url_minutes)}`;
    return photos.map((p) => ({ ...p, url: link(p.media_id, 'full'), thumb_url: link(p.media_id, 'thumb') }));
  };

  app.openapi(
    createRoute({
      security: bearer,
      method: 'get',
      path: '/v1/items/{id}/photos',
      tags: ['Photos'],
      summary: 'My photos and kept receipts on an item, with short-lived links (relative to the API address)',
      request: { params: ItemParam },
      responses: { 200: json(AnyObject, 'Photos'), ...errorResponses },
    }),
    async (c) => {
      const actor = await userActor(c, deps);
      const { id } = c.req.valid('param');
      return c.json({ data: await withLinks(await listItemPhotos(deps.sql, actor, id)) }, 200);
    },
  );

  app.openapi(
    createRoute({
      security: bearer,
      method: 'post',
      path: '/v1/items/{id}/photos',
      tags: ['Photos'],
      summary: 'Add a product photo or a receipt to an item (private to its household)',
      description:
        'Send `image` (base64 JPEG or PNG). It is stored as a smaller JPEG with location data removed. `kind`: product (default) or receipt.',
      request: {
        params: ItemParam,
        headers: IdempotencyHeader,
        body: {
          content: {
            'application/json': {
              schema: z.object({
                image: z.string(),
                kind: z.enum(['product', 'receipt']).default('product'),
              }),
            },
          },
        },
      },
      responses: { 201: json(AnyObject, 'The photo'), ...errorResponses },
    }),
    async (c) => {
      const actor = await userActor(c, deps);
      const { id } = c.req.valid('param');
      const body = c.req.valid('json');
      const photo = await photoForStorage(deps, body.image);
      const added = await addItemPhoto(deps.sql, actor, deps.media!, id, body.kind, photo);
      return c.json((await withLinks([added]))[0], 201);
    },
  );

  app.openapi(
    createRoute({
      security: bearer,
      method: 'delete',
      path: '/v1/items/{id}/photos/{photoId}',
      tags: ['Photos'],
      summary: 'Remove a photo from an item (the file is deleted once nothing uses it)',
      request: { params: z.object({ id: z.uuid(), photoId: z.uuid() }), headers: IdempotencyHeader },
      responses: { 200: json(AnyObject, 'Removed'), ...errorResponses },
    }),
    async (c) => {
      const actor = await userActor(c, deps);
      const { id, photoId } = c.req.valid('param');
      await deleteItemPhoto(deps.sql, actor, deps.media!, id, photoId);
      return c.json({ ok: true }, 200);
    },
  );

  // Not in the OpenAPI document: an image, opened by a signed link (no sign-in header, so the
  // phone's image view can load it).
  app.get('/v1/media/:id', async (c) => {
    const id = c.req.param('id');
    const v = c.req.query('v') === 'thumb' ? 'thumb' : 'full';
    const ok = signer.verify(id, v, Number(c.req.query('exp')), c.req.query('sig') ?? '');
    if (!ok) return c.json({ error: { code: 'forbidden', message: 'This photo link has expired' } }, 403);
    const file = await readMediaFile(deps.sql, deps.media!, id, v);
    if (!file) return c.json({ error: { code: 'not_found', message: 'Photo not found' } }, 404);
    return c.body(new Uint8Array(file), 200, {
      'content-type': 'image/jpeg',
      'cache-control': 'private, max-age=3600',
    });
  });

  return app;
}
