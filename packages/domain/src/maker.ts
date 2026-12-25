import type { Sql } from '@mera/db';
import { withTx, type Actor } from './context.js';
import { parseCsv } from './catalog-admin.js';
import { DomainError } from './errors.js';
import { submitPartnerRecall, type SubmissionResult } from './partners.js';
import { recallsFromRows } from './recall-text.js';
import { authorName, loadReviewSettings } from './reviews.js';
import { productPath, publicReviewsShownSql } from './public-site.js';

/**
 * The manufacturer portal in the console: people of a manufacturer (added by MERA staff by email)
 * post recalls and coupons for their approved brands and read their products' reviews. They see
 * counts only, never who owns what.
 */

export interface MakerOrg {
  id: string;
  name: string;
  status: string;
  role: string;
  brands: string[];
}

/** The manufacturers this signed-in email belongs to. */
export async function makerOrgs(sql: Sql, email: string | null): Promise<MakerOrg[]> {
  if (!email) return [];
  return sql<MakerOrg[]>`
    select o.id, o.name, o.status, m.role,
           coalesce((select array_agg(b.brand order by b.brand) from public.partner_brand b
                      where b.org_id = o.id and b.approved_at is not null), '{}') as brands
      from public.partner_member m join public.partner_org o on o.id = m.org_id
     where lower(m.email) = ${email.trim().toLowerCase()} and m.removed_at is null and o.status <> 'suspended'
     order by o.name`;
}

export async function requireMakerOrg(sql: Sql, email: string | null, orgId: string): Promise<MakerOrg> {
  const org = (await makerOrgs(sql, email)).find((o) => o.id === orgId);
  if (!org) throw new DomainError('forbidden', 'You are not a member of this manufacturer');
  return org;
}

// --- Members (staff) ---------------------------------------------------------------

export async function listPartnerMembers(sql: Sql, orgId: string) {
  return sql`
    select m.id, m.email, m.role, m.created_at,
           exists (select 1 from public.app_user u where lower(u.email) = lower(m.email)) as has_signed_in
      from public.partner_member m where m.org_id = ${orgId} and m.removed_at is null order by m.email`;
}

export async function addPartnerMember(
  sql: Sql,
  actor: Actor,
  orgId: string,
  input: { email: string; role?: 'admin' | 'member' },
) {
  const email = input.email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    throw new DomainError('validation_failed', 'Enter a valid email address');
  return withTx(sql, actor, async (tx) => {
    const [org] = await tx`select id from public.partner_org where id = ${orgId}`;
    if (!org) throw new DomainError('not_found', 'No such organisation');
    const [dup] = await tx`select id from public.partner_member
                            where org_id = ${orgId} and lower(email) = ${email} and removed_at is null`;
    if (dup) throw new DomainError('conflict', 'This person is already a member');
    const [m] = await tx`
      insert into public.partner_member (org_id, email, role, added_by)
      values (${orgId}, ${email}, ${input.role ?? 'member'}, ${actor.id}) returning id, email, role`;
    return m;
  });
}

export async function removePartnerMember(sql: Sql, actor: Actor, orgId: string, memberId: string) {
  return withTx(sql, actor, async (tx) => {
    const [m] = await tx`update public.partner_member set removed_at = now()
                          where id = ${memberId} and org_id = ${orgId} and removed_at is null returning id`;
    if (!m) throw new DomainError('not_found', 'No such member');
  });
}

// --- Recalls ---------------------------------------------------------------------------

/**
 * Recalls from the portal: the same CSV columns as the console import (the portal's form makes a
 * one-row CSV). Each recall goes through the same checks as the manufacturer API: approved brands
 * only, the first ones held for staff review. A dry run only checks.
 */
export async function submitMakerRecalls(
  sql: Sql,
  args: { orgId: string; env: 'sandbox' | 'production'; csv: string; dryRun: boolean; sender: string },
): Promise<{
  checked: number;
  errors: { line: number; message: string }[];
  results: (SubmissionResult & { line: number; reference: string })[];
}> {
  const rows = parseCsv(args.csv).filter((r) => r.some((c) => c.trim()));
  if (rows.length < 2)
    throw new DomainError('validation_failed', 'Add a header row and at least one recall row');
  if (rows.length > 501) throw new DomainError('validation_failed', 'At most 500 rows at a time');
  const read = recallsFromRows(rows[0]!, rows.slice(1));
  const results: (SubmissionResult & { line: number; reference: string })[] = [];
  if (!args.dryRun)
    for (const r of read.recalls) {
      const res = await submitPartnerRecall(sql, {
        orgId: args.orgId,
        env: args.env,
        channel: 'portal',
        payload: r.recall,
        sender: args.sender,
      });
      results.push({ ...res, line: r.line, reference: String(r.recall.sourceReference) });
    }
  return { checked: read.recalls.length, errors: read.errors, results };
}

/** The organisation's recalls with how many households were alerted (a count, nobody named). */
export async function listMakerRecalls(sql: Sql, orgId: string) {
  return sql`
    select s.id, s.channel, s.status, s.source_reference, s.created_at, s.recall_id, s.errors,
           coalesce(r.title, s.payload ->> 'title') as title, r.status as recall_status,
           (select count(distinct m.household_id)::int from public.recall_match m
             where m.recall_id = s.recall_id and m.match_level in ('exact', 'likely', 'possible')
               and m.status <> 'dismissed') as households_alerted
      from public.partner_submission s left join public.recall r on r.id = s.recall_id
     where s.org_id = ${orgId}
     order by s.created_at desc limit 200`;
}

// --- Reviews -----------------------------------------------------------------------------

/**
 * Ratings and reviews of the organisation's products (approved brands), as shown publicly: the
 * same names ("Kumar T."), the same rules about what is visible.
 */
export async function makerReviews(sql: Sql, orgId: string) {
  const names = (await loadReviewSettings(sql)).names;
  const products = await sql<
    { id: string; brand: string | null; name: string; average: string; count: number; low: number }[]
  >`
    select p.id, p.brand, p.name, round(avg(r.rating)::numeric, 1)::text as average, count(*)::int as count,
           count(*) filter (where r.rating <= 2)::int as low
      from public.catalog_product p
      join public.product_review r on r.product_id = p.id and ${sql.unsafe(publicReviewsShownSql('r'))}
     where p.status = 'active'
       and public.norm_text(p.brand) in (select normalized_brand from public.partner_brand
                                          where org_id = ${orgId} and approved_at is not null)
     group by p.id order by count(*) desc, p.name limit 200`;
  const latest = products.length
    ? await sql<
        {
          product_id: string;
          rating: number;
          title: string | null;
          body: string | null;
          display_name: string | null;
          updated_at: Date;
        }[]
      >`
        select * from (
          select r.product_id, r.rating, r.title, r.body, u.display_name, r.updated_at,
                 row_number() over (partition by r.product_id order by r.updated_at desc) as n
            from public.product_review r join public.app_user u on u.id = r.user_id
           where r.product_id in ${sql(products.map((p) => p.id))} and ${sql.unsafe(publicReviewsShownSql('r'))}
        ) x where n <= 5 order by updated_at desc`
    : [];
  return products.map((p) => ({
    product_id: p.id,
    path: productPath(p.id, p.brand, p.name),
    brand: p.brand,
    name: p.name,
    average: Number(p.average),
    count: p.count,
    low_ratings: p.low,
    latest: latest
      .filter((r) => r.product_id === p.id)
      .map((r) => ({
        rating: r.rating,
        title: r.title,
        body: r.body,
        author: authorName(r.display_name, names),
        updated_at: r.updated_at.toISOString(),
      })),
  }));
}
