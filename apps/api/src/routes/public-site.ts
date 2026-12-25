import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import {
  browsePublicProducts,
  getPublicProduct,
  listPublicCategories,
  listPublicProducts,
  loadPublicSiteSettings,
  publicReviewPhotoMedia,
  readMediaFile,
} from '@mera/domain';
import type { AppDeps, AppEnv } from '../types.js';
import { AnyObject, errorResponses, json } from './common.js';

/**
 * What the public website reads: no sign-in, nothing private. Product pages carry the product,
 * its rating and its published reviews only (never recall status, coupons or who owns what).
 */
export function publicSiteRoutes(deps: AppDeps) {
  const app = new OpenAPIHono<AppEnv>();
  const cache = (seconds: number) => ({ 'cache-control': `public, max-age=${seconds}, s-maxage=${seconds}` });

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/public/site',
      tags: ['Public website'],
      summary:
        'Settings the public website needs: its address, whether search engines may index it, store links',
      responses: { 200: json(AnyObject, 'Settings') },
    }),
    async (c) => {
      const s = await loadPublicSiteSettings(deps.sql);
      return c.json(
        {
          enabled: s.enabled,
          indexing: s.indexing,
          base_url: s.base_url.replace(/\/+$/, ''),
          revalidate_seconds: s.revalidate_seconds,
          app_store_url: s.app_store_url,
          play_store_url: s.play_store_url,
          ios_app_id: s.ios_app_id ?? null,
        },
        200,
        cache(60),
      );
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/public/products/{id}',
      tags: ['Public website'],
      summary:
        'A product’s public page: product, rating and published reviews (photos at /v1/public/review-photos). 404 when it has no public page; `moved_to` when merged into another product.',
      request: {
        params: z.object({ id: z.uuid() }),
        query: z.object({ page: z.coerce.number().int().min(1).optional() }),
      },
      responses: { 200: json(AnyObject, 'Product page'), ...errorResponses },
    }),
    async (c) => {
      const p = await getPublicProduct(deps.sql, c.req.valid('param').id, {
        page: c.req.valid('query').page,
      });
      if (!p) return c.json({ error: { code: 'not_found', message: 'No public page' } }, 404 as 200);
      return c.json(p, 200, cache(60));
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/public/products',
      tags: ['Public website'],
      summary: 'Every product with a public page, newest change first (for the sitemap)',
      request: { query: z.object({ page: z.coerce.number().int().min(1).default(1) }) },
      responses: { 200: json(AnyObject, 'Pages') },
    }),
    async (c) =>
      c.json(await listPublicProducts(deps.sql, { page: c.req.valid('query').page }), 200, cache(300)),
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/public/categories',
      tags: ['Public website'],
      summary: 'Categories that have reviewed products, with how many (for browsing)',
      responses: { 200: json(AnyObject, 'Categories') },
    }),
    async (c) => c.json({ data: await listPublicCategories(deps.sql) }, 200, cache(300)),
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/public/browse',
      tags: ['Public website'],
      summary:
        'Reviewed products, best rated first: in a category (`category` key, includes the categories below it), matching a search (`q`: words of the brand or name, or a barcode), or all. 404 for an unknown category.',
      request: {
        query: z.object({
          category: z.string().max(100).optional(),
          q: z.string().max(100).optional(),
          page: z.coerce.number().int().min(1).default(1),
        }),
      },
      responses: { 200: json(AnyObject, 'Products'), ...errorResponses },
    }),
    async (c) => {
      const q = c.req.valid('query');
      const res = await browsePublicProducts(deps.sql, { category: q.category, q: q.q, page: q.page });
      if (!res) return c.json({ error: { code: 'not_found', message: 'No such category' } }, 404 as 200);
      return c.json(res, 200, cache(120));
    },
  );

  // An image, not in the OpenAPI document: a review photo that is shown publicly. Stable address,
  // so pages and search engines can cache it; it stops working when the photo or review is removed.
  app.get('/v1/public/review-photos/:id', async (c) => {
    const id = c.req.param('id');
    const v = c.req.query('v') === 'thumb' ? 'thumb' : 'full';
    if (!z.uuid().safeParse(id).success)
      return c.json({ error: { code: 'not_found', message: 'Not found' } }, 404);
    const media = await publicReviewPhotoMedia(deps.sql, id);
    const file = media && deps.media ? await readMediaFile(deps.sql, deps.media, media, v) : null;
    if (!file) return c.json({ error: { code: 'not_found', message: 'Not found' } }, 404);
    return c.body(new Uint8Array(file), 200, { 'content-type': 'image/jpeg', ...cache(86_400) });
  });

  return app;
}
