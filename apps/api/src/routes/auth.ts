import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import {
  DomainError,
  ensureUser,
  finishTwoStep,
  listLocalAuthEmails,
  loadAuthSettings,
  localSignIn,
  localSignUp,
  localSocialSignIn,
  needsTwoStep,
  requestPasswordReset,
  resetPassword,
  startTwoStep,
  withTx,
  type LocalUser,
} from '@mera/domain';
import { SignJWT } from 'jose';
import type { Context } from 'hono';
import type { AppDeps, AppEnv } from '../types.js';
import { AnyObject, errorResponses, json } from './common.js';

/**
 * Sign-in. `GET /v1/auth/config` tells the app and the console which sign-in to show: "supabase"
 * on live servers (the screens call Supabase Auth directly), "local" on a developer's or tester's
 * PC (APP_ENV=development, no SUPABASE_URL), where the /v1/auth/local routes below stand in for it
 * with the same screens. The local routes answer 404 anywhere else.
 */
export function authRoutes(deps: AppDeps) {
  const app = new OpenAPIHono<AppEnv>();
  const env = deps.env;
  const local = env.APP_ENV === 'development' && !!env.SUPABASE_JWT_SECRET && !env.SUPABASE_URL;
  const tag = ['Sign-in'];

  const guard = () => {
    if (!local) throw new DomainError('not_found', 'Local sign-in is only on a development PC');
  };

  /** A token like the ones Supabase issues, signed with the local secret. */
  async function issue(
    c: Context<AppEnv>,
    user: LocalUser,
    opts: { remember: boolean; aal: 'aal1' | 'aal2' },
  ) {
    const s = await loadAuthSettings(deps.sql);
    const seconds = opts.remember ? s.remember_me_days * 86400 : s.session_hours * 3600;
    const token = await new SignJWT({ email: user.email, role: 'authenticated', aal: opts.aal })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(user.id)
      .setAudience(env.JWT_AUDIENCE)
      .setIssuedAt()
      .setExpirationTime(`${seconds}s`)
      .sign(new TextEncoder().encode(env.SUPABASE_JWT_SECRET!));
    // The MERA profile, created at once so the name given at sign-up is kept.
    await ensureUser(deps.sql, { userId: user.id, email: user.email }, c.get('traceId'));
    if (user.display_name)
      await withTx(
        deps.sql,
        { type: 'user', id: user.id, traceId: c.get('traceId') },
        (tx) =>
          tx`update public.app_user set display_name = ${user.display_name} where id = ${user.id} and display_name is null`,
      );
    return {
      token,
      expires_in: seconds,
      remember: opts.remember,
      user: { id: user.id, email: user.email, display_name: user.display_name },
    };
  }

  /** Console sign-ins of staff go through the code step; everything else signs in at once. */
  async function finish(c: Context<AppEnv>, user: LocalUser, remember: boolean, purpose: 'app' | 'console') {
    if (purpose === 'console' && (await needsTwoStep(deps.sql, user.id))) {
      const { challenge, code } = await startTwoStep(deps.sql, user.id);
      return { two_step: { challenge, remember, test_code: code } };
    }
    return issue(c, user, { remember, aal: 'aal1' });
  }

  const Purpose = z.enum(['app', 'console']).default('app');

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/auth/config',
      tags: tag,
      summary: 'Which sign-in the screens use (supabase or local) and its settings',
      responses: { 200: json(AnyObject, 'Sign-in settings') },
    }),
    async (c) => {
      const s = await loadAuthSettings(deps.sql);
      return c.json(
        {
          mode: local ? 'local' : 'supabase',
          providers: s.providers,
          password_min_length: s.password_min_length,
          remember_me_days: s.remember_me_days,
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/auth/local/sign-up',
      tags: tag,
      summary: 'Local PC only: create an account with email and password, and sign in',
      request: {
        body: {
          content: {
            'application/json': {
              schema: z.object({
                email: z.string().max(254),
                password: z.string().max(200),
                display_name: z.string().max(100).optional(),
                remember: z.boolean().default(true),
              }),
            },
          },
        },
      },
      responses: { 200: json(AnyObject, 'Signed in'), ...errorResponses },
    }),
    async (c) => {
      guard();
      const b = c.req.valid('json');
      const user = await localSignUp(deps.sql, b);
      return c.json(await issue(c, user, { remember: b.remember, aal: 'aal1' }), 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/auth/local/sign-in',
      tags: tag,
      summary:
        'Local PC only: sign in with email and password. Staff signing in to the console get a code step (`two_step`) first.',
      request: {
        body: {
          content: {
            'application/json': {
              schema: z.object({
                email: z.string().max(254),
                password: z.string().max(200),
                remember: z.boolean().default(false),
                purpose: Purpose,
              }),
            },
          },
        },
      },
      responses: { 200: json(AnyObject, 'Signed in, or the code step'), ...errorResponses },
    }),
    async (c) => {
      guard();
      const b = c.req.valid('json');
      const user = await localSignIn(deps.sql, b);
      return c.json(await finish(c, user, b.remember, b.purpose), 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/auth/local/social',
      tags: tag,
      summary:
        'Local PC only: stand-in for "Continue with Google / Microsoft" (the screen asks which account, as the real chooser would)',
      request: {
        body: {
          content: {
            'application/json': {
              schema: z.object({
                provider: z.enum(['google', 'microsoft']),
                email: z.string().max(254),
                display_name: z.string().max(100).optional(),
                remember: z.boolean().default(false),
                purpose: Purpose,
              }),
            },
          },
        },
      },
      responses: { 200: json(AnyObject, 'Signed in, or the code step'), ...errorResponses },
    }),
    async (c) => {
      guard();
      const b = c.req.valid('json');
      const user = await localSocialSignIn(deps.sql, b);
      return c.json(await finish(c, user, b.remember, b.purpose), 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/auth/local/two-step',
      tags: tag,
      summary: 'Local PC only: the staff code step; signs in with a two-step (aal2) session',
      request: {
        body: {
          content: {
            'application/json': {
              schema: z.object({
                challenge: z.string().max(100),
                code: z.string().max(20),
                remember: z.boolean().default(false),
              }),
            },
          },
        },
      },
      responses: { 200: json(AnyObject, 'Signed in'), ...errorResponses },
    }),
    async (c) => {
      guard();
      const b = c.req.valid('json');
      const user = await finishTwoStep(deps.sql, b);
      return c.json(await issue(c, user, { remember: b.remember, aal: 'aal2' }), 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/auth/local/forgot',
      tags: tag,
      summary:
        'Local PC only: email a password-reset link (kept for the console, Test → Sign-in emails). Same answer whether or not the account exists.',
      request: {
        body: {
          content: {
            'application/json': {
              schema: z.object({ email: z.string().max(254), return_to: Purpose }),
            },
          },
        },
      },
      responses: { 200: json(AnyObject, 'Accepted'), ...errorResponses },
    }),
    async (c) => {
      guard();
      const b = c.req.valid('json');
      const base = b.return_to === 'console' ? env.CONSOLE_URL : env.APP_WEB_URL;
      await requestPasswordReset(deps.sql, {
        email: b.email,
        linkBase: `${base.replace(/\/+$/, '')}/reset-password`,
      });
      return c.json({ ok: true }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/auth/local/reset',
      tags: tag,
      summary: 'Local PC only: choose a new password with the link from the email',
      request: {
        body: {
          content: {
            'application/json': {
              schema: z.object({ token: z.string().max(100), password: z.string().max(200) }),
            },
          },
        },
      },
      responses: { 200: json(AnyObject, 'Password changed'), ...errorResponses },
    }),
    async (c) => {
      guard();
      const b = c.req.valid('json');
      const user = await resetPassword(deps.sql, b);
      return c.json({ ok: true, email: user.email }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/auth/local/emails',
      tags: tag,
      summary:
        'Local PC only: the sign-in emails a real service would have sent (password resets), newest first',
      responses: { 200: json(AnyObject, 'Emails'), ...errorResponses },
    }),
    async (c) => {
      guard();
      return c.json({ data: await listLocalAuthEmails(deps.sql) }, 200);
    },
  );

  return app;
}
