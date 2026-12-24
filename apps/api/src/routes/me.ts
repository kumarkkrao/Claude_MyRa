import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import {
  DomainError,
  ensureUser,
  entitlementSummary,
  getNotificationPreferences,
  getStaffRoles,
  listHouseholds,
  PREFERENCE_CHANNELS,
  PREFERENCE_EVENTS,
  setNotificationPreferences,
  updateProfile,
} from '@mera/domain';
import { requireAuth } from '../middleware/core.js';
import type { AppDeps, AppEnv } from '../types.js';
import { AnyObject, bearer, errorResponses, IdempotencyHeader, json, userActor } from './common.js';

export function meRoutes(deps: AppDeps) {
  const app = new OpenAPIHono<AppEnv>();

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/me',
      tags: ['Me'],
      security: bearer,
      summary:
        'Signed-in user, households and staff roles (creates the profile and personal household on first call)',
      responses: { 200: json(AnyObject, 'Profile'), ...errorResponses },
    }),
    async (c) => {
      const auth = requireAuth(c);
      const user = await ensureUser(
        deps.sql,
        { userId: auth.userId, email: auth.email, phone: auth.phone },
        c.get('traceId'),
      );
      const [households, staff_roles] = await Promise.all([
        listHouseholds(deps.sql, user.id),
        getStaffRoles(deps.sql, user.id),
      ]);
      return c.json({ user, households, staff_roles }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'patch',
      path: '/v1/me',
      tags: ['Me'],
      security: bearer,
      summary: 'Update profile',
      request: {
        headers: IdempotencyHeader,
        body: {
          content: {
            'application/json': {
              schema: z.object({
                display_name: z.string().nullable().optional(),
                language: z.string().optional(),
                time_zone: z.string().optional(),
                country: z.string().optional(),
              }),
            },
          },
        },
      },
      responses: { 200: json(AnyObject, 'Updated profile'), ...errorResponses },
    }),
    async (c) => {
      const actor = await userActor(c, deps);
      return c.json(await updateProfile(deps.sql, actor, c.req.valid('json')), 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/me/entitlements',
      tags: ['Me'],
      security: bearer,
      summary:
        'What this user can do in a household (the backend is the authority; the app only displays it)',
      request: {
        query: z.object({ household_id: z.uuid().optional() }),
        headers: z.object({ 'x-app-version': z.string().optional() }),
      },
      responses: { 200: json(AnyObject, 'Entitlements'), ...errorResponses },
    }),
    async (c) => {
      const auth = requireAuth(c);
      const user = await ensureUser(deps.sql, { userId: auth.userId, email: auth.email }, c.get('traceId'));
      const households = await listHouseholds(deps.sql, user.id);
      const { household_id } = c.req.valid('query');
      const hh = household_id ? households.find((h) => h.id === household_id) : households[0];
      if (!hh) throw new DomainError('not_found', 'Household not found');
      return c.json(await entitlementSummary(deps.sql, user, hh, c.req.header('x-app-version')), 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/me/notification-preferences',
      tags: ['Me'],
      security: bearer,
      summary: 'Which channels each kind of message uses for me (my choice, or the default)',
      responses: { 200: json(AnyObject, 'Preferences'), ...errorResponses },
    }),
    async (c) => c.json({ data: await getNotificationPreferences(deps.sql, await userActor(c, deps)) }, 200),
  );

  app.openapi(
    createRoute({
      method: 'put',
      path: '/v1/me/notification-preferences',
      tags: ['Me'],
      security: bearer,
      summary: 'Turn channels on or off per kind of message (the in-app inbox is always on)',
      request: {
        headers: IdempotencyHeader,
        body: {
          content: {
            'application/json': {
              schema: z.object({
                preferences: z.array(
                  z.object({
                    event_type: z.enum(PREFERENCE_EVENTS),
                    channel: z.enum(PREFERENCE_CHANNELS),
                    enabled: z.boolean(),
                  }),
                ),
              }),
            },
          },
        },
      },
      responses: { 200: json(AnyObject, 'Preferences'), ...errorResponses },
    }),
    async (c) =>
      c.json(
        { data: await setNotificationPreferences(deps.sql, await userActor(c, deps), c.req.valid('json')) },
        200,
      ),
  );

  return app;
}
