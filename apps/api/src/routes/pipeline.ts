import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import {
  acknowledgeAlert,
  adminRecall,
  assertHarness,
  DomainError,
  enqueueTask,
  findUserForTest,
  latencyReport,
  listAdminAlerts,
  listNotifications,
  listRawRecords,
  listRecalls,
  listRuns,
  listSources,
  listTestHouseholds,
  NormalizedRecall,
  requestRecallRun,
  startBackfill,
  requestRematch,
  sendTestAlert,
  setHouseholdClock,
  workerStatus,
  type Channel,
} from '@mera/domain';
import type { AppDeps, AppEnv } from '../types.js';
import { AnyObject, bearer, errorResponses, IdempotencyHeader, json, staffActor } from './common.js';

const IdParam = z.object({ id: z.uuid() });
const jsonBody = <T extends z.ZodType>(schema: T) => ({ content: { 'application/json': { schema } } });
const ok = json(AnyObject, 'OK');

/**
 * Console: recalls, sources and runs, deliveries, alerts, latency and the test harness. Reads need
 * any staff role; actions need a role that can change configuration. Test tools also need
 * app_setting harness.enabled, and only ever reach test accounts.
 */
export function pipelineRoutes(deps: AppDeps) {
  const app = new OpenAPIHono<AppEnv>();
  const tag = ['Admin: pipeline'];

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/admin/recalls',
      tags: tag,
      security: bearer,
      summary: 'Recalls, newest first, with match counts by level',
      request: {
        query: z.object({
          q: z.string().optional(),
          source: z.string().optional(),
          before: z.string().optional(),
        }),
      },
      responses: { 200: ok, ...errorResponses },
    }),
    async (c) => {
      await staffActor(c, deps, false);
      const q = c.req.valid('query');
      return c.json(
        {
          data: await listRecalls(deps.sql, {
            q: q.q || undefined,
            sourceKey: q.source || undefined,
            before: q.before,
            limit: 100,
          }),
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/admin/recalls/{id}',
      tags: tag,
      security: bearer,
      summary: 'A recall with its products and every match (score, fields, reason, history)',
      request: { params: IdParam },
      responses: { 200: ok, ...errorResponses },
    }),
    async (c) => {
      await staffActor(c, deps, false);
      return c.json(await adminRecall(deps.sql, c.req.valid('param').id), 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/admin/recalls/{id}/rematch',
      tags: tag,
      security: bearer,
      summary: 'Match this recall against all items again (after a matching-settings change)',
      request: { params: IdParam, headers: IdempotencyHeader },
      responses: { 200: ok, ...errorResponses },
    }),
    async (c) => {
      const actor = await staffActor(c, deps, true);
      return c.json({ task_id: await requestRematch(deps.sql, actor, c.req.valid('param').id) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/admin/sources',
      tags: tag,
      security: bearer,
      summary: 'Recall sources with health and their last run',
      responses: { 200: ok, ...errorResponses },
    }),
    async (c) => {
      await staffActor(c, deps, false);
      return c.json({ data: await listSources(deps.sql) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/admin/sources/{key}/backfill',
      tags: tag,
      security: bearer,
      summary: 'Load history: every recall the source holds since a date, one window per run, newest first',
      request: {
        params: z.object({ key: z.string() }),
        headers: IdempotencyHeader,
        body: jsonBody(z.object({ from: z.iso.date().optional() }).strict()),
      },
      responses: { 200: ok, ...errorResponses },
    }),
    async (c) => {
      const actor = await staffActor(c, deps, true);
      return c.json(
        { run_id: await startBackfill(deps.sql, actor, c.req.valid('param').key, c.req.valid('json').from) },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/admin/sources/{key}/run',
      tags: tag,
      security: bearer,
      summary: 'Run now: fetch from this source at once, outside its schedule',
      request: {
        params: z.object({ key: z.string() }),
        headers: IdempotencyHeader,
        body: jsonBody(
          z.object({ since: z.iso.date().optional(), vehicles: z.array(z.string()).optional() }).strict(),
        ),
      },
      responses: { 200: ok, ...errorResponses },
    }),
    async (c) => {
      const actor = await staffActor(c, deps, true);
      const body = c.req.valid('json');
      return c.json(
        { run_id: await requestRecallRun(deps.sql, actor, c.req.valid('param').key, 'manual', body) },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/admin/runs',
      tags: tag,
      security: bearer,
      summary: 'Recent recall runs',
      request: { query: z.object({ source: z.string().optional() }) },
      responses: { 200: ok, ...errorResponses },
    }),
    async (c) => {
      await staffActor(c, deps, false);
      return c.json(
        { data: await listRuns(deps.sql, { sourceKey: c.req.valid('query').source || undefined }) },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/admin/raw-records',
      tags: tag,
      security: bearer,
      summary: 'Raw records received from real sources (to pick one to replay)',
      request: { query: z.object({ source: z.string().optional(), q: z.string().optional() }) },
      responses: { 200: ok, ...errorResponses },
    }),
    async (c) => {
      await staffActor(c, deps, false);
      const q = c.req.valid('query');
      return c.json(
        { data: await listRawRecords(deps.sql, { sourceKey: q.source || undefined, q: q.q || undefined }) },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/admin/notifications',
      tags: tag,
      security: bearer,
      summary: 'Deliveries; channel=email is the email outbox when no SMTP server is configured',
      request: {
        query: z.object({
          channel: z.string().optional(),
          user: z.string().optional(),
          status: z.string().optional(),
        }),
      },
      responses: { 200: ok, ...errorResponses },
    }),
    async (c) => {
      await staffActor(c, deps, false);
      const q = c.req.valid('query');
      const userId = q.user ? (await findUserForTest(deps.sql, q.user)).id : undefined;
      return c.json(
        {
          data: await listNotifications(deps.sql, {
            channel: q.channel || undefined,
            status: q.status || undefined,
            userId,
          }),
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/admin/alerts',
      tags: tag,
      security: bearer,
      summary: 'Admin alerts (failing or quiet sources)',
      request: { query: z.object({ open: z.enum(['true', 'false']).optional() }) },
      responses: { 200: ok, ...errorResponses },
    }),
    async (c) => {
      await staffActor(c, deps, false);
      return c.json(
        { data: await listAdminAlerts(deps.sql, { open: c.req.valid('query').open === 'true' }) },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/admin/alerts/{id}/ack',
      tags: tag,
      security: bearer,
      summary: 'Acknowledge an alert',
      request: { params: IdParam, headers: IdempotencyHeader },
      responses: { 200: ok, ...errorResponses },
    }),
    async (c) => {
      const actor = await staffActor(c, deps, false);
      await acknowledgeAlert(deps.sql, actor, c.req.valid('param').id);
      return c.json({ ok: true }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/admin/worker',
      tags: tag,
      security: bearer,
      summary: 'Worker queue: due, running and failed tasks, and queued deliveries',
      responses: { 200: ok, ...errorResponses },
    }),
    async (c) => {
      await staffActor(c, deps, false);
      return c.json(await workerStatus(deps.sql), 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/admin/latency',
      tags: tag,
      security: bearer,
      summary: 'Latency report: run → push, item saved → inbox, push delivery (seconds)',
      request: { query: z.object({ hours: z.coerce.number().int().min(1).max(720).optional() }) },
      responses: { 200: ok, ...errorResponses },
    }),
    async (c) => {
      await staffActor(c, deps, false);
      return c.json(await latencyReport(deps.sql, c.req.valid('query').hours ?? 24), 200);
    },
  );

  // ---- Test harness ----

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/admin/test/households',
      tags: tag,
      security: bearer,
      summary: 'Test households (accounts ending in @example.test) and their clocks',
      responses: { 200: ok, ...errorResponses },
    }),
    async (c) => {
      await staffActor(c, deps, false);
      return c.json({ data: await listTestHouseholds(deps.sql) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/admin/test/simulate',
      tags: tag,
      security: bearer,
      summary: 'Publish a made-up recall through the whole pipeline (reaches test accounts only)',
      request: { headers: IdempotencyHeader, body: jsonBody(z.object({ recall: AnyObject })) },
      responses: { 200: ok, ...errorResponses },
    }),
    async (c) => {
      const actor = await staffActor(c, deps, true);
      await assertHarness(deps.sql);
      const parsed = NormalizedRecall.safeParse(c.req.valid('json').recall);
      if (!parsed.success)
        throw new DomainError('validation_failed', 'The recall is not valid', z.flattenError(parsed.error));
      return c.json(
        {
          run_id: await requestRecallRun(deps.sql, actor, 'test.simulator', 'simulate', {
            recall: c.req.valid('json').recall,
          }),
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/admin/test/replay',
      tags: tag,
      security: bearer,
      summary: 'Process a real received record again, as a test recall (reaches test accounts only)',
      request: { headers: IdempotencyHeader, body: jsonBody(z.object({ raw_record_id: z.uuid() })) },
      responses: { 200: ok, ...errorResponses },
    }),
    async (c) => {
      const actor = await staffActor(c, deps, true);
      await assertHarness(deps.sql);
      return c.json(
        { run_id: await requestRecallRun(deps.sql, actor, 'test.simulator', 'replay', c.req.valid('json')) },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/admin/test/clock',
      tags: tag,
      security: bearer,
      summary: 'Move a test household’s clock (days from now; 0 resets) and run its expiry reminders',
      request: {
        headers: IdempotencyHeader,
        body: jsonBody(
          z.object({
            household_id: z.uuid(),
            offset_days: z.number(),
            run_expiry: z.boolean().default(true),
          }),
        ),
      },
      responses: { 200: ok, ...errorResponses },
    }),
    async (c) => {
      const actor = await staffActor(c, deps, true);
      await assertHarness(deps.sql);
      const b = c.req.valid('json');
      await setHouseholdClock(deps.sql, actor, b.household_id, b.offset_days);
      const taskId = b.run_expiry
        ? await enqueueTask(
            deps.sql,
            'expiry.run',
            { householdId: b.household_id },
            { traceId: actor.traceId, requestedBy: actor.id },
          )
        : null;
      return c.json({ ok: true, expiry_task_id: taskId }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/admin/test/expiry-run',
      tags: tag,
      security: bearer,
      summary: 'Run the expiry reminder job now (all households, or one)',
      request: {
        headers: IdempotencyHeader,
        body: jsonBody(z.object({ household_id: z.uuid().optional() })),
      },
      responses: { 200: ok, ...errorResponses },
    }),
    async (c) => {
      const actor = await staffActor(c, deps, true);
      const h = c.req.valid('json').household_id;
      return c.json(
        {
          task_id: await enqueueTask(deps.sql, 'expiry.run', h ? { householdId: h } : {}, {
            traceId: actor.traceId,
            requestedBy: actor.id,
          }),
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/admin/test/channel',
      tags: tag,
      security: bearer,
      summary: 'Channel test: send a test message to one test account on the chosen channels',
      request: {
        headers: IdempotencyHeader,
        body: jsonBody(
          z.object({
            user: z.string().min(3),
            channels: z
              .array(z.enum(['inapp', 'push', 'email', 'sms']))
              .min(1)
              .optional(),
          }),
        ),
      },
      responses: { 200: ok, ...errorResponses },
    }),
    async (c) => {
      const actor = await staffActor(c, deps, true);
      await assertHarness(deps.sql);
      const b = c.req.valid('json');
      const user = await findUserForTest(deps.sql, b.user);
      if (!user.is_test)
        throw new DomainError('forbidden', 'Channel tests go to test accounts (@example.test) only');
      return c.json(
        { data: await sendTestAlert(deps.sql, actor, user.id, b.channels as Channel[] | undefined) },
        200,
      );
    },
  );

  return app;
}
