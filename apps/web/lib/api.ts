/**
 * The website reads from the MERA API on the server only. Visitors' browsers never call the API:
 * pages arrive fully built, which is what search engines and AI tools read best.
 */
const API = (process.env.MERA_API_URL ?? 'http://localhost:8787').replace(/\/+$/, '');

export interface Site {
  enabled: boolean;
  indexing: boolean;
  base_url: string;
  revalidate_seconds: number;
  app_store_url: string | null;
  play_store_url: string | null;
  ios_app_id: string | null;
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
  gtins: string[];
  summary: { average: number; count: number; distribution: Record<string, number> };
  reviews: PublicReview[];
  page: number;
  pages: number;
  data_source: string | null;
  updated_at: string;
  indexable: boolean;
}

/** Safe defaults while the API cannot be reached (for example during a build): never indexed. */
const FALLBACK_SITE: Site = {
  enabled: true,
  indexing: false,
  base_url: 'https://mera.test',
  revalidate_seconds: 600,
  app_store_url: null,
  play_store_url: null,
  ios_app_id: null,
};

async function get<T>(path: string, revalidate: number): Promise<{ status: number; data: T | null }> {
  try {
    const res = await fetch(`${API}${path}`, { next: { revalidate } });
    if (!res.ok) return { status: res.status, data: null };
    return { status: 200, data: (await res.json()) as T };
  } catch {
    return { status: 503, data: null };
  }
}

export async function getSite(): Promise<Site> {
  return (await get<Site>('/v1/public/site', 60)).data ?? FALLBACK_SITE;
}

export async function getProduct(id: string, page = 1) {
  const site = await getSite();
  return get<PublicProduct | { moved_to: string }>(
    `/v1/public/products/${id}${page > 1 ? `?page=${page}` : ''}`,
    site.revalidate_seconds,
  );
}

export async function listProducts(page: number) {
  return (
    await get<{ data: { path: string; updated_at: string }[]; page: number; pages: number }>(
      `/v1/public/products?page=${page}`,
      300,
    )
  ).data;
}

/** A review photo, fetched by the site's own /photos route so images come from the site's address. */
export async function fetchPhoto(id: string, variant: 'thumb' | 'full') {
  try {
    return await fetch(`${API}/v1/public/review-photos/${id}${variant === 'thumb' ? '?v=thumb' : ''}`, {
      next: { revalidate: 3600 },
    });
  } catch {
    return null;
  }
}

/** The product id at the end of an address part like "pepsi-cola-<uuid>". */
export function idFromSlug(slug: string): string | null {
  return (
    /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(slug)?.[1]?.toLowerCase() ?? null
  );
}

export const productTitle = (p: { brand: string | null; name: string }) =>
  p.brand && !p.name.toLowerCase().startsWith(p.brand.toLowerCase()) ? `${p.brand} ${p.name}` : p.name;

/** The API address browsers use (for owners' own items); the server may use an internal one. */
export const PUBLIC_API_URL = (process.env.MERA_PUBLIC_API_URL ?? API).replace(/\/+$/, '');

export interface PublicCategory {
  key: string;
  name: string;
  parent_key: string | null;
  path: string;
  count: number;
}

export interface ProductCard {
  path: string;
  brand: string | null;
  name: string;
  category: string;
  average: number;
  count: number;
  photo_id: string | null;
}

export interface Browse {
  data: ProductCard[];
  page: number;
  pages: number;
  total: number;
}

export async function getCategories(): Promise<PublicCategory[]> {
  return (await get<{ data: PublicCategory[] }>('/v1/public/categories', 300)).data?.data ?? [];
}

export async function browse(opts: { category?: string; q?: string; page?: number }) {
  const qs = new URLSearchParams();
  if (opts.category) qs.set('category', opts.category);
  if (opts.q) qs.set('q', opts.q);
  if (opts.page && opts.page > 1) qs.set('page', String(opts.page));
  return get<Browse>(`/v1/public/browse?${qs}`, 120);
}

export const categoryPath = (key: string) => `/categories/${key.split('.').join('/')}`;

/** Where "Sign up" and "Sign in" go: the app, on the same address. */
export const APP_PATH = '/app';
export const SIGN_IN_PATH = '/app/sign-in';
