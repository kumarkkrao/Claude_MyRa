import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import {
  addPartnerSender,
  createPartner,
  CreatePartnerInput,
  DomainError,
  getSetting,
  importRecallCsv,
  importTokenOf,
  InboundEmail,
  loadEmailImportSettings,
  receiveOrderEmail,
  issuePartnerKey,
  listPartners,
  listSubmissions,
  partnerDetail,
  RECALL_EMAIL_TEMPLATE,
  RecallImportInput,
  receiveRecallEmail,
  revokePartnerKey,
  revokePartnerSender,
  reviewSubmission,
  setPartnerBrands,
  submitPartnerRecall,
  updatePartner,
  UpdatePartnerInput,
  withdrawPartnerRecall,
  type PartnerPrincipal,
} from '@mera/domain';
import type { Context } from 'hono';
import { createHash, timingSafeEqual } from 'node:crypto';
import type { AppDeps, AppEnv } from '../types.js';
import { AnyObject, bearer, errorResponses, json, staffActor } from './common.js';

const jsonBody = <T extends z.ZodType>(schema: T) => ({ content: { 'application/json': { schema } } });
const ok = json(AnyObject, 'OK');
const partnerAuth = [{ partnerKey: [] }];

function requirePartner(c: Context<AppEnv>, scope: string): PartnerPrincipal {
  const p = c.get('partner');
  if (!p) throw new DomainError('unauthenticated', 'Send your MERA API key as a Bearer token');
  if (!p.scopes.includes(scope)) throw new DomainError('forbidden', `This key lacks the ${scope} scope`);
  return p;
}

/** The recall format manufacturers post: the same one MERA's own sources produce. */
const RecallBody = z
  .object({
    sourceReference: z
      .string()
      .openapi({ description: 'Your own recall number. Posting it again updates the recall.' }),
    title: z.string(),
    description: z.string().nullish(),
    hazard: z.string().nullish(),
    remedy: z.string().nullish(),
    severity: z.enum(['class_i', 'class_ii', 'class_iii', 'high', 'medium', 'low', 'unknown']).optional(),
    status: z.enum(['ongoing', 'completed', 'terminated', 'withdrawn']).optional(),
    officialUrl: z.string().nullish(),
    publishedAt: z.string().nullish(),
    countries: z.array(z.string()),
    categoryKeys: z.array(z.string()).optional(),
    products: z.array(
      z.object({
        brand: z
          .string()
          .openapi({ description: 'Must be one of the brands MERA approved for your organisation.' }),
        name: z.string().nullish(),
        description: z.string().nullish(),
        categoryKey: z.string().nullish(),
        identifiers: z.array(z.object({ type: z.string(), value: z.string() })).optional(),
        lotSpecs: z.array(z.record(z.string(), z.unknown())).optional(),
        dateSpecs: z.array(z.record(z.string(), z.unknown())).optional(),
      }),
    ),
  })
  .passthrough()
  .openapi('PartnerRecall', {
    example: {
      sourceReference: 'CW-2026-001',
      title: 'Crunchwell Honey Oat Granola recalled for undeclared peanuts',
      hazard: 'Contains peanuts not listed on the label',
      remedy: 'Do not eat. Return it to the store for a refund.',
      severity: 'class_i',
      countries: ['US'],
      products: [
        {
          brand: 'Crunchwell',
          name: 'Honey Oat Granola 16 oz',
          identifiers: [{ type: 'UPC', value: '036000291452' }],
          lotSpecs: [{ kind: 'list', values: ['L2401', 'L2402'] }],
          dateSpecs: [{ dateType: 'best_before', from: '2027-01-01', to: '2027-03-31' }],
        },
      ],
    },
  });

/**
 * The manufacturer API: verified organisations post, update and withdraw their recalls with an API
 * key. Writes need an Idempotency-Key like every other write. Posted recalls go through the same
 * matching and alerts as official sources, immediately unless MERA set the organisation to the
 * daily schedule. An organisation's first recalls may be held for MERA review.
 */
export function partnerRoutes(deps: AppDeps) {
  const app = new OpenAPIHono<AppEnv>();
  const tag = ['Manufacturers'];

  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/partner/recalls',
      tags: tag,
      security: partnerAuth,
      summary: 'Post a recall, or update one you posted (same sourceReference)',
      request: { body: jsonBody(RecallBody) },
      responses: {
        200: json(AnyObject, 'Published, held for review or rejected (with reasons)'),
        ...errorResponses,
      },
    }),
    async (c) => {
      const p = requirePartner(c, 'recalls:write');
      const res = await submitPartnerRecall(deps.sql, {
        orgId: p.orgId,
        env: p.env,
        channel: 'api',
        payload: await c.req.json(),
        credentialId: p.credentialId,
        traceId: c.get('traceId'),
      });
      return c.json(res, res.status === 'rejected' ? (422 as 200) : 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/partner/recalls/{reference}/withdraw',
      tags: tag,
      security: partnerAuth,
      summary: 'Withdraw a recall you posted (people who were alerted are told)',
      request: { params: z.object({ reference: z.string().min(1).max(200) }) },
      responses: { 200: ok, ...errorResponses },
    }),
    async (c) => {
      const p = requirePartner(c, 'recalls:write');
      const res = await withdrawPartnerRecall(deps.sql, {
        orgId: p.orgId,
        env: p.env,
        reference: c.req.valid('param').reference,
        credentialId: p.credentialId,
        traceId: c.get('traceId'),
      });
      return c.json(res, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/partner/submissions',
      tags: tag,
      security: partnerAuth,
      summary: 'Your recent submissions and what happened to each',
      request: {
        query: z.object({ status: z.enum(['published', 'held_for_review', 'rejected']).optional() }),
      },
      responses: { 200: ok, ...errorResponses },
    }),
    async (c) => {
      const p = requirePartner(c, 'recalls:read');
      const rows = await listSubmissions(deps.sql, {
        orgId: p.orgId,
        status: c.req.valid('query').status,
        limit: 100,
      });
      return c.json({ data: rows.map(({ org_name: _o, org_id: _i, payload: _p, ...r }) => r) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/partner/me',
      tags: tag,
      security: partnerAuth,
      summary: 'Your organisation, approved brands and key',
      responses: { 200: ok, ...errorResponses },
    }),
    async (c) => {
      const p = c.get('partner');
      if (!p) throw new DomainError('unauthenticated', 'Send your MERA API key as a Bearer token');
      const d = await partnerDetail(deps.sql, p.orgId);
      return c.json(
        {
          organisation: { name: d.name, status: d.status },
          brands: d.brands.map((b) => b.brand),
          key: { env: p.env, scopes: p.scopes },
        },
        200,
      );
    },
  );

  /**
   * The inbound mail service forwards each email sent to MERA's recall address here, with the
   * shared secret and its DKIM/SPF results. Off until INBOUND_EMAIL_SECRET is set.
   */
  app.post('/webhooks/inbound-email', async (c) => {
    const secret = deps.env.INBOUND_EMAIL_SECRET;
    if (!secret) return c.json({ error: { code: 'not_found', message: 'No such endpoint' } }, 404);
    const given = createHash('sha256')
      .update(c.req.header('x-mera-inbound-secret') ?? '')
      .digest();
    if (!timingSafeEqual(given, createHash('sha256').update(secret).digest()))
      return c.json({ error: { code: 'unauthenticated', message: 'Bad secret' } }, 401);
    const raw = await c.req.json().catch(() => null);
    // Mail for a person's import address is an order email; anything else is a recall email.
    const to = InboundTo.safeParse(raw);
    if (to.success && to.data.to.length) {
      const { domain } = await loadEmailImportSettings(deps.sql);
      if (importTokenOf(to.data.to, domain)) {
        const res = await receiveOrderEmail(deps.sql, to.data, { traceId: c.get('traceId') });
        return c.json({ status: res.status }, 200);
      }
    }
    const body = InboundEmail.safeParse(raw);
    if (!body.success) return c.json({ error: { code: 'validation_failed', message: 'Invalid email' } }, 422);
    const res = await receiveRecallEmail(deps.sql, body.data, { traceId: c.get('traceId') });
    // Always 200, so the mail service does not retry mail MERA chose to ignore.
    return c.json({ status: res.status }, 200);
  });

  return app;
}

/** Console: organisations, their brands, email senders and keys; submissions; recall CSV import. */
export function partnerAdminRoutes(deps: AppDeps) {
  const app = new OpenAPIHono<AppEnv>();
  const tag = ['Admin: manufacturers'];
  const Id = z.object({ id: z.uuid() });

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/admin/partners',
      tags: tag,
      security: bearer,
      summary: 'Manufacturer organisations',
      responses: { 200: ok, ...errorResponses },
    }),
    async (c) => {
      await staffActor(c, deps, false);
      return c.json(
        {
          data: await listPartners(deps.sql),
          email_address: await getSetting<string>(deps.sql, 'partner.email.address', ''),
          email_template: RECALL_EMAIL_TEMPLATE,
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/admin/partners',
      tags: tag,
      security: bearer,
      summary: 'Add an organisation (starts as applied)',
      request: { body: jsonBody(CreatePartnerInput) },
      responses: { 200: ok, ...errorResponses },
    }),
    async (c) => {
      const actor = await staffActor(c, deps, true);
      return c.json(await createPartner(deps.sql, actor, c.req.valid('json')), 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/admin/partners/{id}',
      tags: tag,
      security: bearer,
      summary: 'One organisation with brands, senders, keys and usage',
      request: { params: Id },
      responses: { 200: ok, ...errorResponses },
    }),
    async (c) => {
      await staffActor(c, deps, false);
      return c.json(await partnerDetail(deps.sql, c.req.valid('param').id), 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'patch',
      path: '/v1/admin/partners/{id}',
      tags: tag,
      security: bearer,
      summary: 'Verify, suspend or change an organisation',
      request: { params: Id, body: jsonBody(UpdatePartnerInput) },
      responses: { 200: ok, ...errorResponses },
    }),
    async (c) => {
      const actor = await staffActor(c, deps, true);
      return c.json(await updatePartner(deps.sql, actor, c.req.valid('param').id, c.req.valid('json')), 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/admin/partners/{id}/brands',
      tags: tag,
      security: bearer,
      summary: 'Approve or remove brands the organisation may post recalls for',
      request: {
        params: Id,
        body: jsonBody(
          z.object({
            add: z.array(z.string().max(200)).default([]),
            remove: z.array(z.string()).default([]),
          }),
        ),
      },
      responses: { 200: ok, ...errorResponses },
    }),
    async (c) => {
      const actor = await staffActor(c, deps, true);
      const b = c.req.valid('json');
      return c.json(await setPartnerBrands(deps.sql, actor, c.req.valid('param').id, b.add, b.remove), 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/admin/partners/{id}/senders',
      tags: tag,
      security: bearer,
      summary: 'Approve an email address the organisation may send recalls from',
      request: { params: Id, body: jsonBody(z.object({ email: z.email() })) },
      responses: { 200: ok, ...errorResponses },
    }),
    async (c) => {
      const actor = await staffActor(c, deps, true);
      return c.json(
        await addPartnerSender(deps.sql, actor, c.req.valid('param').id, c.req.valid('json').email),
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/admin/partners/{id}/senders/{senderId}/revoke',
      tags: tag,
      security: bearer,
      summary: 'Stop accepting email from an address',
      request: { params: z.object({ id: z.uuid(), senderId: z.uuid() }) },
      responses: { 200: ok, ...errorResponses },
    }),
    async (c) => {
      const actor = await staffActor(c, deps, true);
      const p = c.req.valid('param');
      return c.json(await revokePartnerSender(deps.sql, actor, p.id, p.senderId), 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/admin/partners/{id}/keys',
      tags: tag,
      security: bearer,
      summary: 'Issue an API key. The full key is in this response only; MERA keeps just a hash.',
      request: {
        params: Id,
        body: jsonBody(
          z.object({ env: z.enum(['sandbox', 'production']), scopes: z.array(z.string()).optional() }),
        ),
      },
      responses: { 200: ok, ...errorResponses },
    }),
    async (c) => {
      const actor = await staffActor(c, deps, true);
      c.header('cache-control', 'no-store');
      return c.json(
        await issuePartnerKey(deps.sql, actor, c.req.valid('param').id, c.req.valid('json')),
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/admin/partners/{id}/keys/{keyId}/revoke',
      tags: tag,
      security: bearer,
      summary: 'Revoke an API key (stops working at once)',
      request: { params: z.object({ id: z.uuid(), keyId: z.uuid() }) },
      responses: { 200: ok, ...errorResponses },
    }),
    async (c) => {
      const actor = await staffActor(c, deps, true);
      const p = c.req.valid('param');
      return c.json(await revokePartnerKey(deps.sql, actor, p.id, p.keyId), 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/admin/partner-submissions',
      tags: tag,
      security: bearer,
      summary: 'Manufacturer submissions, newest first',
      request: { query: z.object({ status: z.string().optional(), org: z.uuid().optional() }) },
      responses: { 200: ok, ...errorResponses },
    }),
    async (c) => {
      await staffActor(c, deps, false);
      const q = c.req.valid('query');
      return c.json(
        { data: await listSubmissions(deps.sql, { status: q.status || undefined, orgId: q.org }) },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/admin/partner-submissions/{id}/review',
      tags: tag,
      security: bearer,
      summary: 'Publish or reject a recall held for review',
      request: {
        params: Id,
        body: jsonBody(
          z.object({ decision: z.enum(['publish', 'reject']), reason: z.string().max(1000).optional() }),
        ),
      },
      responses: { 200: ok, ...errorResponses },
    }),
    async (c) => {
      const actor = await staffActor(c, deps, true);
      const b = c.req.valid('json');
      return c.json(
        await reviewSubmission(deps.sql, actor, c.req.valid('param').id, b.decision, b.reason),
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/admin/partner-email',
      tags: tag,
      security: bearer,
      summary:
        'Process a recall email by hand (pasted), with the same sender checks as the mail hook; for when mail did not arrive, and for testing',
      request: {
        body: jsonBody(
          z.object({
            from: z.string().min(3).max(320),
            subject: z.string().max(1000).default(''),
            text: z.string().min(1).max(200_000),
          }),
        ),
      },
      responses: { 200: ok, ...errorResponses },
    }),
    async (c) => {
      await staffActor(c, deps, true);
      const b = c.req.valid('json');
      // Staff vouch for the message, as the mail service's DKIM check would.
      return c.json(
        await receiveRecallEmail(deps.sql, { ...b, dkim: 'pass' }, { traceId: c.get('traceId') }),
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/admin/recalls/import',
      tags: ['Admin: pipeline'],
      security: bearer,
      summary: 'Import recalls from CSV (dry run by default): one row per affected product',
      request: { body: jsonBody(RecallImportInput) },
      responses: { 200: ok, ...errorResponses },
    }),
    async (c) => {
      const actor = await staffActor(c, deps, true);
      return c.json(await importRecallCsv(deps.sql, actor, c.req.valid('json')), 200);
    },
  );

  return app;
}

/** The parts of an inbound email the order-email path reads (`to` may be one address or a list). */
const InboundTo = z.object({
  to: z
    .union([z.string().max(2000), z.array(z.string().max(500)).max(50)])
    .transform((v) => (Array.isArray(v) ? v : v.split(','))),
  from: z.string().max(500).optional(),
  subject: z.string().max(1000).optional(),
  text: z.string().max(500_000).optional(),
  html: z.string().max(2_000_000).optional(),
});
