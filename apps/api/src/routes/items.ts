import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import {
  createItem,
  deleteItem,
  findRecallByLink,
  getItem,
  getRecallForUser,
  lookupCodeForUser,
  dedupeSettings,
  getSetting,
  itemAction,
  listInbox,
  listItems,
  lookupItemVehicles,
  markRead,
  matchFeedback,
  matchItem,
  registerPushToken,
  searchCatalog,
  sendTestAlert,
  unreadCount,
  unregisterPushToken,
  updateItem,
  DomainError,
} from '@mera/domain';
import { requireAuth } from '../middleware/core.js';
import type { AppDeps, AppEnv } from '../types.js';
import { AnyObject, bearer, errorResponses, IdempotencyHeader, json, userActor } from './common.js';

const body = { content: { 'application/json': { schema: AnyObject } } };
const IdParam = z.object({ id: z.uuid() });

/**
 * The app's item, inbox and alert endpoints. Saving an item matches it against every known recall
 * before the response returns, so an item added from a recall page is flagged at once.
 */
export function itemRoutes(deps: AppDeps) {
  const app = new OpenAPIHono<AppEnv>();

  app.openapi(
    createRoute({
      security: bearer,
      method: 'get',
      path: '/v1/items',
      tags: ['Items'],
      summary: 'My items (with the strongest open recall match and next reminder)',
      request: {
        query: z.object({
          status: z.string().optional(),
          household_id: z.uuid().optional(),
          product_id: z.uuid().optional(),
        }),
      },
      responses: { 200: json(AnyObject, 'Items'), ...errorResponses },
    }),
    async (c) => {
      const actor = await userActor(c, deps);
      const q = c.req.valid('query');
      return c.json(
        {
          data: await listItems(deps.sql, actor.id!, {
            status: q.status,
            householdId: q.household_id,
            productId: q.product_id,
          }),
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      security: bearer,
      method: 'post',
      path: '/v1/items',
      tags: ['Items'],
      summary: 'Add an item; it is matched against known recalls before this returns',
      request: { headers: IdempotencyHeader, body },
      responses: { 201: json(AnyObject, 'Item and its matches'), ...errorResponses },
    }),
    async (c) => {
      const actor = await userActor(c, deps);
      const item = await createItem(deps.sql, actor, c.req.valid('json'), {
        lookup: { fetchFn: deps.fetchFn },
      });
      const matches = await matchItem(deps.sql, item, actor);
      await lookupItemVehicles(deps.sql, actor, item);
      return c.json({ item, matches }, 201);
    },
  );

  app.openapi(
    createRoute({
      security: bearer,
      method: 'get',
      path: '/v1/items/{id}',
      tags: ['Items'],
      summary: 'One item with its matches (score, matched fields, official notice) and reminders',
      request: { params: IdParam },
      responses: { 200: json(AnyObject, 'Item'), ...errorResponses },
    }),
    async (c) => {
      const actor = await userActor(c, deps);
      return c.json(await getItem(deps.sql, actor.id!, c.req.valid('param').id), 200);
    },
  );

  app.openapi(
    createRoute({
      security: bearer,
      method: 'patch',
      path: '/v1/items/{id}',
      tags: ['Items'],
      summary: 'Change an item; adding a lot or date re-scores its matches at once',
      request: { params: IdParam, headers: IdempotencyHeader, body },
      responses: { 200: json(AnyObject, 'Item and its matches'), ...errorResponses },
    }),
    async (c) => {
      const actor = await userActor(c, deps);
      const item = await updateItem(deps.sql, actor, c.req.valid('param').id, c.req.valid('json'), {
        lookup: { fetchFn: deps.fetchFn },
      });
      const matches = await matchItem(deps.sql, item, actor);
      await lookupItemVehicles(deps.sql, actor, item);
      return c.json({ item, matches }, 200);
    },
  );

  app.openapi(
    createRoute({
      security: bearer,
      method: 'delete',
      path: '/v1/items/{id}',
      tags: ['Items'],
      summary: 'Remove an item from this household (the catalogue product stays)',
      request: { params: IdParam, headers: IdempotencyHeader },
      responses: { 200: json(AnyObject, 'Removed'), ...errorResponses },
    }),
    async (c) => {
      const actor = await userActor(c, deps);
      await deleteItem(deps.sql, actor, c.req.valid('param').id);
      return c.json({ ok: true }, 200);
    },
  );

  app.openapi(
    createRoute({
      security: bearer,
      method: 'post',
      path: '/v1/items/{id}/actions',
      tags: ['Items'],
      summary: 'Used, thrown away, restore, extend (new expiry) or snooze reminders',
      request: { params: IdParam, headers: IdempotencyHeader, body },
      responses: { 200: json(AnyObject, 'Item'), ...errorResponses },
    }),
    async (c) => {
      const actor = await userActor(c, deps);
      const item = await itemAction(deps.sql, actor, c.req.valid('param').id, c.req.valid('json'));
      return c.json({ item }, 200);
    },
  );

  app.openapi(
    createRoute({
      security: bearer,
      method: 'post',
      path: '/v1/matches/{id}/feedback',
      tags: ['Items'],
      summary: '"I have this one" (confirmed) or "Not mine" (dismissed)',
      request: {
        params: IdParam,
        headers: IdempotencyHeader,
        body: {
          content: {
            'application/json': { schema: z.object({ answer: z.enum(['confirmed', 'dismissed']) }) },
          },
        },
      },
      responses: { 200: json(AnyObject, 'Recorded'), ...errorResponses },
    }),
    async (c) => {
      const actor = await userActor(c, deps);
      await matchFeedback(deps.sql, actor, c.req.valid('param').id, c.req.valid('json').answer);
      return c.json({ ok: true }, 200);
    },
  );

  app.openapi(
    createRoute({
      security: bearer,
      method: 'get',
      path: '/v1/catalog/search',
      tags: ['Catalogue'],
      summary: 'Find catalogue products by barcode, or by brand and name (case, spacing and typos ignored)',
      request: {
        query: z.object({
          q: z.string().min(1).max(200),
          category_id: z.uuid().optional(),
          /** confirm: only products alike enough to be the same one (the catalog.dedupe threshold). */
          purpose: z.enum(['search', 'confirm']).optional(),
        }),
      },
      responses: { 200: json(AnyObject, 'Products'), ...errorResponses },
    }),
    async (c) => {
      await userActor(c, deps);
      const q = c.req.valid('query');
      const min =
        q.purpose === 'confirm'
          ? (await dedupeSettings(deps.sql)).min_similarity
          : await getSetting<number>(deps.sql, 'search.min_similarity', 0.3);
      return c.json(
        { data: await searchCatalog(deps.sql, q.q, { categoryId: q.category_id, minSimilarity: min }) },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      security: bearer,
      method: 'get',
      path: '/v1/catalog/lookup',
      tags: ['Catalogue'],
      summary:
        'A scanned or typed code: what it says (barcode, lot, expiry, serial) and its catalogue product',
      request: {
        query: z.object({ code: z.string().min(1).max(500), symbology: z.string().max(40).optional() }),
      },
      responses: { 200: json(AnyObject, 'Lookup'), ...errorResponses },
    }),
    async (c) => {
      const actor = await userActor(c, deps);
      const q = c.req.valid('query');
      return c.json(
        await lookupCodeForUser(deps.sql, actor.id!, q.code, q.symbology, { fetchFn: deps.fetchFn }),
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      security: bearer,
      method: 'get',
      path: '/v1/recalls/lookup',
      tags: ['Recalls'],
      summary: 'Find a known recall from a pasted link, to add its product',
      request: { query: z.object({ url: z.string().min(3).max(2000) }) },
      responses: { 200: json(AnyObject, 'Recall'), ...errorResponses },
    }),
    async (c) => {
      await userActor(c, deps);
      return c.json(await findRecallByLink(deps.sql, c.req.valid('query').url), 200);
    },
  );

  app.openapi(
    createRoute({
      security: bearer,
      method: 'get',
      path: '/v1/recalls/{id}',
      tags: ['Recalls'],
      summary: 'A recall matched to one of your items',
      request: { params: IdParam },
      responses: { 200: json(AnyObject, 'Recall'), ...errorResponses },
    }),
    async (c) => {
      const actor = await userActor(c, deps);
      return c.json(await getRecallForUser(deps.sql, actor.id!, c.req.valid('param').id), 200);
    },
  );

  app.openapi(
    createRoute({
      security: bearer,
      method: 'get',
      path: '/v1/inbox',
      tags: ['Inbox'],
      summary: 'The bell inbox, newest first, with the unread count',
      request: {
        query: z.object({
          unread: z.enum(['true', 'false']).optional(),
          type: z.string().max(50).optional(),
          before: z.string().max(40).optional(),
        }),
      },
      responses: { 200: json(AnyObject, 'Inbox'), ...errorResponses },
    }),
    async (c) => {
      const actor = await userActor(c, deps);
      const q = c.req.valid('query');
      return c.json(
        await listInbox(deps.sql, actor.id!, {
          unreadOnly: q.unread === 'true',
          type: q.type,
          before: q.before,
        }),
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      security: bearer,
      method: 'get',
      path: '/v1/inbox/unread-count',
      tags: ['Inbox'],
      summary: 'Unread count for the bell',
      responses: { 200: json(AnyObject, 'Count'), ...errorResponses },
    }),
    async (c) => {
      const actor = await userActor(c, deps);
      return c.json({ unread: await unreadCount(deps.sql, actor.id!) }, 200);
    },
  );

  app.openapi(
    createRoute({
      security: bearer,
      method: 'post',
      path: '/v1/inbox/read',
      tags: ['Inbox'],
      summary: 'Mark entries read: { ids: [...] } or { all: true }',
      request: { headers: IdempotencyHeader, body },
      responses: { 200: json(AnyObject, 'Marked'), ...errorResponses },
    }),
    async (c) => {
      const actor = await userActor(c, deps);
      return c.json({ marked: await markRead(deps.sql, actor, c.req.valid('json')) }, 200);
    },
  );

  app.openapi(
    createRoute({
      security: bearer,
      method: 'post',
      path: '/v1/push-tokens',
      tags: ['Inbox'],
      summary: 'Register this device for push notifications',
      request: { headers: IdempotencyHeader, body },
      responses: { 200: json(AnyObject, 'Registered'), ...errorResponses },
    }),
    async (c) => {
      const actor = await userActor(c, deps);
      await registerPushToken(deps.sql, actor, c.req.valid('json'));
      return c.json({ ok: true }, 200);
    },
  );

  app.openapi(
    createRoute({
      security: bearer,
      method: 'post',
      path: '/v1/push-tokens/unregister',
      tags: ['Inbox'],
      summary: 'Stop push to this device (on sign-out)',
      request: {
        headers: IdempotencyHeader,
        body: { content: { 'application/json': { schema: z.object({ token: z.string() }) } } },
      },
      responses: { 200: json(AnyObject, 'Unregistered'), ...errorResponses },
    }),
    async (c) => {
      const actor = await userActor(c, deps);
      await unregisterPushToken(deps.sql, actor, c.req.valid('json').token);
      return c.json({ ok: true }, 200);
    },
  );

  app.openapi(
    createRoute({
      security: bearer,
      method: 'post',
      path: '/v1/me/test-alert',
      tags: ['Inbox'],
      summary: 'Debug screen: send me a test alert on every channel (test accounts only)',
      request: { headers: IdempotencyHeader },
      responses: { 200: json(AnyObject, 'Notifications created'), ...errorResponses },
    }),
    async (c) => {
      const actor = await userActor(c, deps);
      const [u] = await deps.sql<
        { is_test: boolean }[]
      >`select is_test from public.app_user where id = ${requireAuth(c).userId}`;
      const harness = await getSetting<boolean>(deps.sql, 'harness.enabled', false);
      if (!u?.is_test && !harness) throw new DomainError('forbidden', 'Test alerts are for test accounts');
      return c.json({ data: await sendTestAlert(deps.sql, actor, actor.id!) }, 200);
    },
  );

  return app;
}
