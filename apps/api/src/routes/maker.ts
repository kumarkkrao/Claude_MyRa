import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import {
  addPartnerMember,
  listMakerRecalls,
  listPartnerCoupons,
  listPartnerMembers,
  makerOrgs,
  makerReviews,
  removePartnerMember,
  requireMakerOrg,
  submitMakerRecalls,
  submitPartnerCoupon,
  withdrawPartnerCoupon,
} from '@mera/domain';
import type { Context } from 'hono';
import type { AppDeps, AppEnv } from '../types.js';
import { requireAuth } from '../middleware/core.js';
import { AnyObject, bearer, errorResponses, json, staffActor, userActor } from './common.js';

/**
 * The manufacturer portal (console, after sign-in): people a manufacturer has at MERA, added by
 * staff by email. Same checks as the manufacturer API (approved brands, first recalls reviewed by
 * staff); counts only, never who owns what.
 */
export function makerRoutes(deps: AppDeps) {
  const app = new OpenAPIHono<AppEnv>();
  const tag = ['Manufacturer portal'];
  const OrgParam = z.object({ org: z.uuid() });
  const jsonBody = <T extends z.ZodType>(schema: T) => ({ content: { 'application/json': { schema } } });

  async function member(c: Context<AppEnv>, orgId: string) {
    await userActor(c, deps);
    const auth = requireAuth(c);
    const org = await requireMakerOrg(deps.sql, auth.email, orgId);
    return { org, email: auth.email! };
  }

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/maker/orgs',
      tags: tag,
      security: bearer,
      summary: 'The manufacturers the signed-in person belongs to (empty for everyone else)',
      responses: { 200: json(AnyObject, 'Manufacturers'), ...errorResponses },
    }),
    async (c) => {
      await userActor(c, deps);
      return c.json({ data: await makerOrgs(deps.sql, requireAuth(c).email) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/maker/orgs/{org}/recalls',
      tags: tag,
      security: bearer,
      summary: 'Recalls sent by this manufacturer, with how many households were alerted (a count)',
      request: { params: OrgParam },
      responses: { 200: json(AnyObject, 'Recalls'), ...errorResponses },
    }),
    async (c) => {
      const { org } = await member(c, c.req.valid('param').org);
      return c.json({ data: await listMakerRecalls(deps.sql, org.id) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/maker/orgs/{org}/recalls',
      tags: tag,
      security: bearer,
      summary:
        'Send recalls as CSV (the console import columns; the portal form sends one row). `dry_run` only checks. `env` sandbox posts test recalls that reach test users only.',
      request: {
        params: OrgParam,
        body: jsonBody(
          z.object({
            csv: z.string().min(1).max(2_000_000),
            env: z.enum(['sandbox', 'production']).default('production'),
            dry_run: z.boolean().default(false),
          }),
        ),
      },
      responses: { 200: json(AnyObject, 'Result per recall'), ...errorResponses },
    }),
    async (c) => {
      const { org, email } = await member(c, c.req.valid('param').org);
      const b = c.req.valid('json');
      return c.json(
        await submitMakerRecalls(deps.sql, {
          orgId: org.id,
          env: b.env,
          csv: b.csv,
          dryRun: b.dry_run,
          sender: email,
        }),
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/maker/orgs/{org}/coupons',
      tags: tag,
      security: bearer,
      summary: 'Coupons of this manufacturer',
      request: { params: OrgParam },
      responses: { 200: json(AnyObject, 'Coupons'), ...errorResponses },
    }),
    async (c) => {
      const { org } = await member(c, c.req.valid('param').org);
      return c.json({ data: await listPartnerCoupons(deps.sql, org.id) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/maker/orgs/{org}/coupons',
      tags: tag,
      security: bearer,
      summary: 'Create or update a coupon (same fields as the manufacturer API)',
      request: {
        params: OrgParam,
        body: jsonBody(
          z.object({ env: z.enum(['sandbox', 'production']).default('production'), coupon: AnyObject }),
        ),
      },
      responses: { 200: json(AnyObject, 'Result'), ...errorResponses },
    }),
    async (c) => {
      const { org } = await member(c, c.req.valid('param').org);
      const b = c.req.valid('json');
      return c.json(
        await submitPartnerCoupon(deps.sql, {
          orgId: org.id,
          env: b.env,
          channel: 'portal',
          payload: b.coupon,
          traceId: c.get('traceId'),
        }),
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/maker/orgs/{org}/coupons/withdraw',
      tags: tag,
      security: bearer,
      summary: 'Withdraw a coupon by its reference',
      request: { params: OrgParam, body: jsonBody(z.object({ reference: z.string().min(1).max(100) })) },
      responses: { 200: json(AnyObject, 'Withdrawn'), ...errorResponses },
    }),
    async (c) => {
      const { org } = await member(c, c.req.valid('param').org);
      return c.json(await withdrawPartnerCoupon(deps.sql, org.id, c.req.valid('json').reference), 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/maker/orgs/{org}/reviews',
      tags: tag,
      security: bearer,
      summary:
        'Ratings and latest reviews of this manufacturer’s products (approved brands), as shown publicly',
      request: { params: OrgParam },
      responses: { 200: json(AnyObject, 'Products with reviews'), ...errorResponses },
    }),
    async (c) => {
      const { org } = await member(c, c.req.valid('param').org);
      return c.json({ data: await makerReviews(deps.sql, org.id) }, 200);
    },
  );

  // --- Staff: who may sign in for a manufacturer ---------------------------------------
  const Id = z.object({ id: z.uuid() });

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/admin/partners/{id}/members',
      tags: ['Partners (staff)'],
      security: bearer,
      summary: 'People who may sign in to the manufacturer portal for this organisation',
      request: { params: Id },
      responses: { 200: json(AnyObject, 'Members'), ...errorResponses },
    }),
    async (c) => {
      await staffActor(c, deps, false);
      return c.json({ data: await listPartnerMembers(deps.sql, c.req.valid('param').id) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/admin/partners/{id}/members',
      tags: ['Partners (staff)'],
      security: bearer,
      summary: 'Let a person (by email) sign in to the manufacturer portal for this organisation',
      request: {
        params: Id,
        body: jsonBody(
          z.object({ email: z.string().max(254), role: z.enum(['admin', 'member']).default('member') }),
        ),
      },
      responses: { 200: json(AnyObject, 'Member'), ...errorResponses },
    }),
    async (c) => {
      const actor = await staffActor(c, deps, true);
      return c.json(
        await addPartnerMember(deps.sql, actor, c.req.valid('param').id, c.req.valid('json')),
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/admin/partners/{id}/members/{memberId}/remove',
      tags: ['Partners (staff)'],
      security: bearer,
      summary: 'Take away a person’s portal access',
      request: { params: z.object({ id: z.uuid(), memberId: z.uuid() }) },
      responses: { 200: json(AnyObject, 'Removed'), ...errorResponses },
    }),
    async (c) => {
      const actor = await staffActor(c, deps, true);
      const p = c.req.valid('param');
      await removePartnerMember(deps.sql, actor, p.id, p.memberId);
      return c.json({ ok: true }, 200);
    },
  );

  return app;
}
