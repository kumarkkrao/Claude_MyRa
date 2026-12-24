import type { Sql } from '@mera/db';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { getSetting } from './config.js';
import type { Actor } from './context.js';
import { DomainError } from './errors.js';
import { importLines, userContext, type ImportLineSettings, type ReceiptImport } from './imports.js';
import { memberHouseholds } from './items.js';
import { emitEvent } from './notifications.js';
import { readOrderEmail, type OrderEmailRead } from './order-email.js';
import { userCan } from './product-lookup.js';

/**
 * Phase 3.5: order emails. A person forwards order confirmations to their own import address, or
 * pastes one in the app; MERA reads the products and keeps them as an import to add from, line by
 * line, like a receipt. Only order messages are read. The email's text is kept for
 * `retention.email_days`, then cleared; the lines stay. Gmail and Outlook connections come later.
 */

export interface EmailImportSettings extends ImportLineSettings {
  domain: string;
  max_per_day: number;
  max_lines: number;
  order_words: string[];
  skip_words: string[];
}

export async function loadEmailImportSettings(sql: Sql): Promise<EmailImportSettings> {
  return {
    domain: 'in.mera.test',
    max_per_day: 50,
    max_lines: 50,
    match_min: 0.5,
    order_words: ['your order', 'order confirmation', 'order number', 'receipt'],
    skip_words: ['subtotal', 'total', 'tax', 'shipping'],
    fields: {},
    ...(await getSetting<Partial<EmailImportSettings>>(sql, 'import.email', {})),
  };
}

const newToken = () => {
  // 12 characters from a-z0-9 without look-alikes: hard to guess, easy to read.
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  return [...randomBytes(12)].map((b) => alphabet[b % alphabet.length]).join('');
};

export interface ImportAddress {
  address: string;
  created_at: string;
  rotated_at: string | null;
}

/** The person's own import address; made the first time it is asked for. */
export async function getImportAddress(sql: Sql, actor: Actor): Promise<ImportAddress> {
  const ctx = await userContext(sql, actor, 'import.email');
  const { domain } = await loadEmailImportSettings(sql);
  await sql`
    insert into public.email_import_address (user_id, token) values (${ctx.userId}, ${newToken()})
    on conflict (user_id) do nothing`;
  const [row] = await sql<{ token: string; created_at: string; rotated_at: string | null }[]>`
    select token, created_at, rotated_at from public.email_import_address where user_id = ${ctx.userId}`;
  return { address: `${row!.token}@${domain}`, created_at: row!.created_at, rotated_at: row!.rotated_at };
}

/** A new import address (the old one stops working at once), e.g. after unwanted mail. */
export async function rotateImportAddress(sql: Sql, actor: Actor): Promise<ImportAddress> {
  const ctx = await userContext(sql, actor, 'import.email');
  await getImportAddress(sql, actor);
  await sql`update public.email_import_address set token = ${newToken()}, rotated_at = now() where user_id = ${ctx.userId}`;
  return getImportAddress(sql, actor);
}

export const OrderEmailInput = z
  .object({
    text: z.string().max(500_000).optional(),
    html: z.string().max(2_000_000).optional(),
    subject: z.string().max(1000).optional(),
    from: z.string().max(500).optional(),
  })
  .refine((v) => (v.text ?? '').trim() || (v.html ?? '').trim(), {
    message: 'Paste the email',
    path: ['text'],
  });

async function saveOrderImport(
  sql: Sql,
  owner: { userId: string; householdId: string; currency: string },
  mail: z.infer<typeof OrderEmailInput>,
  read: OrderEmailRead,
  settings: EmailImportSettings,
  how: 'forwarded' | 'pasted',
): Promise<ReceiptImport> {
  const currency = read.currency ?? owner.currency;
  const lines = await importLines(sql, settings, {
    date: read.date,
    store: read.merchant,
    currency,
    lines: read.lines,
  });
  const days = await getSetting<number>(sql, 'retention.email_days', 30);
  const extracted = {
    text: (mail.text ?? mail.html ?? '').slice(0, 200_000),
    subject: mail.subject ?? null,
    how,
    method: read.method,
    store: read.merchant,
    order_number: read.order_number,
    date: read.date,
    total: null,
    currency,
    lines,
  };
  const [job] = await sql<{ id: string; created_at: string }[]>`
    insert into public.import_job (household_id, user_id, kind, status, extracted, purge_after)
    values (${owner.householdId}, ${owner.userId}, 'email_forward', 'ready', ${sql.json(extracted as never)},
            now() + make_interval(days => ${days}))
    returning id, created_at`;
  return {
    id: job!.id,
    kind: 'email',
    store: read.merchant,
    date: read.date,
    total: null,
    currency,
    lines,
    created_at: job!.created_at,
    media_id: null,
    order_number: read.order_number,
    subject: mail.subject ?? null,
  };
}

/** An order email pasted in the app. */
export async function importOrderEmail(sql: Sql, actor: Actor, raw: unknown): Promise<ReceiptImport> {
  const mail = OrderEmailInput.parse(raw);
  const ctx = await userContext(sql, actor, 'import.email');
  const settings = await loadEmailImportSettings(sql);
  const read = readOrderEmail(mail, {
    orderWords: settings.order_words,
    skipWords: settings.skip_words,
    dayFirst: ctx.dayFirst,
    maxLines: settings.max_lines,
  });
  if (!read.is_order)
    throw new DomainError('validation_failed', 'This does not look like an order email', {
      errors: [{ field: 'text', code: 'not_an_order', message: 'Not an order confirmation' }],
    });
  if (!read.lines.length)
    throw new DomainError('validation_failed', 'No products were found in this email', {
      errors: [{ field: 'text', code: 'no_lines', message: 'No products found' }],
    });
  return saveOrderImport(
    sql,
    { userId: ctx.userId, householdId: ctx.household.id, currency: ctx.currency },
    mail,
    read,
    settings,
    'pasted',
  );
}

export type ForwardResult =
  | { status: 'imported'; import_id: string; lines: number }
  | {
      status: 'ignored';
      reason: 'unknown_address' | 'not_entitled' | 'not_an_order' | 'no_lines' | 'daily_limit';
    };

/** The local part of the first recipient on MERA's import domain, if any. */
export function importTokenOf(to: string[], domain: string): string | null {
  for (const t of to) {
    const m = /<?([^<>\s@]+)@([^<>\s]+?)>?\s*$/.exec(t.trim());
    if (m && m[2]!.toLowerCase() === domain.toLowerCase()) return m[1]!.toLowerCase().split('+')[0]!;
  }
  return null;
}

/**
 * An email that arrived at someone's import address (from the inbound mail service). Mail to an
 * unknown address, mail that is not an order, and mail past the daily limit are dropped without
 * being stored. The person gets an in-app notice (and push, by default) with the number of products.
 */
export async function receiveOrderEmail(
  sql: Sql,
  mail: { to: string[]; from?: string; subject?: string; text?: string; html?: string },
  opts: { traceId?: string } = {},
): Promise<ForwardResult> {
  const settings = await loadEmailImportSettings(sql);
  const token = importTokenOf(mail.to, settings.domain);
  const [owner] = token
    ? await sql<{ user_id: string; is_test: boolean }[]>`
        select a.user_id, u.is_test from public.email_import_address a join public.app_user u on u.id = a.user_id
         where a.token = ${token} and u.deleted_at is null`
    : [];
  if (!owner) return { status: 'ignored', reason: 'unknown_address' };
  if (!(await userCan(sql, owner.user_id, 'import.email')))
    return { status: 'ignored', reason: 'not_entitled' };
  const [today] = await sql<{ n: number }[]>`
    select count(*)::int as n from public.import_job
     where user_id = ${owner.user_id} and kind = 'email_forward' and created_at > now() - interval '1 day'`;
  if ((today?.n ?? 0) >= settings.max_per_day) return { status: 'ignored', reason: 'daily_limit' };
  const [h] = await memberHouseholds(sql, owner.user_id);
  if (!h) return { status: 'ignored', reason: 'unknown_address' };
  const [country] = await sql<{ date_format: string; currency: string }[]>`
    select date_format, currency from public.country_config where code = ${h.country}`;
  const input = OrderEmailInput.safeParse(mail);
  if (!input.success) return { status: 'ignored', reason: 'no_lines' };
  const read = readOrderEmail(input.data, {
    orderWords: settings.order_words,
    skipWords: settings.skip_words,
    dayFirst: /^d/i.test(country?.date_format ?? 'MM/DD/YYYY'),
    maxLines: settings.max_lines,
  });
  if (!read.is_order) return { status: 'ignored', reason: 'not_an_order' };
  if (!read.lines.length) return { status: 'ignored', reason: 'no_lines' };
  const job = await saveOrderImport(
    sql,
    { userId: owner.user_id, householdId: h.id, currency: country?.currency ?? 'USD' },
    input.data,
    read,
    settings,
    'forwarded',
  );
  await sql.begin((tx) =>
    emitEvent(tx, {
      type: 'import.email',
      dedupeKey: `import.email:${job.id}`,
      householdId: h.id,
      userIds: [owner.user_id],
      payload: {
        merchant: read.merchant ?? 'Order',
        count: job.lines.length,
        import_id: job.id,
        screen: 'import',
      },
      isTest: owner.is_test,
      traceId: opts.traceId ?? null,
    }),
  );
  return { status: 'imported', import_id: job.id, lines: job.lines.length };
}

export interface ImportSummary {
  id: string;
  kind: 'receipt' | 'email';
  store: string | null;
  date: string | null;
  subject: string | null;
  lines: number;
  added: number;
  created_at: string;
}

/** The household's recent receipts and order emails, newest first. */
export async function listImports(
  sql: Sql,
  actor: Actor,
  opts: { kind?: 'receipt' | 'email'; limit?: number } = {},
): Promise<ImportSummary[]> {
  if (actor.type !== 'user' || !actor.id) throw new DomainError('unauthenticated', 'Sign in required');
  const households = (await memberHouseholds(sql, actor.id)).map((h) => h.id);
  if (!households.length) return [];
  const kinds =
    opts.kind === 'receipt'
      ? ['receipt']
      : opts.kind === 'email'
        ? ['email_forward']
        : ['receipt', 'email_forward'];
  const rows = await sql<
    {
      id: string;
      kind: string;
      store: string | null;
      date: string | null;
      subject: string | null;
      lines: number;
      added: number;
      created_at: string;
    }[]
  >`
    select id, kind, extracted ->> 'store' as store, extracted ->> 'date' as date, extracted ->> 'subject' as subject,
           coalesce(jsonb_array_length(extracted -> 'lines'), 0) as lines,
           (select count(*)::int from jsonb_array_elements(extracted -> 'lines') l where l ->> 'item_id' is not null) as added,
           created_at
      from public.import_job
     where household_id in ${sql(households)} and kind in ${sql(kinds)} and extracted is not null
     order by created_at desc limit ${Math.min(opts.limit ?? 20, 100)}`;
  return rows.map((r) => ({ ...r, kind: r.kind === 'email_forward' ? 'email' : 'receipt' }));
}
