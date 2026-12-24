import type { Sql } from '@mera/db';
import { z } from 'zod';
import { getSetting } from './config.js';
import { withTx, type Actor } from './context.js';
import { DomainError } from './errors.js';
import { emitEvent } from './notifications.js';

/**
 * Feedback: a conversation between a person and MERA staff, with a star rating. Staff reply in the
 * console to resolve the issue; the person is alerted, can answer, and can change their rating.
 * The first rating is kept, so the console can show how ratings moved after staff help.
 */

export interface FeedbackSettings {
  categories: string[];
  max_length: number;
}

const loadFeedbackSettings = (sql: Sql) =>
  getSetting<FeedbackSettings>(sql, 'feedback', {
    categories: ['app', 'recalls', 'reminders', 'products', 'coupons', 'other'],
    max_length: 4000,
  });

export interface FeedbackMessage {
  id: string;
  author: 'user' | 'staff';
  body: string;
  created_at: string;
}

export interface Feedback {
  id: string;
  category: string;
  first_rating: number;
  rating: number;
  status: 'open' | 'answered' | 'resolved';
  created_at: string;
  last_message_at: string;
  messages: FeedbackMessage[];
}

function requireUser(actor: Actor): string {
  if (actor.type !== 'user' || !actor.id) throw new DomainError('unauthenticated', 'Sign in required');
  return actor.id;
}

type Row = Omit<Feedback, 'messages' | 'created_at' | 'last_message_at'> & {
  created_at: Date;
  last_message_at: Date;
  user_id: string;
};

async function withMessages(sql: Sql, rows: Row[]): Promise<(Feedback & { user_id: string })[]> {
  if (!rows.length) return [];
  const msgs = await sql<(FeedbackMessage & { feedback_id: string; created_at: Date })[]>`
    select id, feedback_id, author, body, created_at from public.feedback_message
     where feedback_id in ${sql(rows.map((r) => r.id))} order by created_at`;
  return rows.map((r) => ({
    ...r,
    created_at: r.created_at.toISOString(),
    last_message_at: r.last_message_at.toISOString(),
    messages: msgs
      .filter((m) => m.feedback_id === r.id)
      .map((m) => ({ id: m.id, author: m.author, body: m.body, created_at: m.created_at.toISOString() })),
  }));
}

const COLS = `id, user_id, category, first_rating, rating, status, created_at, last_message_at`;

export const NewFeedbackInput = z.object({
  rating: z.number().int().min(1).max(5),
  category: z.string().min(1).max(40),
  message: z.string().trim().min(1).max(8000),
  app_version: z.string().max(40).nullish(),
});

export async function createFeedback(sql: Sql, actor: Actor, raw: unknown): Promise<Feedback> {
  const userId = requireUser(actor);
  const input = NewFeedbackInput.parse(raw);
  const s = await loadFeedbackSettings(sql);
  if (!s.categories.includes(input.category))
    throw new DomainError('validation_failed', 'Choose a topic', {
      errors: [{ field: 'category', code: 'invalid', message: `One of ${s.categories.join(', ')}` }],
    });
  if (input.message.length > s.max_length)
    throw new DomainError('validation_failed', `Up to ${s.max_length} characters`);
  const id = await withTx(sql, actor, async (tx) => {
    const [u] = await tx<{ is_test: boolean }[]>`select is_test from public.app_user where id = ${userId}`;
    const [f] = await tx<{ id: string }[]>`
      insert into public.feedback (user_id, category, first_rating, rating, app_version, is_test)
      values (${userId}, ${input.category}, ${input.rating}, ${input.rating}, ${input.app_version ?? null}, ${!!u?.is_test})
      returning id`;
    await tx`insert into public.feedback_message (feedback_id, author, author_id, body)
             values (${f!.id}, 'user', ${userId}, ${input.message})`;
    return f!.id;
  });
  return getMyFeedback(sql, actor, id);
}

export async function listMyFeedback(sql: Sql, actor: Actor): Promise<Feedback[]> {
  const userId = requireUser(actor);
  const rows = await sql<Row[]>`
    select ${sql.unsafe(COLS)} from public.feedback where user_id = ${userId} order by last_message_at desc limit 100`;
  return (await withMessages(sql, rows)).map(({ user_id: _, ...f }) => f);
}

export async function getMyFeedback(sql: Sql, actor: Actor, id: string): Promise<Feedback> {
  const f = (await listMyFeedback(sql, actor)).find((x) => x.id === id);
  if (!f) throw new DomainError('not_found', 'No such feedback');
  return f;
}

export const FeedbackReplyInput = z.object({ message: z.string().trim().min(1).max(8000) });
export const FeedbackRatingInput = z.object({ rating: z.number().int().min(1).max(5) });

/** The person answers in their conversation; it opens again for staff. */
export async function replyToMyFeedback(sql: Sql, actor: Actor, id: string, raw: unknown): Promise<Feedback> {
  const userId = requireUser(actor);
  const { message } = FeedbackReplyInput.parse(raw);
  await getMyFeedback(sql, actor, id);
  await withTx(sql, actor, async (tx) => {
    await tx`insert into public.feedback_message (feedback_id, author, author_id, body) values (${id}, 'user', ${userId}, ${message})`;
    await tx`update public.feedback set status = 'open', last_message_at = now(), updated_at = now() where id = ${id}`;
  });
  return getMyFeedback(sql, actor, id);
}

/** The person changes their rating (for example once staff solved the problem). */
export async function rateMyFeedback(sql: Sql, actor: Actor, id: string, raw: unknown): Promise<Feedback> {
  const { rating } = FeedbackRatingInput.parse(raw);
  await getMyFeedback(sql, actor, id);
  await withTx(
    sql,
    actor,
    (tx) => tx`update public.feedback set rating = ${rating}, updated_at = now() where id = ${id}`,
  );
  return getMyFeedback(sql, actor, id);
}

// ---------------------------------------------------------------------------
// Staff
// ---------------------------------------------------------------------------

export async function listFeedbackForStaff(
  sql: Sql,
  status: 'open' | 'answered' | 'resolved' | 'all' = 'open',
) {
  const rows = await sql<(Row & { email: string | null; display_name: string | null; is_test: boolean })[]>`
    select f.id, f.user_id, f.category, f.first_rating, f.rating, f.status, f.created_at, f.last_message_at,
           f.is_test, u.email, u.display_name
      from public.feedback f join public.app_user u on u.id = f.user_id
     where ${status} = 'all' or f.status = ${status}
     order by f.last_message_at desc limit 200`;
  const [stats] = await sql<
    { count: number; first_avg: string | null; now_avg: string | null; open: number }[]
  >`
    select count(*)::int as count, round(avg(first_rating)::numeric, 2)::text as first_avg,
           round(avg(rating)::numeric, 2)::text as now_avg, count(*) filter (where status = 'open')::int as open
      from public.feedback where not is_test`;
  return {
    stats: {
      count: stats?.count ?? 0,
      open: stats?.open ?? 0,
      first_average: stats?.first_avg ? Number(stats.first_avg) : null,
      average: stats?.now_avg ? Number(stats.now_avg) : null,
    },
    data: await withMessages(sql, rows),
  };
}

/** Staff reply: the person gets an alert (in the app, push and email by default). */
export async function staffReplyFeedback(
  sql: Sql,
  actor: Actor,
  id: string,
  raw: unknown,
  opts: { resolve?: boolean } = {},
) {
  const { message } = FeedbackReplyInput.parse(raw);
  if (!actor.id) throw new DomainError('unauthenticated', 'Sign in required');
  await withTx(sql, actor, async (tx) => {
    const [f] = await tx<
      { user_id: string; is_test: boolean }[]
    >`select user_id, is_test from public.feedback where id = ${id}`;
    if (!f) throw new DomainError('not_found', 'No such feedback');
    const [m] = await tx<{ id: string }[]>`
      insert into public.feedback_message (feedback_id, author, author_id, body) values (${id}, 'staff', ${actor.id}, ${message})
      returning id`;
    await tx`
      update public.feedback
         set status = ${opts.resolve ? 'resolved' : 'answered'}, last_message_at = now(), updated_at = now(),
             resolved_at = ${opts.resolve ? new Date() : null}, resolved_by = ${opts.resolve ? actor.id : null}
       where id = ${id}`;
    const [hh] = await tx<{ household_id: string }[]>`
      select household_id from public.household_member where user_id = ${f.user_id} and invite_status = 'active' limit 1`;
    if (hh)
      await emitEvent(tx, {
        type: 'feedback.reply',
        dedupeKey: `feedback:${m!.id}`,
        householdId: hh.household_id,
        userIds: [f.user_id],
        payload: { feedback_id: id, preview: message.length > 160 ? `${message.slice(0, 157)}…` : message },
        isTest: f.is_test,
        traceId: actor.traceId,
      });
  });
  return { id, status: opts.resolve ? 'resolved' : 'answered' };
}

export async function staffSetFeedbackStatus(
  sql: Sql,
  actor: Actor,
  id: string,
  status: 'open' | 'resolved',
) {
  return withTx(sql, actor, async (tx) => {
    const [f] = await tx<{ id: string }[]>`
      update public.feedback
         set status = ${status}, updated_at = now(),
             resolved_at = ${status === 'resolved' ? new Date() : null}, resolved_by = ${status === 'resolved' ? actor.id : null}
       where id = ${id} returning id`;
    if (!f) throw new DomainError('not_found', 'No such feedback');
    return { id, status };
  });
}
