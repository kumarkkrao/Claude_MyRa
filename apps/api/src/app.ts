import { OpenAPIHono } from '@hono/zod-openapi';
import { DomainError, showTestReviewsOnPublicSite } from '@mera/domain';
import { defaultMediaDir, localMediaStore, mediaSigner, nsfwScreener } from '@mera/media';
import { cors } from 'hono/cors';
import { secureHeaders } from 'hono/secure-headers';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { createVerifier, type TokenVerifier } from './auth.js';
import { authenticate, idempotency, rateLimit, trace } from './middleware/core.js';
import { adminRoutes } from './routes/admin.js';
import { engagementRoutes } from './routes/engagement.js';
import { publicSiteRoutes } from './routes/public-site.js';
import { authRoutes } from './routes/auth.js';
import { makerRoutes } from './routes/maker.js';
import { importRoutes } from './routes/imports.js';
import { photoRoutes } from './routes/photos.js';
import { itemRoutes } from './routes/items.js';
import { meRoutes } from './routes/me.js';
import { catalogAdminRoutes } from './routes/catalog-admin.js';
import { partnerAdminRoutes, partnerRoutes } from './routes/partners.js';
import { pipelineRoutes } from './routes/pipeline.js';
import { publicRoutes } from './routes/public.js';
import type { AppDeps, AppEnv } from './types.js';

export const API_VERSION = '0.1.0';

export function createApp(given: AppDeps, verifier: TokenVerifier = createVerifier(given.env)) {
  // A tester's PC has only test accounts; this lets them see the public pages. Ignored elsewhere.
  showTestReviewsOnPublicSite(
    given.env.APP_ENV === 'development' && given.env.MERA_PUBLIC_SHOW_TEST === 'true',
  );
  const deps: AppDeps = {
    ...given,
    media: given.media ?? localMediaStore(defaultMediaDir({ MEDIA_DIR: given.env.MEDIA_DIR })),
    screener: given.screener ?? nsfwScreener(),
    signer: given.signer ?? mediaSigner(given.env.MEDIA_URL_SECRET),
  };
  const app = new OpenAPIHono<AppEnv>({
    defaultHook: (result, c) => {
      if (!result.success) {
        return c.json(
          {
            error: { code: 'validation_failed', message: 'Invalid request', details: result.error.issues },
            trace_id: c.get('traceId'),
          },
          422,
        );
      }
    },
  });

  app.use('*', trace);
  // Photos are shown by the app from the API's address, so they may be loaded cross-origin; every
  // other response keeps the default same-origin rule.
  const headers = secureHeaders();
  const mediaHeaders = secureHeaders({ crossOriginResourcePolicy: 'cross-origin' });
  app.use('*', (c, next) =>
    c.req.path.startsWith('/v1/media/') ||
    c.req.path.startsWith('/v1/coupon-codes/') ||
    c.req.path.startsWith('/v1/public/review-photos/')
      ? mediaHeaders(c, next)
      : headers(c, next),
  );
  app.use(
    '*',
    cors({
      origin: deps.env.CORS_ORIGINS.split(',').map((s) => s.trim()),
      allowHeaders: [
        'authorization',
        'content-type',
        'idempotency-key',
        'x-trace-id',
        'x-app-version',
        'if-none-match',
      ],
      exposeHeaders: ['x-trace-id', 'etag', 'idempotent-replay', 'retry-after'],
    }),
  );
  app.use('/v1/*', authenticate(verifier, deps));
  app.use('/v1/*', rateLimit(deps));
  app.use('/v1/*', idempotency(deps));

  app.route('/', publicRoutes(deps));
  app.route('/', meRoutes(deps));
  app.route('/', itemRoutes(deps));
  app.route('/', importRoutes(deps));
  app.route('/', photoRoutes(deps));
  app.route('/', engagementRoutes(deps));
  app.route('/', publicSiteRoutes(deps));
  app.route('/', authRoutes(deps));
  app.route('/', makerRoutes(deps));
  app.route('/', adminRoutes(deps));
  app.route('/', pipelineRoutes(deps));
  app.route('/', catalogAdminRoutes(deps));
  app.route('/', partnerRoutes(deps));
  app.route('/', partnerAdminRoutes(deps));

  app.openAPIRegistry.registerComponent('securitySchemes', 'bearerAuth', {
    type: 'http',
    scheme: 'bearer',
    bearerFormat: 'JWT',
  });
  app.openAPIRegistry.registerComponent('securitySchemes', 'partnerKey', {
    type: 'http',
    scheme: 'bearer',
    description: 'Manufacturer API key (mera_pk_...), issued in the MERA console. Keep it secret.',
  });
  app.doc31('/v1/openapi.json', {
    openapi: '3.1.0',
    info: {
      title: 'MERA API',
      version: API_VERSION,
      description: 'The single write path into MERA. Every write needs an Idempotency-Key header.',
    },
    servers: [{ url: deps.env.PUBLIC_API_URL }],
  });

  app.notFound((c) =>
    c.json({ error: { code: 'not_found', message: 'No such endpoint' }, trace_id: c.get('traceId') }, 404),
  );
  app.onError((err, c) => {
    const traceId = c.get('traceId');
    if (err instanceof DomainError) {
      return c.json(
        { error: { code: err.code, message: err.message, details: err.details }, trace_id: traceId },
        err.status as ContentfulStatusCode,
      );
    }
    console.error(JSON.stringify({ level: 'error', msg: err.message, stack: err.stack, traceId }));
    return c.json({ error: { code: 'internal', message: 'Something went wrong' }, trace_id: traceId }, 500);
  });

  return app;
}
