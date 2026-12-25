import type { Sql, TxSql } from '@mera/db';
import {
  screenVerdict,
  type MediaStore,
  type ScreenRules,
  type ScreenScores,
  type StoredPhoto,
} from '@mera/media';
import { z } from 'zod';
import { getSetting } from './config.js';
import { publicProductUrl } from './public-site.js';
import { withTx, type Actor } from './context.js';
import { DomainError } from './errors.js';
import { deleteMediaFile, saveMediaFile } from './media.js';
import { findBlocked, loadBlockList } from './moderation.js';
import { userCan } from './product-lookup.js';

/**
 * Product reviews. A review belongs to a catalogue product and everyone who opens that product sees
 * it. Only people whose household has the product may write one, once each (they can change or
 * remove it). Text with a blocked word is refused; photos are screened: refused, held for staff,
 * or shown. Reports from other people hide a review until staff look.
 */

export interface ReviewSettings {
  enabled: boolean;
  max_photos: number;
  max_length: number;
  auto_hide_reports: number;
  names: 'first_name_initial' | 'anonymous';
}

export const loadReviewSettings = (sql: Sql | TxSql) =>
  getSetting<ReviewSettings>(sql, 'reviews', {
    enabled: true,
    max_photos: 3,
    max_length: 2000,
    auto_hide_reports: 3,
    names: 'first_name_initial',
  });

export interface ReviewPhoto {
  id: string;
  media_id: string;
  status: 'visible' | 'held' | 'rejected';
}

export interface Review {
  id: string;
  rating: number;
  title: string | null;
  body: string | null;
  author: string;
  is_mine: boolean;
  reported_by_me: boolean;
  status: 'published' | 'hidden' | 'removed';
  created_at: string;
  updated_at: string;
  photos: ReviewPhoto[];
}

export interface ProductReviews {
  product_id: string;
  product: { brand: string | null; name: string; category_id: string } | null;
  summary: { average: number | null; count: number; distribution: Record<string, number> };
  can_review: boolean;
  mine: Review | null;
  reviews: Review[];
  settings: { max_photos: number; max_length: number };
  /** The product's page on the public website, or null when it has none yet. */
  public_url: string | null;
  /** How the person's name will show on their review, for the "reviews are public" notice. */
  shown_as: string;
}

function requireUser(actor: Actor): string {
  if (actor.type !== 'user' || !actor.id) throw new DomainError('unauthenticated', 'Sign in required');
  return actor.id;
}

/** "Kumar S." from "Kumar Sharma"; "A MERA user" when there is no name or names are off. */
/** How a reviewer is named everywhere, the public website included. */
export function authorName(displayName: string | null, names: ReviewSettings['names']): string {
  const parts = (displayName ?? '').trim().split(/\s+/).filter(Boolean);
  if (names === 'anonymous' || !parts.length) return 'A MERA user';
  return parts.length > 1 ? `${parts[0]} ${parts.at(-1)![0]!.toUpperCase()}.` : parts[0]!;
}

/** The household through which the person has the product, if any. */
async function owningHousehold(sql: Sql | TxSql, userId: string, productId: string): Promise<string | null> {
  const [row] = await sql<{ household_id: string }[]>`
    select i.household_id from public.user_item i
      join public.household_member m on m.household_id = i.household_id
     where m.user_id = ${userId} and m.invite_status = 'active'
       and i.catalog_product_id = ${productId} and i.deleted_at is null
     limit 1`;
  return row?.household_id ?? null;
}

type ReviewRow = {
  id: string;
  user_id: string;
  rating: number;
  title: string | null;
  body: string | null;
  status: Review['status'];
  display_name: string | null;
  created_at: Date;
  updated_at: Date;
  reported_by_me: boolean;
};

async function photosOf(sql: Sql | TxSql, reviewIds: string[]): Promise<Map<string, ReviewPhoto[]>> {
  const map = new Map<string, ReviewPhoto[]>();
  if (!reviewIds.length) return map;
  const rows = await sql<(ReviewPhoto & { review_id: string })[]>`
    select p.id, p.review_id, p.media_id, p.status from public.product_review_photo p
      join public.media_file f on f.id = p.media_id and f.deleted_at is null
     where p.review_id in ${sql(reviewIds)} order by p.sort_order, p.created_at`;
  for (const r of rows) {
    const { review_id, ...photo } = r;
    map.set(review_id, [...(map.get(review_id) ?? []), photo]);
  }
  return map;
}

/** Reviews of a product: the summary, the person's own review (whatever its state) and everyone's published ones. */
export async function getProductReviews(
  sql: Sql,
  actor: Actor,
  productId: string,
  opts: { limit?: number } = {},
): Promise<ProductReviews> {
  const userId = requireUser(actor);
  const settings = await loadReviewSettings(sql);
  const [me] = await sql<{ is_test: boolean; display_name: string | null }[]>`
    select is_test, display_name from public.app_user where id = ${userId}`;
  // Test accounts see test reviews too; real people never see them.
  const testOk = !!me?.is_test;
  const [summary] = await sql<
    { average: string | null; count: number; dist: Record<string, number> | null }[]
  >`
    select round(avg(rating)::numeric, 1)::text as average, count(*)::int as count,
           jsonb_object_agg(rating, n) filter (where rating is not null) as dist
      from (select rating, count(*) over (partition by rating) as n from public.product_review
             where product_id = ${productId} and status = 'published' and (not is_test or ${testOk})) r`;
  const rows = await sql<ReviewRow[]>`
    select r.id, r.user_id, r.rating, r.title, r.body, r.status, u.display_name, r.created_at, r.updated_at,
           exists (select 1 from public.product_review_report x where x.review_id = r.id and x.user_id = ${userId}) as reported_by_me
      from public.product_review r join public.app_user u on u.id = r.user_id
     where r.product_id = ${productId}
       and ((r.status = 'published' and (not r.is_test or ${testOk})) or (r.user_id = ${userId} and r.status <> 'removed'))
     order by (r.user_id = ${userId}) desc, r.updated_at desc
     limit ${Math.min(opts.limit ?? 50, 200)}`;
  const photos = await photosOf(
    sql,
    rows.map((r) => r.id),
  );
  const shape = (r: ReviewRow): Review => {
    const mine = r.user_id === userId;
    return {
      id: r.id,
      rating: r.rating,
      title: r.title,
      body: r.body,
      author: authorName(r.display_name, settings.names),
      is_mine: mine,
      reported_by_me: r.reported_by_me,
      status: r.status,
      created_at: r.created_at.toISOString(),
      updated_at: r.updated_at.toISOString(),
      // Others see only photos that passed; the author also sees what is waiting for staff.
      photos: (photos.get(r.id) ?? []).filter((p) => p.status === 'visible' || (mine && p.status === 'held')),
    };
  };
  const all = rows.map(shape);
  const distribution: Record<string, number> = { '1': 0, '2': 0, '3': 0, '4': 0, '5': 0 };
  for (const [k, v] of Object.entries(summary?.dist ?? {})) distribution[k] = Number(v);
  const [product] = await sql<{ brand: string | null; name: string; category_id: string }[]>`
    select brand, name, category_id from public.catalog_product where id = ${productId}`;
  return {
    product_id: productId,
    product: product ?? null,
    summary: {
      average: summary?.average ? Number(summary.average) : null,
      count: summary?.count ?? 0,
      distribution,
    },
    can_review:
      settings.enabled &&
      !!(await owningHousehold(sql, userId, productId)) &&
      (await userCan(sql, userId, 'reviews.post')),
    mine: all.find((r) => r.is_mine) ?? null,
    reviews: all.filter((r) => !r.is_mine),
    settings: { max_photos: settings.max_photos, max_length: settings.max_length },
    public_url: await publicProductUrl(sql, productId),
    shown_as: authorName(me?.display_name ?? null, settings.names),
  };
}

export const SaveReviewInput = z.object({
  rating: z.number().int().min(1).max(5),
  title: z.string().trim().max(120).nullish(),
  body: z.string().trim().max(8000).nullish(),
  /** Photos already on the review to keep; any others are removed. */
  keep_photo_ids: z.array(z.uuid()).default([]),
});

/** A new photo with its screening scores (null when screening is off). */
export interface ScreenedPhoto {
  photo: StoredPhoto;
  scores: ScreenScores | null;
}

const fieldError = (field: string, code: string, message: string) =>
  new DomainError('validation_failed', message, { errors: [{ field, code, message }] });

/** Write or change the person's review of a product. */
export async function saveReview(
  sql: Sql,
  actor: Actor,
  store: MediaStore,
  productId: string,
  raw: unknown,
  newPhotos: ScreenedPhoto[],
): Promise<ProductReviews> {
  const userId = requireUser(actor);
  const parsed = SaveReviewInput.safeParse(raw);
  if (!parsed.success)
    throw new DomainError('validation_failed', 'Check the review', z.flattenError(parsed.error));
  const input = parsed.data;
  const settings = await loadReviewSettings(sql);
  if (!settings.enabled) throw new DomainError('forbidden', 'Reviews are turned off');
  if (!(await userCan(sql, userId, 'reviews.post')))
    throw new DomainError('entitlement_required', 'Your plan does not include reviews');
  const householdId = await owningHousehold(sql, userId, productId);
  if (!householdId) throw new DomainError('forbidden', 'Only people who have this product can review it');
  if ((input.body?.length ?? 0) > settings.max_length)
    throw fieldError('body', 'too_long', `Up to ${settings.max_length} characters`);

  const list = await loadBlockList(sql);
  for (const field of ['title', 'body'] as const) {
    const found = findBlocked(input[field] ?? '', list);
    if (found.length)
      throw fieldError(
        field,
        'not_allowed',
        `Please reword: "${found[0]}" is not allowed in reviews. Reviews are read by everyone who has this product.`,
      );
  }

  const rules = await getSetting<ScreenRules>(sql, 'moderation.photo_check', {
    enabled: true,
    block: {},
    hold: {},
  });
  const verdicts = newPhotos.map((p) =>
    rules.enabled && p.scores ? screenVerdict(p.scores, rules) : ('visible' as const),
  );
  const refused = verdicts.indexOf('blocked');
  if (refused >= 0)
    throw fieldError(
      `photos.${refused}`,
      'photo_not_allowed',
      'This photo cannot be shown in a review. Please choose another one, of the product.',
    );

  return withTx(sql, actor, async (tx) => {
    const [u] = await tx<{ is_test: boolean }[]>`select is_test from public.app_user where id = ${userId}`;
    const [review] = await tx<{ id: string }[]>`
      insert into public.product_review (product_id, user_id, household_id, rating, title, body, is_test)
      values (${productId}, ${userId}, ${householdId}, ${input.rating}, ${input.title || null}, ${input.body || null}, ${!!u?.is_test})
      on conflict (product_id, user_id) do update
        set rating = excluded.rating, title = excluded.title, body = excluded.body, household_id = excluded.household_id,
            -- Editing a removed review brings it back; one hidden by staff or reports stays hidden.
            status = case when public.product_review.status = 'removed' then 'published' else public.product_review.status end,
            updated_at = now()
      returning id`;
    const existing = await tx<{ id: string; media_id: string }[]>`
      select id, media_id from public.product_review_photo where review_id = ${review!.id} and status <> 'rejected'`;
    const keep = existing.filter((p) => input.keep_photo_ids.includes(p.id));
    if (keep.length + newPhotos.length > settings.max_photos)
      throw fieldError('photos', 'too_many', `Up to ${settings.max_photos} photos per review`);
    for (const p of existing.filter((x) => !input.keep_photo_ids.includes(x.id))) {
      await tx`delete from public.product_review_photo where id = ${p.id}`;
      await deleteMediaFile(tx, store, p.media_id);
    }
    let order = keep.length;
    for (const [i, p] of newPhotos.entries()) {
      const mediaId = await saveMediaFile(tx, store, { householdId, userId }, 'review', p.photo);
      await tx`
        insert into public.product_review_photo (review_id, media_id, sort_order, status, screen)
        values (${review!.id}, ${mediaId}, ${order++}, ${verdicts[i]!}, ${p.scores ? tx.json(p.scores) : null})`;
    }
    return review!.id;
  }).then(() => getProductReviews(sql, actor, productId));
}

/** Remove the person's own review (and its photos). */
export async function deleteReview(sql: Sql, actor: Actor, store: MediaStore, productId: string) {
  const userId = requireUser(actor);
  await withTx(sql, actor, async (tx) => {
    const [r] = await tx<{ id: string }[]>`
      update public.product_review set status = 'removed', updated_at = now()
       where product_id = ${productId} and user_id = ${userId} and status <> 'removed' returning id`;
    if (!r) throw new DomainError('not_found', 'You have not reviewed this product');
    const photos = await tx<{ media_id: string }[]>`
      delete from public.product_review_photo where review_id = ${r.id} returning media_id`;
    for (const p of photos) await deleteMediaFile(tx, store, p.media_id);
  });
  return getProductReviews(sql, actor, productId);
}

export const ReportReviewInput = z.object({
  reason: z.enum(['offensive', 'spam', 'not_this_product', 'other']),
  note: z.string().trim().max(500).nullish(),
});

/** Report someone else's review. Enough reports from different people hide it until staff look. */
export async function reportReview(sql: Sql, actor: Actor, reviewId: string, raw: unknown) {
  const userId = requireUser(actor);
  const input = ReportReviewInput.parse(raw);
  const settings = await loadReviewSettings(sql);
  return withTx(sql, actor, async (tx) => {
    const [r] = await tx<{ user_id: string; status: string }[]>`
      select user_id, status from public.product_review where id = ${reviewId}`;
    if (!r || r.status === 'removed') throw new DomainError('not_found', 'No such review');
    if (r.user_id === userId) throw new DomainError('conflict', 'You cannot report your own review');
    const added = await tx`
      insert into public.product_review_report (review_id, user_id, reason, note)
      values (${reviewId}, ${userId}, ${input.reason}, ${input.note ?? null})
      on conflict do nothing returning 1`;
    if (added.length) {
      const [after] = await tx<{ report_count: number }[]>`
        update public.product_review set report_count = report_count + 1 where id = ${reviewId}
        returning report_count`;
      if (r.status === 'published' && after!.report_count >= settings.auto_hide_reports)
        await tx`update public.product_review set status = 'hidden', hidden_reason = 'reports' where id = ${reviewId}`;
    }
    return { reported: true };
  });
}

// ---------------------------------------------------------------------------
// Staff
// ---------------------------------------------------------------------------

export interface StaffReview {
  id: string;
  product_id: string;
  product: string;
  rating: number;
  title: string | null;
  body: string | null;
  status: string;
  hidden_reason: string | null;
  report_count: number;
  reports: { reason: string; note: string | null }[];
  author_email: string | null;
  is_test: boolean;
  updated_at: string;
  photos: (ReviewPhoto & { screen: ScreenScores | null })[];
}

/** Reviews for the console: reported or hidden ones, ones with photos waiting, or all recent ones. */
export async function listReviewsForStaff(
  sql: Sql,
  filter: 'attention' | 'hidden' | 'all' = 'attention',
  limit = 100,
): Promise<StaffReview[]> {
  const rows = await sql<(Omit<StaffReview, 'photos' | 'updated_at'> & { updated_at: Date })[]>`
    select r.id, r.product_id, concat_ws(' ', p.brand, p.name) as product, r.rating, r.title, r.body, r.status,
           r.hidden_reason, r.report_count, u.email as author_email, r.is_test, r.updated_at,
           coalesce((select jsonb_agg(jsonb_build_object('reason', x.reason, 'note', x.note))
                       from public.product_review_report x where x.review_id = r.id), '[]') as reports
      from public.product_review r
      join public.catalog_product p on p.id = r.product_id
      join public.app_user u on u.id = r.user_id
     where r.status <> 'removed' and case ${filter}
             when 'hidden' then r.status = 'hidden'
             when 'attention' then r.status = 'hidden' or r.report_count > 0
               or exists (select 1 from public.product_review_photo h where h.review_id = r.id and h.status = 'held')
             else true end
     order by r.updated_at desc limit ${limit}`;
  const photos = rows.length
    ? await sql<(ReviewPhoto & { review_id: string; screen: ScreenScores | null })[]>`
        select id, review_id, media_id, status, screen from public.product_review_photo
         where review_id in ${sql(rows.map((r) => r.id))} order by sort_order`
    : [];
  return rows.map((r) => ({
    ...r,
    updated_at: r.updated_at.toISOString(),
    photos: photos.filter((p) => p.review_id === r.id).map(({ review_id: _, ...p }) => p),
  }));
}

/** Staff show or hide a review. */
export async function staffSetReview(
  sql: Sql,
  actor: Actor,
  reviewId: string,
  input: { status: 'published' | 'hidden'; reason?: string | null },
) {
  return withTx(sql, actor, async (tx) => {
    const [r] = await tx<{ id: string }[]>`
      update public.product_review
         set status = ${input.status}, hidden_reason = ${input.status === 'hidden' ? (input.reason ?? 'staff') : null},
             hidden_by = ${input.status === 'hidden' ? actor.id : null},
             report_count = case when ${input.status} = 'published' then 0 else report_count end
       where id = ${reviewId} and status <> 'removed' returning id`;
    if (!r) throw new DomainError('not_found', 'No such review');
    if (input.status === 'published')
      await tx`delete from public.product_review_report where review_id = ${reviewId}`;
    return { id: reviewId, status: input.status };
  });
}

/** Staff approve (show) or reject a review photo; a rejected photo's file is deleted. */
export async function staffSetReviewPhoto(
  sql: Sql,
  actor: Actor,
  store: MediaStore,
  photoId: string,
  status: 'visible' | 'rejected',
) {
  return withTx(sql, actor, async (tx) => {
    const [p] = await tx<{ media_id: string }[]>`
      update public.product_review_photo set status = ${status}, reviewed_by = ${actor.id}
       where id = ${photoId} returning media_id`;
    if (!p) throw new DomainError('not_found', 'No such photo');
    if (status === 'rejected') await deleteMediaFile(tx, store, p.media_id);
    return { id: photoId, status };
  });
}
