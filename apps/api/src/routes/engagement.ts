import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import {
  COUPON_EMAIL_TEMPLATE,
  COUPON_FORMATS,
  createFeedback,
  deleteReview,
  DomainError,
  getProductReviews,
  getSetting,
  getUserCoupon,
  listCouponsForStaff,
  listFeedbackForStaff,
  listMyFeedback,
  listPartnerCoupons,
  listReviewsForStaff,
  listUserCoupons,
  loadMediaSettings,
  rateMyFeedback,
  replyToMyFeedback,
  reportReview,
  saveReview,
  setCouponUsed,
  staffReplyFeedback,
  staffSetFeedbackStatus,
  staffSetReview,
  staffSetReviewPhoto,
  staffWithdrawCoupon,
  submitPartnerCoupon,
  withdrawPartnerCoupon,
  type ProductReviews,
  type ScreenedPhoto,
  type UserCoupon,
} from '@mera/domain';
import { mediaSigner, type ScreenRules } from '@mera/media';
import bwipjs from 'bwip-js/node';
import type { Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { AppDeps, AppEnv } from '../types.js';
import {
  AnyObject,
  bearer,
  errorResponses,
  IdempotencyHeader,
  json,
  staffWithRole,
  userActor,
} from './common.js';
import { photoForStorage } from './photos.js';

const jsonBody = <T extends z.ZodType>(schema: T) => ({ content: { 'application/json': { schema } } });
const ok = json(AnyObject, 'OK');
const Id = z.object({ id: z.uuid() });
const partnerAuth = [{ partnerKey: [] }];

const MODERATORS = ['moderator', 'config_admin'] as const;
const SUPPORT = ['support', 'moderator', 'config_admin'] as const;

/** bwip-js names for the coupon code formats. */
const BCID: Record<(typeof COUPON_FORMATS)[number], string> = {
  qr: 'qrcode',
  code128: 'code128',
  ean13: 'ean13',
  upca: 'upca',
  datamatrix: 'datamatrix',
  gs1_128: 'gs1-128',
  databar: 'databarexpanded',
};
const TWO_D = new Set(['qr', 'datamatrix']);

function requirePartner(c: Context<AppEnv>, scope: string) {
  const p = c.get('partner');
  if (!p) throw new DomainError('unauthenticated', 'Send your MERA API key as a Bearer token');
  if (!p.scopes.includes(scope))
    throw new DomainError('forbidden', `This key lacks the ${scope} scope. Ask MERA for a new key.`);
  return p;
}

const PartnerCoupon = z
  .object({
    sourceReference: z
      .string()
      .openapi({ description: 'Your own coupon number. Posting it again updates the coupon.' }),
    title: z.string(),
    offer: z.string().openapi({ description: 'Short, e.g. "$2.00 off" or "Free replacement"' }),
    description: z.string().nullish(),
    terms: z.string().nullish(),
    brand: z.string().openapi({ description: 'One of the brands MERA approved for your organisation' }),
    products: z
      .array(z.object({ type: z.string(), value: z.string() }))
      .optional()
      .openapi({
        description: 'Products it is for (UPC, EAN, GTIN, NDC…). Leave out for every product of the brand.',
      }),
    code: z.string().nullish().openapi({ description: 'What the shop scans' }),
    codeFormat: z.enum(COUPON_FORMATS).nullish(),
    promoCode: z.string().nullish().openapi({ description: 'For online shops' }),
    redeemUrl: z.string().nullish(),
    startsAt: z.string().nullish(),
    expiresAt: z.string(),
    countries: z.array(z.string()).optional(),
    audience: z
      .union([
        z.object({ type: z.literal('all') }),
        z.object({ type: z.literal('recall'), recallReference: z.string() }),
        z.object({ type: z.literal('emails'), emailSha256: z.array(z.string()) }),
      ])
      .optional()
      .openapi({
        description:
          'all (default): everyone who has the products. recall: the people affected by one of your recalls (a replacement). emails: SHA-256 (hex) of each trimmed, lower-case email address; MERA never says who matched.',
      }),
  })
  .openapi('PartnerCoupon', {
    example: {
      sourceReference: 'CW-REPLACE-001',
      title: 'Free replacement granola after the recall',
      offer: 'Free 16 oz bag',
      brand: 'Crunchwell',
      products: [{ type: 'UPC', value: '036000291452' }],
      code: '8110001234567890',
      codeFormat: 'gs1_128',
      expiresAt: '2027-06-30',
      audience: { type: 'recall', recallReference: 'CW-2026-001' },
    },
  });

/**
 * Reviews (with photo screening), coupons (manufacturers post, people use) and feedback, with
 * their console routes.
 */
export function engagementRoutes(deps: AppDeps) {
  const app = new OpenAPIHono<AppEnv>();
  const signer = deps.signer ?? mediaSigner(deps.env.MEDIA_URL_SECRET);
  const store = () => {
    if (!deps.media) throw new Error('No media store');
    return deps.media;
  };
  app.use('/v1/products/*', bodyLimit({ maxSize: 48 * 1024 * 1024 }));

  const photoLinks = async <T extends { media_id: string }>(photos: T[]) => {
    const { url_minutes } = await loadMediaSettings(deps.sql);
    return photos.map((p) => ({
      ...p,
      url: `/v1/media/${p.media_id}?${signer.sign(p.media_id, 'full', url_minutes)}`,
      thumb_url: `/v1/media/${p.media_id}?${signer.sign(p.media_id, 'thumb', url_minutes)}`,
    }));
  };
  const reviewLinks = async (r: ProductReviews) => {
    const all = [...(r.mine ? [r.mine] : []), ...r.reviews];
    for (const rev of all) rev.photos = await photoLinks(rev.photos);
    return r;
  };
  const couponLinks = async (cs: UserCoupon[]) => {
    const { url_minutes } = await loadMediaSettings(deps.sql);
    return cs.map((c) => ({
      ...c,
      code_image_url: c.code ? `/v1/coupon-codes/${c.id}?${signer.sign(c.id, 'full', url_minutes)}` : null,
    }));
  };

  // ---------------------------------------------------------------------------- reviews
  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/products/{id}/reviews',
      tags: ['Reviews'],
      security: bearer,
      summary:
        'Reviews of a catalogue product: summary, my review, everyone else’s (photo links are short-lived)',
      request: { params: Id },
      responses: { 200: json(AnyObject, 'Reviews'), ...errorResponses },
    }),
    async (c) =>
      c.json(
        await reviewLinks(
          await getProductReviews(deps.sql, await userActor(c, deps), c.req.valid('param').id),
        ),
        200,
      ),
  );

  app.openapi(
    createRoute({
      method: 'put',
      path: '/v1/products/{id}/reviews/mine',
      tags: ['Reviews'],
      security: bearer,
      summary:
        'Write or change my review (only if my household has the product). Blocked words are refused; new photos (base64) are screened: refused, held for staff, or shown',
      request: {
        params: Id,
        headers: IdempotencyHeader,
        body: jsonBody(
          z.object({
            rating: z.number().int().min(1).max(5),
            title: z.string().nullish(),
            body: z.string().nullish(),
            keep_photo_ids: z.array(z.uuid()).optional(),
            photos: z.array(z.string()).max(10).optional(),
          }),
        ),
      },
      responses: { 200: json(AnyObject, 'Reviews'), ...errorResponses },
    }),
    async (c) => {
      const actor = await userActor(c, deps);
      const { photos = [], ...review } = c.req.valid('json');
      const rules = await getSetting<ScreenRules>(deps.sql, 'moderation.photo_check', {
        enabled: true,
        block: {},
        hold: {},
      });
      const screened: ScreenedPhoto[] = [];
      for (const image of photos) {
        const photo = await photoForStorage(deps, image);
        screened.push({
          photo,
          scores: rules.enabled && deps.screener ? await deps.screener.screen(photo.full) : null,
        });
      }
      const res = await saveReview(deps.sql, actor, store(), c.req.valid('param').id, review, screened);
      return c.json(await reviewLinks(res), 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'delete',
      path: '/v1/products/{id}/reviews/mine',
      tags: ['Reviews'],
      security: bearer,
      summary: 'Remove my review and its photos',
      request: { params: Id, headers: IdempotencyHeader },
      responses: { 200: json(AnyObject, 'Reviews'), ...errorResponses },
    }),
    async (c) =>
      c.json(
        await reviewLinks(
          await deleteReview(deps.sql, await userActor(c, deps), store(), c.req.valid('param').id),
        ),
        200,
      ),
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/reviews/{id}/report',
      tags: ['Reviews'],
      security: bearer,
      summary: 'Report someone else’s review; enough reports hide it until staff look',
      request: {
        params: Id,
        headers: IdempotencyHeader,
        body: jsonBody(
          z.object({
            reason: z.enum(['offensive', 'spam', 'not_this_product', 'other']),
            note: z.string().nullish(),
          }),
        ),
      },
      responses: { 200: ok, ...errorResponses },
    }),
    async (c) =>
      c.json(
        await reportReview(deps.sql, await userActor(c, deps), c.req.valid('param').id, c.req.valid('json')),
        200,
      ),
  );

  // ---------------------------------------------------------------------------- coupons (people)
  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/coupons',
      tags: ['Coupons'],
      security: bearer,
      summary: 'Coupons I can use now: all of them, or for one item (code images are short-lived links)',
      request: { query: z.object({ item_id: z.uuid().optional() }) },
      responses: { 200: json(AnyObject, 'Coupons'), ...errorResponses },
    }),
    async (c) => {
      const actor = await userActor(c, deps);
      const { item_id } = c.req.valid('query');
      return c.json(
        { data: await couponLinks(await listUserCoupons(deps.sql, actor, { itemId: item_id })) },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/coupons/{id}',
      tags: ['Coupons'],
      security: bearer,
      summary: 'One of my coupons, to show at the till',
      request: { params: Id },
      responses: { 200: json(AnyObject, 'Coupon'), ...errorResponses },
    }),
    async (c) => {
      const coupon = await getUserCoupon(deps.sql, await userActor(c, deps), c.req.valid('param').id);
      return c.json((await couponLinks([coupon]))[0]!, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/coupons/{id}/used',
      tags: ['Coupons'],
      security: bearer,
      summary: 'Mark a coupon used (or not): used ones move to the end of the list',
      request: { params: Id, headers: IdempotencyHeader, body: jsonBody(z.object({ used: z.boolean() })) },
      responses: { 200: json(AnyObject, 'Coupon'), ...errorResponses },
    }),
    async (c) => {
      const coupon = await setCouponUsed(
        deps.sql,
        await userActor(c, deps),
        c.req.valid('param').id,
        c.req.valid('json').used,
      );
      return c.json((await couponLinks([coupon]))[0]!, 200);
    },
  );

  /** The coupon's code as a picture to scan, behind a short-lived signed link. */
  app.get('/v1/coupon-codes/:id', async (c) => {
    const id = c.req.param('id');
    const q = c.req.query();
    if (!z.uuid().safeParse(id).success || !signer.verify(id, 'full', Number(q.exp), q.sig ?? ''))
      return c.json({ error: { code: 'not_found', message: 'This link has expired' } }, 404);
    const [coupon] = await deps.sql<{ code: string | null; code_format: keyof typeof BCID | null }[]>`
      select code, code_format from public.coupon where id = ${id} and status = 'active'`;
    if (!coupon?.code || !coupon.code_format)
      return c.json({ error: { code: 'not_found', message: 'No code' } }, 404);
    const twoD = TWO_D.has(coupon.code_format);
    try {
      const png = await bwipjs.toBuffer({
        bcid: BCID[coupon.code_format],
        text: coupon.code,
        scale: 4,
        ...(twoD ? {} : { height: 22 }),
        paddingwidth: 12,
        paddingheight: 12,
        backgroundcolor: 'FFFFFF',
      });
      return c.body(new Uint8Array(png), 200, {
        'content-type': 'image/png',
        'cache-control': 'private, max-age=600',
      });
    } catch {
      return c.json({ error: { code: 'unprocessable', message: 'The code cannot be drawn' } }, 422);
    }
  });

  // ---------------------------------------------------------------------------- coupons (manufacturers)
  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/partner/coupons',
      tags: ['Manufacturers'],
      security: partnerAuth,
      summary: 'Post a coupon, or update one you posted (same sourceReference)',
      request: { body: jsonBody(PartnerCoupon) },
      responses: { 200: json(AnyObject, 'Published or rejected (with reasons)'), ...errorResponses },
    }),
    async (c) => {
      const p = requirePartner(c, 'coupons:write');
      const res = await submitPartnerCoupon(deps.sql, {
        orgId: p.orgId,
        env: p.env,
        channel: 'api',
        payload: await c.req.json(),
        traceId: c.get('traceId'),
      });
      return c.json(res, res.status === 'rejected' ? (422 as 200) : 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/partner/coupons/{reference}/withdraw',
      tags: ['Manufacturers'],
      security: partnerAuth,
      summary: 'Withdraw one of your coupons: people stop seeing it at once',
      request: { params: z.object({ reference: z.string() }) },
      responses: { 200: ok, ...errorResponses },
    }),
    async (c) => {
      const p = requirePartner(c, 'coupons:write');
      return c.json(await withdrawPartnerCoupon(deps.sql, p.orgId, c.req.valid('param').reference), 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/partner/coupons',
      tags: ['Manufacturers'],
      security: partnerAuth,
      summary: 'Your coupons (nothing about who has them)',
      responses: { 200: ok, ...errorResponses },
    }),
    async (c) => {
      const p = requirePartner(c, 'coupons:read');
      return c.json(
        { data: await listPartnerCoupons(deps.sql, p.orgId), email_template: COUPON_EMAIL_TEMPLATE },
        200,
      );
    },
  );

  // ---------------------------------------------------------------------------- feedback (people)
  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/feedback',
      tags: ['Feedback'],
      security: bearer,
      summary: 'My feedback conversations with MERA',
      responses: { 200: ok, ...errorResponses },
    }),
    async (c) => c.json({ data: await listMyFeedback(deps.sql, await userActor(c, deps)) }, 200),
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/feedback',
      tags: ['Feedback'],
      security: bearer,
      summary: 'Send feedback with a rating',
      request: {
        headers: IdempotencyHeader,
        body: jsonBody(
          z.object({
            rating: z.number().int().min(1).max(5),
            category: z.string(),
            message: z.string(),
            app_version: z.string().nullish(),
          }),
        ),
      },
      responses: { 200: ok, ...errorResponses },
    }),
    async (c) => c.json(await createFeedback(deps.sql, await userActor(c, deps), c.req.valid('json')), 200),
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/feedback/{id}/messages',
      tags: ['Feedback'],
      security: bearer,
      summary: 'Answer in a feedback conversation',
      request: { params: Id, headers: IdempotencyHeader, body: jsonBody(z.object({ message: z.string() })) },
      responses: { 200: ok, ...errorResponses },
    }),
    async (c) =>
      c.json(
        await replyToMyFeedback(
          deps.sql,
          await userActor(c, deps),
          c.req.valid('param').id,
          c.req.valid('json'),
        ),
        200,
      ),
  );

  app.openapi(
    createRoute({
      method: 'put',
      path: '/v1/feedback/{id}/rating',
      tags: ['Feedback'],
      security: bearer,
      summary: 'Change my rating (the first one is kept too)',
      request: {
        params: Id,
        headers: IdempotencyHeader,
        body: jsonBody(z.object({ rating: z.number().int().min(1).max(5) })),
      },
      responses: { 200: ok, ...errorResponses },
    }),
    async (c) =>
      c.json(
        await rateMyFeedback(
          deps.sql,
          await userActor(c, deps),
          c.req.valid('param').id,
          c.req.valid('json'),
        ),
        200,
      ),
  );

  // ---------------------------------------------------------------------------- console
  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/admin/reviews',
      tags: ['Admin: reviews'],
      security: bearer,
      summary: 'Reviews needing a look (reported, hidden, photos held), hidden ones, or all recent ones',
      request: { query: z.object({ filter: z.enum(['attention', 'hidden', 'all']).default('attention') }) },
      responses: { 200: ok, ...errorResponses },
    }),
    async (c) => {
      await staffWithRole(c, deps, [...MODERATORS, 'support', 'read_only']);
      const rows = await listReviewsForStaff(deps.sql, c.req.valid('query').filter);
      for (const r of rows) r.photos = await photoLinks(r.photos);
      return c.json({ data: rows }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/admin/reviews/{id}',
      tags: ['Admin: reviews'],
      security: bearer,
      summary: 'Show or hide a review',
      request: {
        params: Id,
        body: jsonBody(z.object({ status: z.enum(['published', 'hidden']), reason: z.string().nullish() })),
      },
      responses: { 200: ok, ...errorResponses },
    }),
    async (c) =>
      c.json(
        await staffSetReview(
          deps.sql,
          await staffWithRole(c, deps, MODERATORS),
          c.req.valid('param').id,
          c.req.valid('json'),
        ),
        200,
      ),
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/admin/review-photos/{id}',
      tags: ['Admin: reviews'],
      security: bearer,
      summary: 'Approve (show) or reject a review photo; a rejected photo is deleted',
      request: { params: Id, body: jsonBody(z.object({ status: z.enum(['visible', 'rejected']) })) },
      responses: { 200: ok, ...errorResponses },
    }),
    async (c) =>
      c.json(
        await staffSetReviewPhoto(
          deps.sql,
          await staffWithRole(c, deps, MODERATORS),
          store(),
          c.req.valid('param').id,
          c.req.valid('json').status,
        ),
        200,
      ),
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/admin/coupons',
      tags: ['Admin: manufacturers'],
      security: bearer,
      summary: 'Every coupon, with counts (never who)',
      responses: { 200: ok, ...errorResponses },
    }),
    async (c) => {
      await staffWithRole(c, deps, [...SUPPORT, 'read_only']);
      return c.json(
        { data: await listCouponsForStaff(deps.sql), email_template: COUPON_EMAIL_TEMPLATE },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/admin/coupons/{id}/withdraw',
      tags: ['Admin: manufacturers'],
      security: bearer,
      summary: 'Withdraw a coupon',
      request: { params: Id },
      responses: { 200: ok, ...errorResponses },
    }),
    async (c) =>
      c.json(
        await staffWithdrawCoupon(
          deps.sql,
          await staffWithRole(c, deps, MODERATORS),
          c.req.valid('param').id,
        ),
        200,
      ),
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/admin/feedback',
      tags: ['Admin: feedback'],
      security: bearer,
      summary: 'Feedback conversations, with the average first and current rating',
      request: {
        query: z.object({ status: z.enum(['open', 'answered', 'resolved', 'all']).default('open') }),
      },
      responses: { 200: ok, ...errorResponses },
    }),
    async (c) => {
      await staffWithRole(c, deps, [...SUPPORT, 'read_only']);
      return c.json(await listFeedbackForStaff(deps.sql, c.req.valid('query').status), 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/admin/feedback/{id}/reply',
      tags: ['Admin: feedback'],
      security: bearer,
      summary: 'Reply to the person (they get an alert); resolve at the same time if done',
      request: {
        params: Id,
        body: jsonBody(z.object({ message: z.string(), resolve: z.boolean().default(false) })),
      },
      responses: { 200: ok, ...errorResponses },
    }),
    async (c) => {
      const { message, resolve } = c.req.valid('json');
      return c.json(
        await staffReplyFeedback(
          deps.sql,
          await staffWithRole(c, deps, SUPPORT),
          c.req.valid('param').id,
          { message },
          { resolve },
        ),
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/admin/feedback/{id}/status',
      tags: ['Admin: feedback'],
      security: bearer,
      summary: 'Mark resolved, or open again',
      request: { params: Id, body: jsonBody(z.object({ status: z.enum(['open', 'resolved']) })) },
      responses: { 200: ok, ...errorResponses },
    }),
    async (c) =>
      c.json(
        await staffSetFeedbackStatus(
          deps.sql,
          await staffWithRole(c, deps, SUPPORT),
          c.req.valid('param').id,
          c.req.valid('json').status,
        ),
        200,
      ),
  );

  return app;
}
