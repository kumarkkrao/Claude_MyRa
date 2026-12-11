import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import { getConfigVersion, loadConfigBundle } from '@mera/domain';
import type { AppDeps, AppEnv } from '../types.js';
import { AnyObject, errorResponses, json } from './common.js';

export function publicRoutes(deps: AppDeps) {
  const app = new OpenAPIHono<AppEnv>();

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/health',
      tags: ['System'],
      summary: 'Liveness and database check',
      responses: {
        200: json(z.object({ ok: z.boolean(), env: z.string(), config_version: z.number() }), 'Healthy'),
      },
    }),
    async (c) =>
      c.json({ ok: true, env: deps.env.APP_ENV, config_version: await getConfigVersion(deps.sql) }, 200),
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/config/version',
      tags: ['Config'],
      summary: 'Current configuration version',
      description:
        'The app calls this on launch and on foreground; when it differs from its cached bundle it downloads /v1/config/bundle.',
      responses: { 200: json(z.object({ version: z.number() }), 'Version') },
    }),
    async (c) => c.json({ version: await getConfigVersion(deps.sql) }, 200),
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/config/bundle',
      tags: ['Config'],
      summary: 'Configuration bundle for forms, validation and features',
      request: {
        query: z.object({
          country: z
            .string()
            .regex(/^[A-Z]{2}$/)
            .default('US'),
          lang: z.string().min(2).max(10).default('en'),
        }),
      },
      responses: { 200: json(AnyObject, 'Bundle'), 304: { description: 'Not modified' }, ...errorResponses },
    }),
    async (c) => {
      const { country, lang } = c.req.valid('query');
      const version = await getConfigVersion(deps.sql);
      const etag = `"cfg-${version}-${country}-${lang}"`;
      c.header('etag', etag);
      c.header('cache-control', 'private, max-age=0, must-revalidate');
      if (c.req.header('if-none-match') === etag) return c.body(null, 304);
      return c.json(await loadConfigBundle(deps.sql, country, lang), 200);
    },
  );

  return app;
}
