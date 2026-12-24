import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import {
  DomainError,
  getImport,
  getImportAddress,
  importOrderEmail,
  importReceipt,
  listImports,
  rotateImportAddress,
  loadOcrSettings,
  readLabel,
  userCan,
  type OcrSettings,
} from '@mera/domain';
import { createOcr, OcrError, type OcrEngine, type OcrMode, type PhotoCode } from '@mera/ocr';
import { photoForStorage } from './photos.js';
import { bodyLimit } from 'hono/body-limit';
import type { AppDeps, AppEnv } from '../types.js';
import { AnyObject, bearer, errorResponses, IdempotencyHeader, json, userActor } from './common.js';

/** Most bytes any photo request may send; the setting `ocr.max_image_kb` sets the real limit below it. */
const HARD_LIMIT = 16 * 1024 * 1024;

const PhotoBody = z.object({
  /** The photo, JPEG or PNG, as base64 (a data: URL prefix is allowed). */
  image: z.string().optional(),
  /** Or text already read from it (for example on the phone). */
  text: z.string().max(50_000).optional(),
  category_id: z.uuid().optional(),
  /** Receipts: keep the photo with the products added from it (private to the household). */
  keep_photo: z.boolean().optional(),
});

let shared: { key: string; engine: OcrEngine } | null = null;
/** One engine per process, made again when its settings change in the console. */
function engineFor(s: OcrSettings): OcrEngine {
  const key = JSON.stringify([s.languages, s.workers, s.max_side_px, s.timeout_seconds]);
  if (shared?.key !== key) {
    void shared?.engine.close();
    shared = {
      key,
      engine: createOcr({
        languages: s.languages,
        workers: s.workers,
        maxSidePx: s.max_side_px,
        timeoutMs: s.timeout_seconds * 1000,
      }),
    };
  }
  return shared.engine;
}

/**
 * Label and receipt photos. The photo is read on MERA's own server and then dropped: it is never
 * stored. A label gives values for the add form; a receipt gives lines to add one by one.
 */
export function importRoutes(deps: AppDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.use('/v1/imports/*', bodyLimit({ maxSize: HARD_LIMIT }));

  /** The text of the request's photo (or the text sent instead), after the plan and size checks. */
  const textOf = async (
    userId: string,
    body: z.infer<typeof PhotoBody>,
    mode: OcrMode,
  ): Promise<{
    text: string;
    confidence: number | null;
    ms: number | null;
    codes?: PhotoCode[];
    lines?: { text: string; height: number }[];
  }> => {
    const feature = mode === 'label' ? 'import.label' : 'import.receipt';
    if (!(await userCan(deps.sql, userId, feature)))
      throw new DomainError('entitlement_required', 'Your plan does not include this', { feature });
    if (body.text !== undefined && !body.image) return { text: body.text, confidence: null, ms: null };
    if (!body.image)
      throw new DomainError('validation_failed', 'Send a photo', {
        errors: [{ field: 'image', code: 'required', message: 'Send a photo' }],
      });
    const settings = await loadOcrSettings(deps.sql);
    if (!settings.enabled) throw new DomainError('forbidden', 'Reading photos is turned off');
    const bytes = Buffer.from(body.image.replace(/^data:[^,]*,/, ''), 'base64');
    if (bytes.length > settings.max_image_kb * 1024)
      throw new DomainError('validation_failed', 'The photo is too large', {
        errors: [{ field: 'image', code: 'too_large', message: `Up to ${settings.max_image_kb} KB` }],
      });
    const engine = deps.ocr ?? engineFor(settings);
    try {
      const r = await engine.read(bytes, mode);
      return {
        text: r.text,
        confidence: Math.round(r.confidence),
        ms: r.ms,
        codes: r.codes,
        lines: r.lines.map((l) => ({ text: l.text, height: l.height })),
      };
    } catch (e) {
      if (e instanceof OcrError)
        throw new DomainError('validation_failed', e.message, {
          errors: [{ field: 'image', code: e.code, message: e.message }],
        });
      throw e;
    }
  };

  app.openapi(
    createRoute({
      security: bearer,
      method: 'post',
      path: '/v1/imports/label',
      tags: ['Imports'],
      summary: 'Read a photo of a pack: barcode, GS1 code, lot, dates, serial, model and the product',
      description:
        'Send `image` (base64 JPEG or PNG) or `text`. Barcodes and GS1 DataMatrix codes in the photo are decoded; the product comes from MERA or an outside database by its barcode (or VIN), else `guess` holds the biggest print. With `category_id`, `values` holds the fields that category has. Send one photo per side of the pack: each adds what the others missed. Nothing is saved; the photo is dropped after reading.',
      request: {
        headers: IdempotencyHeader,
        body: { content: { 'application/json': { schema: PhotoBody } } },
      },
      responses: { 200: json(AnyObject, 'What the label says'), ...errorResponses },
    }),
    async (c) => {
      const actor = await userActor(c, deps);
      const body = c.req.valid('json');
      const read = await textOf(actor.id!, body, 'label');
      const r = await readLabel(
        deps.sql,
        actor,
        { text: read.text, category_id: body.category_id, codes: read.codes, lines: read.lines },
        { fetchFn: deps.fetchFn },
      );
      return c.json({ ...r, text: read.text, confidence: read.confidence, ms: read.ms }, 200);
    },
  );

  app.openapi(
    createRoute({
      security: bearer,
      method: 'post',
      path: '/v1/imports/receipt',
      tags: ['Imports'],
      summary: 'Read a receipt photo into lines to add (store, date, quantity, price, likely product)',
      description:
        'Send `image` (base64 JPEG or PNG) or `text`. The lines are kept as an import (GET /v1/imports/{id}); the text is cleared after `retention.receipt_days` and the photo is never stored.',
      request: {
        headers: IdempotencyHeader,
        body: { content: { 'application/json': { schema: PhotoBody } } },
      },
      responses: { 201: json(AnyObject, 'The receipt import'), ...errorResponses },
    }),
    async (c) => {
      const actor = await userActor(c, deps);
      const body = c.req.valid('json');
      const read = await textOf(actor.id!, body, 'receipt');
      // Kept receipts are stored before the lines are read, so a bad photo fails early.
      const keep =
        body.keep_photo && body.image
          ? { store: deps.media!, photo: await photoForStorage(deps, body.image) }
          : undefined;
      const r = await importReceipt(deps.sql, actor, { text: read.text }, keep);
      return c.json({ ...r, confidence: read.confidence, ms: read.ms }, 201);
    },
  );

  app.openapi(
    createRoute({
      security: bearer,
      method: 'get',
      path: '/v1/imports',
      tags: ['Imports'],
      summary: "The household's recent receipts and order emails, newest first",
      request: {
        query: z.object({
          kind: z.enum(['receipt', 'email']).optional(),
          limit: z.coerce.number().int().min(1).max(100).optional(),
        }),
      },
      responses: { 200: json(AnyObject, 'Imports'), ...errorResponses },
    }),
    async (c) => {
      const actor = await userActor(c, deps);
      return c.json({ data: await listImports(deps.sql, actor, c.req.valid('query')) }, 200);
    },
  );

  app.openapi(
    createRoute({
      security: bearer,
      method: 'get',
      path: '/v1/imports/email-address',
      tags: ['Imports'],
      summary: 'My personal address for forwarding order emails (made on first use)',
      responses: { 200: json(AnyObject, 'The address'), ...errorResponses },
    }),
    async (c) => c.json(await getImportAddress(deps.sql, await userActor(c, deps)), 200),
  );

  app.openapi(
    createRoute({
      security: bearer,
      method: 'post',
      path: '/v1/imports/email-address/rotate',
      tags: ['Imports'],
      summary: 'A new forwarding address; the old one stops working at once',
      request: { headers: IdempotencyHeader },
      responses: { 200: json(AnyObject, 'The new address'), ...errorResponses },
    }),
    async (c) => c.json(await rotateImportAddress(deps.sql, await userActor(c, deps)), 200),
  );

  app.openapi(
    createRoute({
      security: bearer,
      method: 'post',
      path: '/v1/imports/email',
      tags: ['Imports'],
      summary: 'Read a pasted order email into products to add',
      description:
        'Send the email as `text` (or `html`), with `subject` and `from` if known. Only order confirmations are read (`not_an_order` otherwise). The lines are kept like a receipt import; the email text is cleared after `retention.email_days`.',
      request: {
        headers: IdempotencyHeader,
        body: {
          content: {
            'application/json': {
              schema: z.object({
                text: z.string().optional(),
                html: z.string().optional(),
                subject: z.string().optional(),
                from: z.string().optional(),
              }),
            },
          },
        },
      },
      responses: { 201: json(AnyObject, 'The order import'), ...errorResponses },
    }),
    async (c) => {
      const actor = await userActor(c, deps);
      return c.json(await importOrderEmail(deps.sql, actor, c.req.valid('json')), 201);
    },
  );

  app.openapi(
    createRoute({
      security: bearer,
      method: 'get',
      path: '/v1/imports/{id}',
      tags: ['Imports'],
      summary: 'A receipt or order-email import with its lines and which are already added',
      request: { params: z.object({ id: z.uuid() }) },
      responses: { 200: json(AnyObject, 'The receipt import'), ...errorResponses },
    }),
    async (c) => {
      const actor = await userActor(c, deps);
      return c.json(await getImport(deps.sql, actor, c.req.valid('param').id), 200);
    },
  );

  return app;
}
