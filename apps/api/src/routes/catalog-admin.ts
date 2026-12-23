import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import {
  adminCatalogProduct,
  CatalogImportInput,
  importCatalogCsv,
  listCatalog,
  listDuplicateCandidates,
  resolveDuplicate,
  ResolveDuplicateInput,
  scanForDuplicates,
  updateCatalogProduct,
  UpdateCatalogProductInput,
} from '@mera/domain';
import type { AppDeps, AppEnv } from '../types.js';
import { AnyObject, bearer, errorResponses, IdempotencyHeader, json, staffActor } from './common.js';

const IdParam = z.object({ id: z.uuid() });
const jsonBody = <T extends z.ZodType>(schema: T) => ({ content: { 'application/json': { schema } } });
const ok = json(AnyObject, 'OK');

/**
 * Console: the global catalogue. Browse and edit products (never delete: deactivate), review the
 * duplicate queue and merge, and import products from CSV. Reads need any staff role; changes need a
 * role that can change configuration. Every change is audited.
 */
export function catalogAdminRoutes(deps: AppDeps) {
  const app = new OpenAPIHono<AppEnv>();
  const tag = ['Admin: catalogue'];

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/admin/catalog',
      tags: tag,
      security: bearer,
      summary:
        'Catalogue products, newest first: search by brand, name or identifier; filter by quality and status',
      request: {
        query: z.object({
          q: z.string().optional(),
          quality: z.string().optional(),
          status: z.string().optional(),
          category: z.string().optional(),
        }),
      },
      responses: { 200: ok, ...errorResponses },
    }),
    async (c) => {
      await staffActor(c, deps, false);
      const q = c.req.valid('query');
      const data = await listCatalog(deps.sql, {
        q: q.q || undefined,
        quality: q.quality || undefined,
        status: q.status || undefined,
        categoryKey: q.category || undefined,
      });
      return c.json({ data }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/admin/catalog/{id}',
      tags: tag,
      security: bearer,
      summary:
        'One product: identifiers (old ones too), item count, products merged into it, duplicate pairs',
      request: { params: IdParam },
      responses: { 200: ok, ...errorResponses },
    }),
    async (c) => {
      await staffActor(c, deps, false);
      return c.json(await adminCatalogProduct(deps.sql, c.req.valid('param').id), 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'patch',
      path: '/v1/admin/catalog/{id}',
      tags: tag,
      security: bearer,
      summary: 'Edit a product: brand, name, manufacturer, category, data quality, or deactivate it',
      request: { params: IdParam, headers: IdempotencyHeader, body: jsonBody(UpdateCatalogProductInput) },
      responses: { 200: ok, ...errorResponses },
    }),
    async (c) => {
      const actor = await staffActor(c, deps, true);
      return c.json(
        await updateCatalogProduct(deps.sql, actor, c.req.valid('param').id, c.req.valid('json')),
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/admin/catalog-duplicates',
      tags: tag,
      security: bearer,
      summary: 'Likely duplicate pairs (open by default), most alike first',
      request: { query: z.object({ status: z.enum(['open', 'merged', 'not_duplicate']).optional() }) },
      responses: { 200: ok, ...errorResponses },
    }),
    async (c) => {
      await staffActor(c, deps, false);
      return c.json(
        { data: await listDuplicateCandidates(deps.sql, { status: c.req.valid('query').status }) },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/admin/catalog-duplicates/{id}/resolve',
      tags: tag,
      security: bearer,
      summary: 'Merge one product of the pair into the other, or mark them as not duplicates',
      request: { params: IdParam, headers: IdempotencyHeader, body: jsonBody(ResolveDuplicateInput) },
      responses: { 200: ok, ...errorResponses },
    }),
    async (c) => {
      const actor = await staffActor(c, deps, true);
      return c.json(
        await resolveDuplicate(deps.sql, actor, c.req.valid('param').id, c.req.valid('json')),
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/admin/catalog-duplicates/scan',
      tags: tag,
      security: bearer,
      summary:
        'Check the whole catalogue for likely duplicates (newest first, up to catalog.dedupe.scan_limit)',
      request: { headers: IdempotencyHeader },
      responses: { 200: ok, ...errorResponses },
    }),
    async (c) => {
      const actor = await staffActor(c, deps, true);
      return c.json(await scanForDuplicates(deps.sql, actor), 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/admin/catalog/import',
      tags: tag,
      security: bearer,
      summary:
        'Import products from CSV (category, brand, name, manufacturer, upc, ean, gtin, model, ndc, sku). dry_run (default) reports without saving.',
      request: { headers: IdempotencyHeader, body: jsonBody(CatalogImportInput) },
      responses: { 200: ok, ...errorResponses },
    }),
    async (c) => {
      const actor = await staffActor(c, deps, true);
      return c.json(await importCatalogCsv(deps.sql, actor, c.req.valid('json')), 200);
    },
  );

  return app;
}
