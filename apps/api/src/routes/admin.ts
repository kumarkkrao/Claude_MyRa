import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import {
  CONFIG_ENTITY_NAMES,
  createConfig,
  getConfig,
  listAuditLog,
  listConfig,
  updateConfig,
} from '@mera/domain';
import type { AppDeps, AppEnv } from '../types.js';
import { AnyObject, bearer, errorResponses, IdempotencyHeader, json, staffActor } from './common.js';

const Entity = z.enum(CONFIG_ENTITY_NAMES as [string, ...string[]]).openapi({
  param: { name: 'entity', in: 'path' },
  description: 'Configuration entity',
});
const Id = z
  .string()
  .min(1)
  .openapi({ param: { name: 'id', in: 'path' }, description: 'Row id; composite keys as a:b' });

export function adminRoutes(deps: AppDeps) {
  const app = new OpenAPIHono<AppEnv>();
  const tags = ['Admin: configuration'];

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/admin/config/{entity}',
      tags,
      security: bearer,
      summary: 'List configuration rows',
      request: {
        params: z.object({ entity: Entity }),
        query: z.object({
          limit: z.coerce.number().int().min(1).max(1000).optional(),
          offset: z.coerce.number().int().min(0).optional(),
          filter: z.string().optional().openapi({ description: 'column=value[,column=value]' }),
        }),
      },
      responses: { 200: json(z.object({ data: z.array(AnyObject) }), 'Rows'), ...errorResponses },
    }),
    async (c) => {
      await staffActor(c, deps, false);
      const { entity } = c.req.valid('param');
      const q = c.req.valid('query');
      const filter = q.filter
        ? Object.fromEntries(
            q.filter
              .split(',')
              .map((p) => p.split('=') as [string, string])
              .filter((p) => p.length === 2),
          )
        : undefined;
      return c.json(
        { data: await listConfig(deps.sql, entity, { limit: q.limit, offset: q.offset, filter }) },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/admin/config/{entity}/{id}',
      tags,
      security: bearer,
      summary: 'Get one configuration row',
      request: { params: z.object({ entity: Entity, id: Id }) },
      responses: { 200: json(AnyObject, 'Row'), ...errorResponses },
    }),
    async (c) => {
      await staffActor(c, deps, false);
      const { entity, id } = c.req.valid('param');
      return c.json(await getConfig(deps.sql, entity, id), 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/admin/config/{entity}',
      tags,
      security: bearer,
      summary: 'Create a configuration row (takes effect without an app release)',
      request: {
        params: z.object({ entity: Entity }),
        headers: IdempotencyHeader,
        body: { content: { 'application/json': { schema: AnyObject } } },
      },
      responses: { 201: json(AnyObject, 'Created'), ...errorResponses },
    }),
    async (c) => {
      const actor = await staffActor(c, deps, true);
      const { entity } = c.req.valid('param');
      return c.json(await createConfig(deps.sql, actor, entity, c.req.valid('json')), 201);
    },
  );

  app.openapi(
    createRoute({
      method: 'patch',
      path: '/v1/admin/config/{entity}/{id}',
      tags,
      security: bearer,
      summary: 'Update a configuration row. There is no delete: set is_active=false to deactivate.',
      request: {
        params: z.object({ entity: Entity, id: Id }),
        headers: IdempotencyHeader,
        body: { content: { 'application/json': { schema: AnyObject } } },
      },
      responses: { 200: json(AnyObject, 'Updated'), ...errorResponses },
    }),
    async (c) => {
      const actor = await staffActor(c, deps, true);
      const { entity, id } = c.req.valid('param');
      return c.json(await updateConfig(deps.sql, actor, entity, id, c.req.valid('json')), 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/admin/audit-log',
      tags: ['Admin: audit'],
      security: bearer,
      summary: 'Audit log (newest first)',
      request: {
        query: z.object({
          entity_type: z.string().optional(),
          entity_id: z.string().optional(),
          before: z.string().optional(),
          limit: z.coerce.number().int().min(1).max(500).optional(),
        }),
      },
      responses: { 200: json(z.object({ data: z.array(AnyObject) }), 'Entries'), ...errorResponses },
    }),
    async (c) => {
      await staffActor(c, deps, false);
      const q = c.req.valid('query');
      return c.json(
        {
          data: await listAuditLog(deps.sql, {
            entityType: q.entity_type,
            entityId: q.entity_id,
            before: q.before,
            limit: q.limit,
          }),
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/admin/config-entities',
      tags,
      security: bearer,
      summary: 'Configuration entities the console can edit',
      responses: { 200: json(z.object({ data: z.array(z.string()) }), 'Entity names'), ...errorResponses },
    }),
    async (c) => {
      await staffActor(c, deps, false);
      return c.json({ data: CONFIG_ENTITY_NAMES }, 200);
    },
  );

  return app;
}
