import type { Sql, TxSql } from '@mera/db';
import { normalizeIdentifier, normText } from '@mera/matching';
import { z } from 'zod';
import { getSetting } from './config.js';
import { withTx, type Actor } from './context.js';
import { DomainError } from './errors.js';
import { emitEvent } from './notifications.js';
import { partnerSource } from './partners.js';

/**
 * Manufacturer coupons. A verified organisation posts a coupon for one of its approved brands, by
 * API or by email from an approved address. A coupon names products (by barcode or other code) or,
 * with none, covers every product of the brand. It reaches:
 * - `all`: everyone who has one of those products;
 * - `recall`: the people affected by one of the organisation's own recalls (a replacement), shown
 *   on the recalled item and on any of the coupon's products they have;
 * - `emails`: people whose email address the organisation sent as a SHA-256 hash of the trimmed,
 *   lower-case address. MERA never tells the organisation who matched.
 * Sandbox coupons reach only test accounts. People see coupons on the product page and in My coupons.
 */

export const COUPON_FORMATS = ['qr', 'code128', 'ean13', 'upca', 'datamatrix', 'gs1_128', 'databar'] as const;

export interface CouponSettings {
  enabled: boolean;
  max_active_per_org: number;
  max_email_hashes: number;
  max_valid_days: number;
  notify_targeted: boolean;
}

const loadCouponSettings = (sql: Sql | TxSql) =>
  getSetting<CouponSettings>(sql, 'coupons', {
    enabled: true,
    max_active_per_org: 200,
    max_email_hashes: 100000,
    max_valid_days: 366,
    notify_targeted: true,
  });

const CODE_RULES: Partial<Record<(typeof COUPON_FORMATS)[number], [RegExp, string]>> = {
  ean13: [/^\d{12,13}$/, '12 or 13 digits'],
  upca: [/^\d{11,12}$/, '11 or 12 digits'],
};

export const CouponInput = z
  .object({
    sourceReference: z.string().trim().min(1).max(100),
    title: z.string().trim().min(2).max(200),
    offer: z.string().trim().min(1).max(120),
    description: z.string().trim().max(2000).nullish(),
    terms: z.string().trim().max(4000).nullish(),
    brand: z.string().trim().min(1).max(200),
    products: z
      .array(z.object({ type: z.string().trim().min(2).max(20), value: z.string().trim().min(1).max(100) }))
      .max(200)
      .default([]),
    code: z.string().trim().min(1).max(200).nullish(),
    codeFormat: z.enum(COUPON_FORMATS).nullish(),
    promoCode: z.string().trim().min(1).max(100).nullish(),
    redeemUrl: z
      .url({ protocol: /^https?$/ })
      .max(1000)
      .nullish(),
    startsAt: z.iso.datetime({ offset: true }).or(z.iso.date()).nullish(),
    expiresAt: z.iso.datetime({ offset: true }).or(z.iso.date()),
    countries: z
      .array(z.string().regex(/^[A-Z]{2}$/))
      .min(1)
      .default(['US']),
    audience: z
      .discriminatedUnion('type', [
        z.object({ type: z.literal('all') }),
        z.object({ type: z.literal('recall'), recallReference: z.string().trim().min(1).max(200) }),
        z.object({
          type: z.literal('emails'),
          emailSha256: z.array(z.string().regex(/^[0-9a-fA-F]{64}$/, 'SHA-256 in hex')).min(1),
        }),
      ])
      .default({ type: 'all' }),
  })
  .superRefine((c, ctx) => {
    if (!c.code && !c.promoCode && !c.redeemUrl)
      ctx.addIssue({
        code: 'custom',
        path: ['code'],
        message: 'Give a code to scan, a promo code or a link',
      });
    if (c.code && !c.codeFormat)
      ctx.addIssue({ code: 'custom', path: ['codeFormat'], message: `One of ${COUPON_FORMATS.join(', ')}` });
    const rule = c.codeFormat && CODE_RULES[c.codeFormat];
    if (c.code && rule && !rule[0].test(c.code))
      ctx.addIssue({ code: 'custom', path: ['code'], message: `A ${c.codeFormat} code is ${rule[1]}` });
  });
export type CouponInput = z.input<typeof CouponInput>;

export interface CouponResult {
  coupon_id: string | null;
  status: 'published' | 'rejected';
  outcome?: 'new' | 'updated';
  errors?: unknown;
}

const endOfDay = (d: string) => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? `${d}T23:59:59Z` : d);

/** Post or update (same sourceReference) a coupon for an organisation. Invalid ones come back with the reasons. */
export async function submitPartnerCoupon(
  sql: Sql,
  args: {
    orgId: string;
    env: 'sandbox' | 'production';
    channel: 'api' | 'email' | 'portal';
    payload: unknown;
    traceId?: string;
  },
): Promise<CouponResult> {
  const parsed = CouponInput.safeParse(args.payload);
  if (!parsed.success) return { coupon_id: null, status: 'rejected', errors: z.flattenError(parsed.error) };
  const c = parsed.data;
  const settings = await loadCouponSettings(sql);
  const reject = (message: string, field = 'coupon') => ({
    coupon_id: null,
    status: 'rejected' as const,
    errors: { fieldErrors: { [field]: [message] } },
  });
  if (!settings.enabled) return reject('Coupons are not open yet');
  const expires = new Date(endOfDay(c.expiresAt));
  const starts = c.startsAt ? new Date(c.startsAt) : new Date();
  if (expires.getTime() <= Date.now()) return reject('The coupon has already expired', 'expiresAt');
  if (expires.getTime() - starts.getTime() > settings.max_valid_days * 86_400_000)
    return reject(`A coupon may run up to ${settings.max_valid_days} days`, 'expiresAt');
  if (c.audience.type === 'emails' && c.audience.emailSha256.length > settings.max_email_hashes)
    return reject(`Up to ${settings.max_email_hashes} email hashes per coupon`, 'audience');

  const actor: Actor = { type: 'partner', id: null, traceId: args.traceId ?? 'partner' };
  return withTx(sql, actor, async (tx) => {
    const brand = normText(c.brand) ?? '';
    const [ok] = await tx`
      select 1 from public.partner_brand
       where org_id = ${args.orgId} and approved_at is not null and normalized_brand = ${brand}`;
    if (!ok) return reject(`MERA has not approved the brand "${c.brand}" for your organisation`, 'brand');
    const identifiers = [];
    for (const p of c.products) {
      const normalized = normalizeIdentifier(p.type, p.value);
      if (!normalized) return reject(`"${p.value}" is not a valid ${p.type}`, 'products');
      identifiers.push({ type: p.type.toUpperCase(), value: p.value, normalized });
    }
    let recallId: string | null = null;
    if (c.audience.type === 'recall') {
      // Only the organisation's own recalls: it cannot target the people affected by someone else's.
      const source = await partnerSource(tx, args.orgId, args.env);
      const [r] = await tx<{ id: string }[]>`
        select id from public.recall where source_id = ${source.id} and source_reference = ${c.audience.recallReference}`;
      if (!r) return reject(`You have no recall "${c.audience.recallReference}" on MERA`, 'audience');
      recallId = r.id;
    }
    const [{ n }] = (await tx`
      select count(*)::int as n from public.coupon
       where org_id = ${args.orgId} and status = 'active' and expires_at > now()
         and source_reference <> ${c.sourceReference}`) as unknown as [{ n: number }];
    if (n >= settings.max_active_per_org)
      return reject(
        `Your organisation already has ${n} active coupons (limit ${settings.max_active_per_org})`,
      );

    const [row] = await tx<{ id: string; inserted: boolean }[]>`
      insert into public.coupon (org_id, source_reference, channel, title, offer, description, terms, brand, normalized_brand,
                                 identifiers, code, code_format, promo_code, redeem_url, starts_at, expires_at, countries,
                                 audience, recall_id, is_test)
      values (${args.orgId}, ${c.sourceReference}, ${args.channel}, ${c.title}, ${c.offer}, ${c.description ?? null},
              ${c.terms ?? null}, ${c.brand}, ${brand}, ${tx.json(identifiers)}, ${c.code ?? null}, ${c.codeFormat ?? null},
              ${c.promoCode ?? null}, ${c.redeemUrl ?? null}, ${starts}, ${expires}, ${c.countries}, ${c.audience.type},
              ${recallId}, ${args.env === 'sandbox'})
      on conflict (org_id, source_reference) do update set
        title = excluded.title, offer = excluded.offer, description = excluded.description, terms = excluded.terms,
        brand = excluded.brand, normalized_brand = excluded.normalized_brand, identifiers = excluded.identifiers,
        code = excluded.code, code_format = excluded.code_format, promo_code = excluded.promo_code,
        redeem_url = excluded.redeem_url, starts_at = excluded.starts_at, expires_at = excluded.expires_at,
        countries = excluded.countries, audience = excluded.audience, recall_id = excluded.recall_id,
        status = 'active', channel = excluded.channel, updated_at = now()
      returning id, (xmax = 0) as inserted`;
    const couponId = row!.id;
    await tx`delete from public.coupon_target where coupon_id = ${couponId}`;
    if (c.audience.type === 'emails') {
      const hashes = [...new Set(c.audience.emailSha256.map((h) => h.toLowerCase()))];
      for (let i = 0; i < hashes.length; i += 1000)
        await tx`
          insert into public.coupon_target (coupon_id, email_sha256)
          select ${couponId}, unnest(${hashes.slice(i, i + 1000)}::text[]) on conflict do nothing`;
    }
    if (row!.inserted && c.audience.type !== 'all' && settings.notify_targeted)
      await notifyTargets(tx, couponId, args.traceId);
    return { coupon_id: couponId, status: 'published' as const, outcome: row!.inserted ? 'new' : 'updated' };
  });
}

/** Alert the people a recall or email-list coupon is for (each once). */
async function notifyTargets(tx: TxSql, couponId: string, traceId?: string) {
  const rows = await tx<{ household_id: string; user_id: string; item_id: string | null }[]>`
    select distinct on (v.user_id) v.household_id, v.user_id, v.item_id
      from public.coupon c
      cross join lateral public.coupon_recipients(c.id) v
     where c.id = ${couponId}
     order by v.user_id, v.item_id nulls last`;
  const [c] = await tx<{ brand: string; offer: string; title: string; is_test: boolean }[]>`
    select brand, offer, title, is_test from public.coupon where id = ${couponId}`;
  for (const r of rows)
    await emitEvent(tx, {
      type: 'coupon.offer',
      dedupeKey: `coupon:${couponId}:${r.user_id}`,
      householdId: r.household_id,
      userIds: [r.user_id],
      payload: { brand: c!.brand, offer: c!.offer, title: c!.title, coupon_id: couponId, item_id: r.item_id },
      isTest: c!.is_test,
      traceId,
    });
}

export async function withdrawPartnerCoupon(sql: Sql, orgId: string, reference: string) {
  const [c] = await sql<{ id: string }[]>`
    update public.coupon set status = 'withdrawn', updated_at = now()
     where org_id = ${orgId} and source_reference = ${reference} returning id`;
  if (!c) throw new DomainError('not_found', `You have no coupon "${reference}"`);
  return { coupon_id: c.id, status: 'withdrawn' };
}

/** The organisation's own coupons, without anything about who has seen or used them. */
export async function listPartnerCoupons(sql: Sql, orgId: string) {
  return sql`
    select id, source_reference, title, offer, brand, audience, status, starts_at, expires_at, channel, is_test,
           jsonb_array_length(identifiers) as product_count, created_at, updated_at
      from public.coupon where org_id = ${orgId} order by updated_at desc limit 500`;
}

// ---------------------------------------------------------------------------
// People
// ---------------------------------------------------------------------------

export interface UserCoupon {
  id: string;
  brand: string;
  title: string;
  offer: string;
  description: string | null;
  terms: string | null;
  code: string | null;
  code_format: string | null;
  promo_code: string | null;
  redeem_url: string | null;
  starts_at: string;
  expires_at: string;
  audience: 'all' | 'recall' | 'emails';
  item_id: string | null;
  item_label: string | null;
  used_at: string | null;
  organisation: string;
}

function requireUser(actor: Actor): string {
  if (actor.type !== 'user' || !actor.id) throw new DomainError('unauthenticated', 'Sign in required');
  return actor.id;
}

/** Coupons the person can use now: for one item, or all of them (My coupons). */
export async function listUserCoupons(
  sql: Sql,
  actor: Actor,
  opts: { itemId?: string } = {},
): Promise<UserCoupon[]> {
  const userId = requireUser(actor);
  const rows = await sql<
    (Omit<UserCoupon, 'starts_at' | 'expires_at' | 'used_at'> & {
      starts_at: Date;
      expires_at: Date;
      used_at: Date | null;
    })[]
  >`
    select distinct on (c.id) c.id, c.brand, c.title, c.offer, c.description, c.terms, c.code, c.code_format,
           c.promo_code, c.redeem_url, c.starts_at, c.expires_at, c.audience, v.item_id,
           (select concat_ws(' ', p.brand, p.name) from public.user_item i join public.catalog_product p on p.id = i.catalog_product_id
             where i.id = v.item_id) as item_label,
           u.used_at, o.name as organisation
      from public.coupon c
      join public.partner_org o on o.id = c.org_id
      cross join lateral public.coupon_recipients(c.id) v
      left join public.coupon_use u on u.coupon_id = c.id and u.user_id = ${userId}
     where v.user_id = ${userId} and c.status = 'active' and now() between c.starts_at and c.expires_at
       and (${opts.itemId ?? null}::uuid is null or v.item_id = ${opts.itemId ?? null}::uuid)
     order by c.id, v.item_id nulls last`;
  return rows
    .map((r) => ({
      ...r,
      starts_at: r.starts_at.toISOString(),
      expires_at: r.expires_at.toISOString(),
      used_at: r.used_at?.toISOString() ?? null,
    }))
    .sort((a, b) => Number(!!a.used_at) - Number(!!b.used_at) || a.expires_at.localeCompare(b.expires_at));
}

/** One coupon the person can see (for its full-screen view), or not found. */
export async function getUserCoupon(sql: Sql, actor: Actor, couponId: string): Promise<UserCoupon> {
  const c = (await listUserCoupons(sql, actor)).find((x) => x.id === couponId);
  if (!c) throw new DomainError('not_found', 'This coupon is not available');
  return c;
}

/** Mark a coupon used (or not), so it moves to the end of the list. */
export async function setCouponUsed(sql: Sql, actor: Actor, couponId: string, used: boolean) {
  const userId = requireUser(actor);
  await getUserCoupon(sql, actor, couponId);
  if (used)
    await sql`insert into public.coupon_use (coupon_id, user_id) values (${couponId}, ${userId}) on conflict do nothing`;
  else await sql`delete from public.coupon_use where coupon_id = ${couponId} and user_id = ${userId}`;
  return getUserCoupon(sql, actor, couponId);
}

/** Is this a coupon email rather than a recall email? ("Coupon:" line, "Type: coupon", or a subject starting "Coupon"). */
export function isCouponEmail(subject: string, text: string): boolean {
  return (
    /^\s*coupon\b/i.test(subject) ||
    /^\s*(?:type\s*:\s*coupon|coupon\s*(?:number|reference|ref|id)?\s*:)/im.test(text)
  );
}

/** The email template for coupons (shown in the console and the developer docs). */
export const COUPON_EMAIL_TEMPLATE = `Coupon: CW-SPRING-01
Title: $2 off Crunchwell Granola
Offer: $2.00 off
Brand: Crunchwell
UPC: 036000291452
Code: 5012345678900
Code format: ean13
Promo code: SPRING2
Link: https://example.com/redeem
Expires: 2027-06-30
Countries: US
Audience: all
Terms: One per purchase.`;

/** A coupon from the email template ("Field: value" lines; several UPC lines allowed). */
export function couponFromEmail(text: string): { payload: Record<string, unknown>; errors: string[] } {
  const f = new Map<string, string>();
  const products: { type: string; value: string }[] = [];
  let lastField: string | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/^>+\s?/, '');
    const m = /^\s*([A-Za-z][A-Za-z0-9 _-]{0,30}?)\s*:\s*(.*)$/.exec(line);
    if (!m) {
      // Terms and description may run on over several lines.
      if (lastField && ['terms', 'description'].includes(lastField) && line.trim())
        f.set(lastField, `${f.get(lastField)}\n${line.trim()}`);
      continue;
    }
    const key = m[1]!
      .trim()
      .toLowerCase()
      .replace(/[\s_-]+/g, ' ');
    const value = m[2]!.trim();
    lastField = key;
    if (['upc', 'ean', 'gtin', 'ndc', 'model', 'sku'].includes(key)) {
      for (const v of value.split(/[,;\s]+/).filter(Boolean))
        products.push({ type: key.toUpperCase(), value: v });
      continue;
    }
    if (value) f.set(key, value);
  }
  const reference =
    f.get('coupon') ?? f.get('coupon number') ?? f.get('reference') ?? f.get('coupon reference');
  const audienceText = (f.get('audience') ?? 'all').trim();
  const recall = /^recall\s+(.+)$/i.exec(audienceText);
  const errors: string[] = [];
  if (!reference) errors.push('Add a "Coupon:" line with your own coupon number');
  if (!/^(all|recall\s+.+)$/i.test(audienceText))
    errors.push('Audience is "all" or "recall <your recall number>" (email lists need the API)');
  const format = f
    .get('code format')
    ?.toLowerCase()
    .replace(/[\s-]+/g, '_');
  return {
    payload: {
      sourceReference: reference,
      title: f.get('title'),
      offer: f.get('offer'),
      description: f.get('description'),
      terms: f.get('terms'),
      brand: f.get('brand'),
      products,
      code: f.get('code'),
      codeFormat: format === 'upc_a' ? 'upca' : format === 'ean_13' ? 'ean13' : format,
      promoCode: f.get('promo code'),
      redeemUrl: f.get('link') ?? f.get('url'),
      startsAt: f.get('starts'),
      expiresAt: f.get('expires'),
      countries: f
        .get('countries')
        ?.split(/[,\s]+/)
        .filter(Boolean)
        .map((x) => x.toUpperCase()),
      audience: recall ? { type: 'recall', recallReference: recall[1]!.trim() } : { type: 'all' },
    },
    errors,
  };
}

// ---------------------------------------------------------------------------
// Staff
// ---------------------------------------------------------------------------

export async function listCouponsForStaff(sql: Sql, limit = 200) {
  return sql`
    select c.id, o.name as organisation, c.source_reference, c.title, c.offer, c.brand, c.audience, c.status,
           c.channel, c.starts_at, c.expires_at, c.is_test, jsonb_array_length(c.identifiers) as product_count,
           (select count(*)::int from public.coupon_target t where t.coupon_id = c.id) as email_targets,
           (select count(*)::int from public.coupon_use u where u.coupon_id = c.id) as marked_used,
           c.updated_at
      from public.coupon c join public.partner_org o on o.id = c.org_id
     order by c.updated_at desc limit ${limit}`;
}

export async function staffWithdrawCoupon(sql: Sql, actor: Actor, couponId: string) {
  return withTx(sql, actor, async (tx) => {
    const [c] = await tx<{ id: string }[]>`
      update public.coupon set status = 'withdrawn', updated_at = now() where id = ${couponId} returning id`;
    if (!c) throw new DomainError('not_found', 'No such coupon');
    return { id: couponId, status: 'withdrawn' };
  });
}
