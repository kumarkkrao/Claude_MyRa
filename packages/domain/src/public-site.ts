import type { Sql, TxSql } from '@mera/db';
import { identifierFamily } from '@mera/matching';
import { getSetting } from './config.js';
import { authorName, loadReviewSettings } from './reviews.js';

/**
 * The public website: one page per product that has published reviews. It shows the product, its
 * rating and its reviews, nothing else: no recall status (owner decision 2026-12-25: people sign in
 * to the app for that), no coupons, nothing about who owns what. Test reviews and test products
 * never appear. Addresses are `/products/{slug}-{product id}`; the slug follows the name, the id
 * keeps the address working when the name changes.
 */

export interface PublicSiteSettings {
  enabled: boolean;
  indexing: boolean;
  base_url: string;
  min_reviews: number;
  review_page_size: number;
  revalidate_seconds: number;
  app_store_url: string | null;
  play_store_url: string | null;
  /** The App Store id (digits), for Safari's "Open in the app" banner. */
  ios_app_id?: string | null;
}

export const loadPublicSiteSettings = (sql: Sql | TxSql) =>
  getSetting<PublicSiteSettings>(sql, 'public_site', {
    enabled: true,
    indexing: false,
    base_url: 'https://mera.test',
    min_reviews: 1,
    review_page_size: 50,
    revalidate_seconds: 600,
    app_store_url: null,
    play_store_url: null,
    ios_app_id: null,
  });

/** "Pepsi Cola 12 oz" → "pepsi-cola-12-oz" (letters and digits only, accents removed). */
export function productSlug(brand: string | null, name: string): string {
  const words = [brand, name]
    .filter(Boolean)
    .join(' ')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  // Keep the brand once when the name repeats it ("Pepsi Pepsi Cola").
  const out: string[] = [];
  for (const w of words) if (out.at(-1) !== w) out.push(w);
  return out.join('-').slice(0, 80).replace(/-+$/, '') || 'product';
}

export const productPath = (id: string, brand: string | null, name: string) =>
  `/products/${productSlug(brand, name)}-${id}`;

const UUID = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
/** The product id at the end of a public address's last part, or null. */
export function productIdFromSlug(slugAndId: string): string | null {
  return UUID.exec(slugAndId)?.[1]?.toLowerCase() ?? null;
}

export interface PublicReview {
  id: string;
  rating: number;
  title: string | null;
  body: string | null;
  author: string;
  created_at: string;
  updated_at: string;
  photos: { id: string }[];
}

export interface PublicProduct {
  id: string;
  path: string;
  brand: string | null;
  name: string;
  manufacturer: string | null;
  category: { id: string; key: string; names: string[] };
  /** Retail barcodes only (GTIN family), which search engines read as the product's GTIN. */
  gtins: string[];
  summary: { average: number; count: number; distribution: Record<string, number> };
  reviews: PublicReview[];
  page: number;
  pages: number;
  /** Where the product's details came from, for credit lines (e.g. Open Food Facts). */
  data_source: string | null;
  updated_at: string;
  indexable: boolean;
}

/**
 * Only published reviews from real accounts, of active real products, count. On a developer's or
 * tester's own PC (only real test accounts there) test reviews can be shown too; see
 * showTestReviewsOnPublicSite. Never on staging or production.
 */
let showTest = false;
export function showTestReviewsOnPublicSite(on: boolean) {
  showTest = on;
}
const reviewsShown = (r = 'r') => `${r}.status = 'published'` + (showTest ? '' : ` and not ${r}.is_test`);
/** The review filter of the public site, for other public views (the manufacturer portal). */
export const publicReviewsShownSql = (r = 'r') => reviewsShown(r);
const productShown = (p = 'p') => `${p}.status = 'active'` + (showTest ? '' : ` and not ${p}.is_test`);

/**
 * A product's public page data; null when it has no public page. A merged product answers with
 * `moved_to`, the address of the product it was merged into.
 */
export async function getPublicProduct(
  sql: Sql,
  productId: string,
  opts: { page?: number } = {},
): Promise<PublicProduct | { moved_to: string } | null> {
  const site = await loadPublicSiteSettings(sql);
  if (!site.enabled) return null;
  const [p] = await sql<
    {
      id: string;
      brand: string | null;
      name: string;
      manufacturer: string | null;
      status: string;
      is_test: boolean;
      merged_into_id: string | null;
      source: string;
      data_quality: string;
      category_id: string;
      category_key: string;
      category_names: string[];
    }[]
  >`
    with recursive up as (
      select c.id, c.parent_id, c.key, c.name, 0 as depth from public.category c
       where c.id = (select category_id from public.catalog_product where id = ${productId})
      union all
      select c.id, c.parent_id, c.key, c.name, up.depth + 1 from public.category c join up on c.id = up.parent_id
    )
    select p.id, p.brand, p.name, p.manufacturer, p.status, p.is_test, p.merged_into_id, p.source, p.data_quality,
           p.category_id, (select key from up where depth = 0) as category_key,
           (select array_agg(coalesce(name ->> 'en', key) order by depth desc) from up) as category_names
      from public.catalog_product p where p.id = ${productId}`;
  if (!p || (p.is_test && !showTest)) return null;
  if (p.status === 'merged' && p.merged_into_id) {
    const moved = await getPublicProduct(sql, p.merged_into_id);
    return moved && 'path' in moved ? { moved_to: moved.path } : moved;
  }
  if (p.status !== 'active') return null;

  const [summary] = await sql<
    { average: string | null; count: number; dist: Record<string, number> | null }[]
  >`
    select round(avg(rating)::numeric, 1)::text as average, count(*)::int as count,
           jsonb_object_agg(rating, n) filter (where rating is not null) as dist
      from (select r.rating, count(*) over (partition by r.rating) as n
              from public.product_review r where r.product_id = ${productId} and ${sql.unsafe(reviewsShown())}) r`;
  const count = summary?.count ?? 0;
  if (count === 0 || count < site.min_reviews) return null;

  const size = Math.max(1, Math.min(site.review_page_size, 200));
  const pages = Math.max(1, Math.ceil(count / size));
  const page = Math.min(Math.max(1, Math.floor(opts.page ?? 1)), pages);
  const names = (await loadReviewSettings(sql)).names;
  const rows = await sql<
    {
      id: string;
      rating: number;
      title: string | null;
      body: string | null;
      display_name: string | null;
      created_at: Date;
      updated_at: Date;
    }[]
  >`
    select r.id, r.rating, r.title, r.body, u.display_name, r.created_at, r.updated_at
      from public.product_review r join public.app_user u on u.id = r.user_id
     where r.product_id = ${productId} and ${sql.unsafe(reviewsShown())}
     order by r.updated_at desc, r.id limit ${size} offset ${(page - 1) * size}`;
  const photos = rows.length
    ? await sql<{ id: string; review_id: string }[]>`
        select ph.id, ph.review_id from public.product_review_photo ph
          join public.media_file f on f.id = ph.media_id and f.deleted_at is null
         where ph.review_id in ${sql(rows.map((r) => r.id))} and ph.status = 'visible'
         order by ph.sort_order, ph.created_at`
    : [];
  const ids = await sql<{ type: string; value: string }[]>`
    select type, value from public.product_identifier where product_id = ${productId} and is_current`;
  const distribution: Record<string, number> = { '1': 0, '2': 0, '3': 0, '4': 0, '5': 0 };
  for (const [k, v] of Object.entries(summary?.dist ?? {})) distribution[k] = Number(v);
  const updated = rows.reduce((max, r) => (r.updated_at > max ? r.updated_at : max), new Date(0));
  return {
    id: p.id,
    path: productPath(p.id, p.brand, p.name),
    brand: p.brand,
    name: p.name,
    manufacturer: p.manufacturer,
    category: { id: p.category_id, key: p.category_key, names: p.category_names ?? [] },
    gtins: ids.filter((i) => identifierFamily(i.type) === 'GTIN').map((i) => i.value),
    summary: { average: Number(summary!.average), count, distribution },
    reviews: rows.map((r) => ({
      id: r.id,
      rating: r.rating,
      title: r.title,
      body: r.body,
      author: authorName(r.display_name, names),
      created_at: r.created_at.toISOString(),
      updated_at: r.updated_at.toISOString(),
      photos: photos.filter((ph) => ph.review_id === r.id).map((ph) => ({ id: ph.id })),
    })),
    page,
    pages,
    data_source: p.data_quality === 'external_source' ? p.source : null,
    updated_at: (updated.getTime() ? updated : new Date()).toISOString(),
    indexable: site.indexing,
  };
}

/** The public address of a product, or null when it has no public page (for the app's Share button). */
export async function publicProductUrl(sql: Sql | TxSql, productId: string): Promise<string | null> {
  const site = await loadPublicSiteSettings(sql);
  if (!site.enabled) return null;
  const [p] = await sql<{ brand: string | null; name: string; n: number }[]>`
    select p.brand, p.name,
           (select count(*)::int from public.product_review r where r.product_id = p.id and ${sql.unsafe(reviewsShown())}) as n
      from public.catalog_product p where p.id = ${productId} and ${sql.unsafe(productShown())}`;
  if (!p || p.n === 0 || p.n < site.min_reviews) return null;
  return site.base_url.replace(/\/+$/, '') + productPath(productId, p.brand, p.name);
}

/** Every product with a public page, for the sitemap: newest change first, in pages of `size`. */
export async function listPublicProducts(sql: Sql, opts: { page?: number; size?: number } = {}) {
  const site = await loadPublicSiteSettings(sql);
  if (!site.enabled) return { data: [], page: 1, pages: 0 };
  const size = Math.min(Math.max(opts.size ?? 5000, 1), 50_000);
  const rows = await sql<
    { id: string; brand: string | null; name: string; updated_at: Date; total: number }[]
  >`
    select p.id, p.brand, p.name, max(r.updated_at) as updated_at, count(*) over ()::int as total
      from public.catalog_product p
      join public.product_review r on r.product_id = p.id and ${sql.unsafe(reviewsShown())}
     where ${sql.unsafe(productShown())}
     group by p.id
    having count(r.id) >= ${site.min_reviews}
     order by max(r.updated_at) desc, p.id
     limit ${size} offset ${((opts.page ?? 1) - 1) * size}`;
  const total = rows[0]?.total ?? 0;
  return {
    data: rows.map((r) => ({
      path: productPath(r.id, r.brand, r.name),
      updated_at: r.updated_at.toISOString(),
    })),
    page: opts.page ?? 1,
    pages: Math.ceil(total / size),
  };
}

/** The stored file of a photo shown on the public site, or null when it is not public. */
export async function publicReviewPhotoMedia(sql: Sql, photoId: string): Promise<string | null> {
  const [m] = await sql<{ media_id: string }[]>`
    select ph.media_id from public.product_review_photo ph
      join public.product_review r on r.id = ph.review_id and ${sql.unsafe(reviewsShown())}
      join public.catalog_product p on p.id = r.product_id and ${sql.unsafe(productShown())}
      join public.media_file f on f.id = ph.media_id and f.deleted_at is null
     where ph.id = ${photoId} and ph.status = 'visible'`;
  return m?.media_id ?? null;
}

/** `food.packaged` → `/categories/food/packaged`. */
export const categoryPath = (key: string) => `/categories/${key.split('.').join('/')}`;

export interface PublicCategory {
  key: string;
  name: string;
  parent_key: string | null;
  path: string;
  /** Products with a public page in this category or below it. */
  count: number;
}

/** Categories that have at least one product with a public page (for browsing and the sitemap). */
export async function listPublicCategories(sql: Sql): Promise<PublicCategory[]> {
  const site = await loadPublicSiteSettings(sql);
  if (!site.enabled) return [];
  const rows = await sql<{ key: string; name: string; parent_key: string | null; count: number }[]>`
    with recursive pub as (
      select p.id, p.category_id from public.catalog_product p
        join public.product_review r on r.product_id = p.id and ${sql.unsafe(reviewsShown())}
       where ${sql.unsafe(productShown())}
       group by p.id having count(*) >= ${site.min_reviews}
    ), anc as (
      select id as product_id, category_id as cat_id from pub
      union all
      select a.product_id, c.parent_id from anc a join public.category c on c.id = a.cat_id where c.parent_id is not null
    )
    select c.key, coalesce(c.name ->> 'en', c.key) as name, pc.key as parent_key, count(distinct a.product_id)::int as count
      from anc a join public.category c on c.id = a.cat_id
      left join public.category pc on pc.id = c.parent_id
     group by c.id, c.key, c.name, pc.key
     order by c.key`;
  return rows.map((r) => ({ ...r, path: categoryPath(r.key) }));
}

export interface PublicProductCard {
  path: string;
  brand: string | null;
  name: string;
  category: string;
  average: number;
  count: number;
  photo_id: string | null;
}

/**
 * Reviewed products, best rated and most reviewed first: in one category (and below it), matching a
 * search (words in the brand or name, or an exact barcode), or all. Only products with a public page.
 */
export async function browsePublicProducts(
  sql: Sql,
  opts: { category?: string; q?: string; page?: number; size?: number } = {},
): Promise<{ data: PublicProductCard[]; page: number; pages: number; total: number } | null> {
  const site = await loadPublicSiteSettings(sql);
  if (!site.enabled) return { data: [], page: 1, pages: 0, total: 0 };
  let categoryIds: string[] | null = null;
  if (opts.category) {
    const ids = await sql<{ id: string }[]>`
      with recursive sub as (
        select id from public.category where key = ${opts.category}
        union all
        select c.id from public.category c join sub on c.parent_id = sub.id
      ) select id from sub`;
    if (!ids.length) return null;
    categoryIds = ids.map((r) => r.id);
  }
  const q = (opts.q ?? '').trim().slice(0, 100);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8);
  const digits = q.replace(/\D/g, '');
  const size = Math.min(Math.max(opts.size ?? 24, 1), 100);
  const page = Math.max(1, Math.floor(opts.page ?? 1));
  const rows = await sql<
    {
      id: string;
      brand: string | null;
      name: string;
      category: string;
      average: string;
      count: number;
      photo_id: string | null;
      total: number;
    }[]
  >`
    select p.id, p.brand, p.name, coalesce(c.name ->> 'en', c.key) as category,
           round(avg(r.rating)::numeric, 1)::text as average, count(*)::int as count,
           (select ph.id from public.product_review_photo ph
              join public.product_review r2 on r2.id = ph.review_id and ${sql.unsafe(reviewsShown('r2'))}
              join public.media_file f on f.id = ph.media_id and f.deleted_at is null
             where r2.product_id = p.id and ph.status = 'visible'
             order by r2.rating desc, ph.created_at limit 1) as photo_id,
           count(*) over ()::int as total
      from public.catalog_product p
      join public.category c on c.id = p.category_id
      join public.product_review r on r.product_id = p.id and ${sql.unsafe(reviewsShown())}
     where ${sql.unsafe(productShown())}
       and (${categoryIds === null} or p.category_id = any(${categoryIds ?? []}::uuid[]))
       and (${words.length === 0}
            or (select bool_and(lower(coalesce(p.brand, '') || ' ' || p.name) like '%' || w || '%')
                  from unnest(${words}::text[]) w)
            or (${digits.length >= 8} and exists (
                  select 1 from public.product_identifier i
                   where i.product_id = p.id and i.is_current and ltrim(i.value, '0') = ltrim(${digits}, '0'))))
     group by p.id, c.key, c.name
    having count(*) >= ${site.min_reviews}
     order by avg(r.rating) desc, count(*) desc, p.name
     limit ${size} offset ${(page - 1) * size}`;
  const total = rows[0]?.total ?? 0;
  return {
    data: rows.map((r) => ({
      path: productPath(r.id, r.brand, r.name),
      brand: r.brand,
      name: r.name,
      category: r.category,
      average: Number(r.average),
      count: r.count,
      photo_id: r.photo_id,
    })),
    page,
    pages: Math.ceil(total / size),
    total,
  };
}
