import type { Sql, TxSql } from '@mera/db';
import { normText } from '@mera/matching';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { parseCsv } from './catalog-admin.js';
import { getSetting } from './config.js';
import { couponFromEmail, isCouponEmail, submitPartnerCoupon, type CouponResult } from './coupons.js';
import { withTx, type Actor } from './context.js';
import { DomainError } from './errors.js';
import { recallFromEmail, recallsFromRows } from './recall-text.js';
import { getSource, NormalizedRecall, upsertRecall, type SourceRow } from './recalls.js';
import { enqueueTask } from './runs.js';
import { nextRecallRunAt } from './scheduling.js';

/**
 * Manufacturers post their own recalls. An organisation is verified by staff, may post only for the
 * brands staff approved, and posts with an API key (shown once, stored as a hash) or by email from an
 * address staff approved. Its first few recalls can be held for review. Each organisation has its
 * own recall source (trust "verified_manufacturer", processed immediately unless staff change it),
 * so posted recalls go through the same store, matching and alerts as every other source.
 */

export interface PartnerOrg {
  id: string;
  name: string;
  slug: string | null;
  status: 'applied' | 'verified' | 'suspended';
  require_review_first_n: number;
  is_sandbox: boolean;
  contact: Record<string, unknown>;
  notes: string | null;
  verified_at: Date | null;
  created_at: Date;
}

export interface PartnerPrincipal {
  orgId: string;
  credentialId: string;
  env: 'sandbox' | 'production';
  scopes: string[];
}

const ORG_COLS = `id, name, slug, status, require_review_first_n, is_sandbox, contact, notes, verified_at, created_at`;

export const PARTNER_SCOPES = ['recalls:write', 'recalls:read', 'coupons:write', 'coupons:read'] as const;

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

// ---------------------------------------------------------------------------
// Organisations, brands, senders and keys (console)
// ---------------------------------------------------------------------------

export const CreatePartnerInput = z
  .object({
    name: z.string().trim().min(2).max(200),
    slug: z
      .string()
      .regex(/^[a-z][a-z0-9-]{1,40}$/, 'Lower-case letters, digits and dashes')
      .optional(),
    contact: z
      .object({
        name: z.string().max(200).optional(),
        email: z.email().optional(),
        phone: z.string().max(40).optional(),
      })
      .default({}),
    notes: z.string().max(2000).nullish(),
    require_review_first_n: z.number().int().min(0).max(100).optional(),
  })
  .strict();

export const UpdatePartnerInput = z
  .object({
    name: z.string().trim().min(2).max(200).optional(),
    status: z.enum(['applied', 'verified', 'suspended']).optional(),
    require_review_first_n: z.number().int().min(0).max(100).optional(),
    notes: z.string().max(2000).nullish(),
    contact: z.record(z.string(), z.unknown()).optional(),
    processing_mode: z.enum(['immediate', 'scheduled']).optional(),
  })
  .strict();

const slugOf = (name: string) =>
  (normText(name) ?? '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/^([^a-z])/, 'm-$1')
    .slice(0, 40) || 'maker';

export async function createPartner(sql: Sql, actor: Actor, input: z.input<typeof CreatePartnerInput>) {
  const v = CreatePartnerInput.parse(input);
  return withTx(sql, actor, async (tx) => {
    let slug = v.slug ?? slugOf(v.name);
    if (!v.slug) {
      const taken = await tx<
        { slug: string }[]
      >`select slug from public.partner_org where slug like ${slug + '%'}`;
      const names = new Set(taken.map((t) => t.slug));
      for (let i = 2; names.has(slug); i++) slug = `${slugOf(v.name)}-${i}`;
    }
    const [org] = await tx<PartnerOrg[]>`
      insert into public.partner_org (name, slug, contact, notes, require_review_first_n)
      values (${v.name}, ${slug}, ${tx.json(v.contact as never)}, ${v.notes ?? null},
              ${v.require_review_first_n ?? (await getSetting<number>(tx, 'partner.review_first_n', 3))})
      returning ${tx.unsafe(ORG_COLS)}`.catch((e: { code?: string }) => {
      if (e.code === '23505') throw new DomainError('conflict', `The short name "${slug}" is taken`);
      throw e;
    });
    return org!;
  });
}

/** The organisation's own recall source, made on first need. */
export async function partnerSource(
  tx: TxSql | Sql,
  orgId: string,
  env: 'sandbox' | 'production',
): Promise<SourceRow> {
  const [org] = await tx<{ slug: string | null; name: string }[]>`
    select slug, name from public.partner_org where id = ${orgId}`;
  if (!org) throw new DomainError('not_found', 'No such organisation');
  const key = `partner.${org.slug ?? orgId}${env === 'sandbox' ? '.sandbox' : ''}`;
  await tx`
    insert into public.recall_source (key, adapter_key, name, countries, trust_level, is_enabled, processing_mode,
                                      expected_max_quiet_hours, partner_org_id, is_test)
    values (${key}, 'push', ${org.name + (env === 'sandbox' ? ' (sandbox)' : '')}, '{US}', 'verified_manufacturer',
            true, 'immediate', 100000, ${orgId}, ${env === 'sandbox'})
    on conflict (key) do nothing`;
  return getSource(tx, key);
}

export async function updatePartner(
  sql: Sql,
  actor: Actor,
  orgId: string,
  input: z.input<typeof UpdatePartnerInput>,
) {
  const v = UpdatePartnerInput.parse(input);
  return withTx(sql, actor, async (tx) => {
    const [cur] = await tx<
      PartnerOrg[]
    >`select ${tx.unsafe(ORG_COLS)} from public.partner_org where id = ${orgId} for update`;
    if (!cur) throw new DomainError('not_found', 'No such organisation');
    const verifying = v.status === 'verified' && cur.status !== 'verified';
    await tx`
      update public.partner_org set
        name = ${v.name ?? cur.name},
        status = ${v.status ?? cur.status},
        require_review_first_n = ${v.require_review_first_n ?? cur.require_review_first_n},
        notes = ${v.notes === undefined ? cur.notes : v.notes},
        contact = ${tx.json((v.contact ?? cur.contact) as never)},
        verified_by = case when ${verifying} then ${actor.id} else verified_by end,
        verified_at = case when ${verifying} then now() else verified_at end
      where id = ${orgId}`;
    if (v.processing_mode) {
      const src = await partnerSource(tx, orgId, 'production');
      await tx`update public.recall_source set processing_mode = ${v.processing_mode} where id = ${src.id}`;
    }
    // A suspended organisation's keys stop working at once (checked at sign-in); its sources pause.
    await tx`update public.recall_source set is_enabled = ${(v.status ?? cur.status) !== 'suspended'}
              where partner_org_id = ${orgId}`;
    return partnerDetail(tx, orgId);
  });
}

export async function listPartners(sql: Sql) {
  return sql`
    select o.id, o.name, o.slug, o.status, o.require_review_first_n, o.verified_at, o.created_at,
           (select count(*)::int from public.partner_brand b where b.org_id = o.id and b.approved_at is not null) as brands,
           (select count(*)::int from public.partner_credential k where k.org_id = o.id and k.revoked_at is null) as keys,
           (select count(*)::int from public.partner_email_sender e where e.org_id = o.id and e.revoked_at is null) as senders,
           (select count(*)::int from public.partner_submission s where s.org_id = o.id) as submissions,
           (select count(*)::int from public.partner_submission s where s.org_id = o.id and s.status = 'held_for_review') as held,
           (select max(created_at) from public.partner_submission s where s.org_id = o.id) as last_submission_at
      from public.partner_org o order by o.created_at desc`;
}

export async function partnerDetail(sql: Sql | TxSql, orgId: string) {
  const [org] = await sql<
    PartnerOrg[]
  >`select ${sql.unsafe(ORG_COLS)} from public.partner_org where id = ${orgId}`;
  if (!org) throw new DomainError('not_found', 'No such organisation');
  const [brands, senders, keys, sources] = await Promise.all([
    sql`select brand, approved_at from public.partner_brand where org_id = ${orgId} order by brand`,
    sql`select id, email, approved_at, revoked_at, created_at from public.partner_email_sender
         where org_id = ${orgId} order by revoked_at nulls first, email`,
    sql`select id, client_id, env, scopes, last_used_at, revoked_at, created_at from public.partner_credential
         where org_id = ${orgId} order by revoked_at nulls first, created_at desc`,
    sql`select key, processing_mode, is_enabled, is_test, last_success_at from public.recall_source
         where partner_org_id = ${orgId} order by key`,
  ]);
  const usage = await sql`
    select channel, status, count(*)::int as n, max(created_at) as last_at from public.partner_submission
     where org_id = ${orgId} and created_at > now() - interval '30 days' group by channel, status order by channel, status`;
  return { ...org, brands, senders, keys, sources, usage };
}

export async function setPartnerBrands(
  sql: Sql,
  actor: Actor,
  orgId: string,
  add: string[],
  remove: string[],
) {
  return withTx(sql, actor, async (tx) => {
    for (const b of add.map((x) => x.trim()).filter(Boolean))
      await tx`insert into public.partner_brand (org_id, brand, approved_by, approved_at)
               values (${orgId}, ${b}, ${actor.id}, now()) on conflict (org_id, brand) do nothing`;
    for (const b of remove)
      await tx`delete from public.partner_brand where org_id = ${orgId} and brand = ${b}`;
    return partnerDetail(tx, orgId);
  });
}

export async function addPartnerSender(sql: Sql, actor: Actor, orgId: string, email: string) {
  const e = z.email().parse(email.trim().toLowerCase());
  return withTx(sql, actor, async (tx) => {
    const [other] = await tx<{ org_id: string }[]>`
      select org_id from public.partner_email_sender where email = ${e} and revoked_at is null`;
    if (other && other.org_id !== orgId)
      throw new DomainError('conflict', `${e} is already approved for another organisation`);
    if (!other)
      await tx`insert into public.partner_email_sender (org_id, email, approved_by, approved_at)
               values (${orgId}, ${e}, ${actor.id}, now())`;
    return partnerDetail(tx, orgId);
  });
}

export async function revokePartnerSender(sql: Sql, actor: Actor, orgId: string, senderId: string) {
  return withTx(sql, actor, async (tx) => {
    await tx`update public.partner_email_sender set revoked_at = now()
              where id = ${senderId} and org_id = ${orgId} and revoked_at is null`;
    return partnerDetail(tx, orgId);
  });
}

/**
 * A new API key. The full key is returned once and never stored: MERA keeps only a SHA-256 hash of
 * its secret part (the key is 256 random bits, so a fast hash is safe). Production keys need a
 * verified organisation; sandbox keys can be given to any, to build against test data.
 */
export async function issuePartnerKey(
  sql: Sql,
  actor: Actor,
  orgId: string,
  opts: { env: 'sandbox' | 'production'; scopes?: string[] },
) {
  const scopes = opts.scopes?.length ? opts.scopes : [...PARTNER_SCOPES];
  if (scopes.some((s) => !(PARTNER_SCOPES as readonly string[]).includes(s)))
    throw new DomainError('validation_failed', `Scopes must be among ${PARTNER_SCOPES.join(', ')}`);
  return withTx(sql, actor, async (tx) => {
    const [org] = await tx<{ status: string }[]>`select status from public.partner_org where id = ${orgId}`;
    if (!org) throw new DomainError('not_found', 'No such organisation');
    if (opts.env === 'production' && org.status !== 'verified')
      throw new DomainError('conflict', 'Verify the organisation before giving it a production key');
    const prefix = await getSetting<string>(tx, 'partner.api_key_prefix', 'mera_pk');
    const clientId = `${opts.env === 'sandbox' ? 'sb' : 'pk'}${randomBytes(8).toString('hex')}`;
    const secret = randomBytes(32).toString('hex');
    const [row] = await tx<{ id: string; created_at: Date }[]>`
      insert into public.partner_credential (org_id, kind, client_id, secret_hash, scopes, env)
      values (${orgId}, 'api_key', ${clientId}, ${sha256(secret)}, ${scopes}, ${opts.env})
      returning id, created_at`;
    return {
      id: row!.id,
      client_id: clientId,
      env: opts.env,
      scopes,
      api_key: `${prefix}_${clientId}_${secret}`,
    };
  });
}

export async function revokePartnerKey(sql: Sql, actor: Actor, orgId: string, credentialId: string) {
  return withTx(sql, actor, async (tx) => {
    await tx`update public.partner_credential set revoked_at = now()
              where id = ${credentialId} and org_id = ${orgId} and revoked_at is null`;
    return partnerDetail(tx, orgId);
  });
}

/** An API key's organisation, or null when the key is wrong, revoked, or its organisation suspended. */
export async function authenticatePartnerKey(sql: Sql, key: string): Promise<PartnerPrincipal | null> {
  const m = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*?_((?:sb|pk)[0-9a-f]{16})_([0-9a-f]{64})$/.exec(key.trim());
  if (!m) return null;
  const [cred] = await sql<
    {
      id: string;
      org_id: string;
      secret_hash: string;
      env: 'sandbox' | 'production';
      scopes: string[];
      status: string;
    }[]
  >`
    select c.id, c.org_id, c.secret_hash, c.env, c.scopes, o.status
      from public.partner_credential c join public.partner_org o on o.id = c.org_id
     where c.client_id = ${m[1]!} and c.revoked_at is null`;
  if (!cred || cred.status === 'suspended') return null;
  const given = Buffer.from(sha256(m[2]!), 'hex');
  const stored = Buffer.from(cred.secret_hash, 'hex');
  if (given.length !== stored.length || !timingSafeEqual(given, stored)) return null;
  if (cred.env === 'production' && cred.status !== 'verified') return null;
  await sql`update public.partner_credential set last_used_at = now()
             where id = ${cred.id} and (last_used_at is null or last_used_at < now() - interval '1 minute')`;
  return { orgId: cred.org_id, credentialId: cred.id, env: cred.env, scopes: cred.scopes };
}

// ---------------------------------------------------------------------------
// Submissions
// ---------------------------------------------------------------------------

export interface SubmissionResult {
  submission_id: string;
  status: 'published' | 'held_for_review' | 'rejected';
  recall_id: string | null;
  outcome?: 'new' | 'updated' | 'unchanged';
  errors?: unknown;
}

/** Brands on the recall that the organisation is not approved for. */
async function unapprovedBrands(
  tx: TxSql,
  orgId: string,
  r: NormalizedRecall,
): Promise<{ bad: string[]; approved: string[] }> {
  const rows = await tx<{ b: string; brand: string }[]>`
    select normalized_brand as b, brand from public.partner_brand
     where org_id = ${orgId} and approved_at is not null order by brand`;
  const approved = new Set(rows.map((x) => x.b));
  const bad = new Set<string>();
  for (const p of r.products) {
    if (!p.brand?.trim()) bad.add('(no brand)');
    else if (!approved.has(normText(p.brand) ?? '')) bad.add(p.brand);
  }
  return { bad: [...bad], approved: rows.map((x) => x.brand) };
}

/** Category keys a recall names that MERA does not have (they would be dropped silently). */
async function unknownCategories(sql: Sql | TxSql, r: NormalizedRecall): Promise<string[]> {
  const keys = [
    ...new Set([
      ...(r.categoryKeys ?? []),
      ...r.products.map((p) => p.categoryKey).filter((k): k is string => !!k),
    ]),
  ];
  if (!keys.length) return [];
  const known = new Set(
    (await sql<{ key: string }[]>`select key from public.category where key in ${sql(keys)}`).map(
      (c) => c.key,
    ),
  );
  return keys.filter((k) => !known.has(k));
}

/** Store, then match now (immediate) or at the next scheduled run. */
async function publish(tx: TxSql, source: SourceRow, recall: NormalizedRecall, traceId?: string) {
  const res = await upsertRecall(tx, source, recall, { traceId });
  if (res.outcome !== 'unchanged') {
    let runAfter: Date | undefined;
    if (source.processing_mode === 'scheduled') runAfter = await nextRecallRunAt(tx, source.id);
    await enqueueTask(
      tx,
      'match.recall',
      { recallId: res.recallId },
      {
        dedupeKey: `match:${res.recallId}:r${res.revision}`,
        traceId,
        runAfter,
      },
    );
  }
  return res;
}

/**
 * One recall from a manufacturer, whichever way it came. Rejected (and kept, with the reasons) when
 * it is invalid or names a brand the organisation may not post for; held for staff review while
 * the organisation has fewer published recalls than its require_review_first_n; otherwise published.
 */
export async function submitPartnerRecall(
  sql: Sql,
  args: {
    orgId: string;
    env: 'sandbox' | 'production';
    channel: 'api' | 'email' | 'portal';
    payload: unknown;
    credentialId?: string;
    sender?: string;
    traceId?: string;
  },
): Promise<SubmissionResult> {
  const actor: Actor = { type: 'partner', id: null, traceId: args.traceId ?? 'partner' };
  return withTx(sql, actor, async (tx) => {
    const record = async (
      status: SubmissionResult['status'],
      extra: { recallId?: string; errors?: unknown; ref?: string | null },
    ) => {
      const [s] = await tx<{ id: string }[]>`
        insert into public.partner_submission (org_id, channel, status, source_reference, payload, sender, credential_id, recall_id, errors)
        values (${args.orgId}, ${args.channel}, ${status}, ${extra.ref ?? null}, ${tx.json(args.payload as never)},
                ${args.sender ?? null}, ${args.credentialId ?? null}, ${extra.recallId ?? null},
                ${extra.errors === undefined ? null : tx.json(extra.errors as never)})
        returning id`;
      return s!.id;
    };
    const parsed = NormalizedRecall.safeParse(args.payload);
    if (!parsed.success) {
      const errors = z.flattenError(parsed.error);
      const id = await record('rejected', { errors });
      return { submission_id: id, status: 'rejected', recall_id: null, errors };
    }
    const recall = args.payload as NormalizedRecall;
    const ref = recall.sourceReference;
    const unknown = await unknownCategories(tx, recall);
    if (unknown.length) {
      const errors = { categories: unknown, message: `Unknown category: ${unknown.join(', ')}` };
      const id = await record('rejected', { errors, ref });
      return { submission_id: id, status: 'rejected', recall_id: null, errors };
    }
    const { bad, approved } = await unapprovedBrands(tx, args.orgId, recall);
    if (bad.length) {
      const errors = {
        brands: bad,
        approved_brands: approved,
        message: `Not approved to post for: ${bad.join(', ')}. ${
          approved.length
            ? `Approved brands: ${approved.join(', ')}.`
            : 'No brands are approved for this organisation yet.'
        }`,
      };
      const id = await record('rejected', { errors, ref });
      return { submission_id: id, status: 'rejected', recall_id: null, errors };
    }
    const source = await partnerSource(tx, args.orgId, args.env);
    const [org] = await tx<{ require_review_first_n: number }[]>`
      select require_review_first_n from public.partner_org where id = ${args.orgId}`;
    const [{ n } = { n: 0 }] = await tx<{ n: number }[]>`
      select count(*)::int as n from public.partner_submission
       where org_id = ${args.orgId} and status = 'published'`;
    // An update to a recall already published goes straight through; new ones wait while under review.
    const [known] = await tx<{ id: string }[]>`
      select id from public.recall where source_id = ${source.id} and source_reference = ${ref}`;
    if (!known && args.env === 'production' && n < org!.require_review_first_n) {
      const id = await record('held_for_review', { ref });
      return { submission_id: id, status: 'held_for_review', recall_id: null };
    }
    const res = await publish(tx, source, recall, args.traceId);
    const id = await record('published', { recallId: res.recallId, ref });
    return { submission_id: id, status: 'published', recall_id: res.recallId, outcome: res.outcome };
  });
}

/**
 * Withdraw a recall the organisation posted. It is saved as a new version of the recall (status
 * "withdrawn"), so it goes through matching again and the people who were alerted are told.
 */
export async function withdrawPartnerRecall(
  sql: Sql,
  args: {
    orgId: string;
    env: 'sandbox' | 'production';
    reference: string;
    credentialId?: string;
    traceId?: string;
  },
): Promise<SubmissionResult> {
  const [last] = await sql<{ payload: NormalizedRecall }[]>`
    select s.payload from public.partner_submission s
     where s.org_id = ${args.orgId} and s.source_reference = ${args.reference} and s.status = 'published'
     order by s.created_at desc limit 1`;
  if (!last)
    throw new DomainError('not_found', `No published recall ${args.reference} from this organisation`);
  return submitPartnerRecall(sql, {
    orgId: args.orgId,
    env: args.env,
    channel: 'api',
    payload: { ...last.payload, status: 'withdrawn' },
    credentialId: args.credentialId,
    traceId: args.traceId,
  });
}

export async function listSubmissions(
  sql: Sql | TxSql,
  opts: { orgId?: string; status?: string; limit?: number } = {},
) {
  return sql`
    select s.id, s.org_id, o.name as org_name, s.channel, s.status, s.source_reference, s.sender, s.recall_id,
           s.errors, s.created_at, s.reviewed_at, s.payload
      from public.partner_submission s left join public.partner_org o on o.id = s.org_id
     where (${opts.orgId ?? null}::uuid is null or s.org_id = ${opts.orgId ?? null})
       and (${opts.status ?? null}::text is null or s.status = ${opts.status ?? null})
     order by s.created_at desc limit ${opts.limit ?? 100}`;
}

/** Staff decide on a held recall: publish it (matched and alerted now) or reject it. */
export async function reviewSubmission(
  sql: Sql,
  actor: Actor,
  submissionId: string,
  decision: 'publish' | 'reject',
  reason?: string,
) {
  return withTx(sql, actor, async (tx) => {
    const [s] = await tx<{ id: string; org_id: string; status: string; payload: NormalizedRecall }[]>`
      select id, org_id, status, payload from public.partner_submission where id = ${submissionId} for update`;
    if (!s) throw new DomainError('not_found', 'No such submission');
    if (s.status !== 'held_for_review')
      throw new DomainError('conflict', 'This submission is not waiting for review');
    if (decision === 'reject') {
      await tx`update public.partner_submission set status = 'rejected', reviewed_by = ${actor.id}, reviewed_at = now(),
                errors = ${tx.json({ message: reason ?? 'Rejected by MERA staff' } as never)} where id = ${s.id}`;
      return { submission_id: s.id, status: 'rejected' as const, recall_id: null };
    }
    const source = await partnerSource(tx, s.org_id, 'production');
    const res = await publish(tx, source, s.payload, actor.traceId);
    await tx`update public.partner_submission set status = 'published', recall_id = ${res.recallId},
              reviewed_by = ${actor.id}, reviewed_at = now() where id = ${s.id}`;
    return { submission_id: s.id, status: 'published' as const, recall_id: res.recallId };
  });
}

// ---------------------------------------------------------------------------
// Email
// ---------------------------------------------------------------------------

/** What the inbound mail service tells MERA about one message (provider-neutral). */
export const InboundEmail = z.object({
  from: z.string().min(3).max(320),
  subject: z.string().max(1000).default(''),
  text: z.string().max(200_000),
  /** Results of the receiving server's checks for the From domain. */
  dkim: z.enum(['pass', 'fail', 'none']).default('none'),
  spf: z.enum(['pass', 'fail', 'none']).default('none'),
  message_id: z.string().max(500).optional(),
});
export type InboundEmail = z.input<typeof InboundEmail>;

/** "Name <a@b.com>" → "a@b.com". */
export const emailAddressOf = (from: string) => (/<([^>]+)>/.exec(from)?.[1] ?? from).trim().toLowerCase();

/**
 * A recall email. It counts only when it comes from an approved address of a verified organisation
 * and (by default) passed DKIM or SPF, so a forged From line is not enough. Mail from unknown
 * senders is dropped without a trace beyond a count, so the address can't be used to probe MERA.
 */
export async function receiveRecallEmail(
  sql: Sql,
  input: InboundEmail,
  opts: { traceId?: string } = {},
): Promise<SubmissionResult | CouponResult | { status: 'ignored'; reason: string }> {
  const mail = InboundEmail.parse(input);
  const address = emailAddressOf(mail.from);
  const [sender] = await sql<{ org_id: string; status: string }[]>`
    select e.org_id, o.status from public.partner_email_sender e join public.partner_org o on o.id = e.org_id
     where e.email = ${address} and e.revoked_at is null and e.approved_at is not null`;
  if (!sender || sender.status !== 'verified') return { status: 'ignored', reason: 'unknown_sender' };
  const requireAuth = await getSetting<boolean>(sql, 'partner.email.require_auth', true);
  if (requireAuth && mail.dkim !== 'pass' && mail.spf !== 'pass')
    return { status: 'ignored', reason: 'not_authenticated' };
  // The same approved addresses send coupons; a coupon email says so in its first lines.
  if (isCouponEmail(mail.subject, mail.text)) {
    const { payload, errors } = couponFromEmail(mail.text);
    if (errors.length) return { coupon_id: null, status: 'rejected', errors: { messages: errors } };
    return submitPartnerCoupon(sql, {
      orgId: sender.org_id,
      env: 'production',
      channel: 'email',
      payload,
      traceId: opts.traceId,
    });
  }
  const text =
    /^\s*title\s*:/im.test(mail.text) || !mail.subject ? mail.text : `Title: ${mail.subject}\n${mail.text}`;
  const { recall, errors } = recallFromEmail(text);
  if (!recall) {
    const [s] = await sql<{ id: string }[]>`
      insert into public.partner_submission (org_id, channel, status, payload, sender, errors)
      values (${sender.org_id}, 'email', 'rejected', ${sql.json({ subject: mail.subject, text: mail.text.slice(0, 20000) } as never)},
              ${address}, ${sql.json({ messages: errors } as never)})
      returning id`;
    return { submission_id: s!.id, status: 'rejected', recall_id: null, errors: { messages: errors } };
  }
  return submitPartnerRecall(sql, {
    orgId: sender.org_id,
    env: 'production',
    channel: 'email',
    payload: recall,
    sender: address,
    traceId: opts.traceId,
  });
}

// ---------------------------------------------------------------------------
// Recall CSV import by staff
// ---------------------------------------------------------------------------

export const RecallImportInput = z
  .object({
    csv: z.string().min(1).max(5_000_000),
    dry_run: z.boolean().default(true),
    file_name: z.string().max(300).optional(),
  })
  .strict();

/**
 * Staff import recalls from a CSV (one row per affected product; rows sharing a recall number form one
 * recall), e.g. from a manufacturer's spreadsheet or a notice MERA's sources do not cover. They go
 * to the "admin.import" source and are matched and alerted like any other. A dry run checks the
 * file and reports what would happen without saving.
 */
export async function importRecallCsv(sql: Sql, actor: Actor, input: z.input<typeof RecallImportInput>) {
  const v = RecallImportInput.parse(input);
  const rows = parseCsv(v.csv).filter((r) => r.some((c) => c.trim()));
  if (rows.length < 2)
    throw new DomainError('validation_failed', 'The file needs a header row and at least one row');
  const max = await getSetting<number>(sql, 'recall.import.max_rows', 5000);
  if (rows.length - 1 > max) throw new DomainError('validation_failed', `At most ${max} rows in one import`);
  const read = recallsFromRows(rows[0]!, rows.slice(1));
  const errors = read.errors;
  const recalls: typeof read.recalls = [];
  for (const r of read.recalls) {
    const unknown = await unknownCategories(sql, r.recall);
    if (unknown.length) errors.push({ line: r.line, message: `Unknown category: ${unknown.join(', ')}` });
    else recalls.push(r);
  }
  const results: { line: number; reference: string; title: string; products: number; outcome: string }[] = [];
  if (!v.dry_run && errors.length)
    throw new DomainError(
      'validation_failed',
      'Fix the rows with problems first (run a dry run to see them)',
      { errors },
    );
  if (!v.dry_run) {
    await withTx(sql, actor, async (tx) => {
      const source = await getSource(tx, 'admin.import');
      for (const { line, recall } of recalls) {
        const res = await publish(tx, source, recall, actor.traceId);
        results.push({
          line,
          reference: recall.sourceReference,
          title: recall.title,
          products: recall.products.length,
          outcome: res.outcome,
        });
      }
    });
  } else {
    for (const { line, recall } of recalls)
      results.push({
        line,
        reference: recall.sourceReference,
        title: recall.title,
        products: recall.products.length,
        outcome: 'would_save',
      });
  }
  return { dry_run: v.dry_run, rows: rows.length - 1, recalls: results, errors };
}
