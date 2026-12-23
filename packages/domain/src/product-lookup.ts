import type { Sql, TxSql } from '@mera/db';
import { can, type CategoryForm } from '@mera/config-engine';
import { tidyProductText, type ScannedCode } from '@mera/matching';
import { type CodeLookup, lookupCode } from './catalog.js';
import { getSetting, loadFlags, loadPlans, loadTrial } from './config.js';
import { memberHouseholds } from './items.js';

/** One outside product database, as configured in the `catalog.lookup` setting. */
export interface LookupProvider {
  key: string;
  name: string;
  kind: 'openfoodfacts' | 'openfda_ndc' | 'vpic';
  codes: 'gtin' | 'ndc' | 'vin';
  enabled: boolean;
  url: string;
  category_key: string;
  rx_category_key?: string;
  attribution: string;
  /** Asked for everyone, whatever their plan (e.g. decoding a VIN, which is a safety lookup). */
  free?: boolean;
}

export interface LookupSettings {
  timeout_ms: number;
  cache_days: number;
  miss_cache_days: number;
  user_agent: string;
  providers: LookupProvider[];
}

/** What an outside database says about a code: a suggestion the user checks before saving. */
export interface LookupSuggestion {
  provider: string;
  provider_name: string;
  attribution: string;
  /** The code as asked (barcode, 10-digit NDC or VIN): saved as the product's identifier. */
  code: string;
  brand: string | null;
  name: string;
  category_key: string;
  size: string | null;
  image_url: string | null;
  /** Form values the answer fills in (for example make, model and year from a VIN). */
  values: Record<string, string | number>;
}

type Found = Omit<LookupSuggestion, 'provider' | 'provider_name' | 'attribution' | 'code'>;
export type FetchFn = (
  url: string,
  init: { headers: Record<string, string>; signal: AbortSignal },
) => Promise<Response>;

const DEFAULTS: LookupSettings = {
  timeout_ms: 4000,
  cache_days: 90,
  miss_cache_days: 14,
  user_agent: 'MERA/0.1',
  providers: [],
};

export async function loadLookupSettings(sql: Sql | TxSql): Promise<LookupSettings> {
  return { ...DEFAULTS, ...(await getSetting<Partial<LookupSettings>>(sql, 'catalog.lookup', {})) };
}

/** Whether the user's household may use a feature (plans, trial and flags, as everywhere else). */
export async function userCan(sql: Sql | TxSql, userId: string, feature: string): Promise<boolean> {
  const [households, flags, plans, trial, [u]] = await Promise.all([
    memberHouseholds(sql, userId),
    loadFlags(sql),
    loadPlans(sql),
    loadTrial(sql),
    sql<{ is_test: boolean }[]>`select is_test from public.app_user where id = ${userId}`,
  ]);
  const h = households[0];
  if (!h) return false;
  return can(
    { userId, country: h.country, planKey: h.plan_key, isTest: !!u?.is_test || h.is_test },
    feature,
    { flags, plans, trial },
  ).allowed;
}

// ---------------------------------------------------------------------------------------------
// Reading each database's answer. Pure functions, tested with recorded answers.

const clean = (v: unknown): string | null => {
  const s = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '';
  return s ? s : null;
};

/** "JUNIOR STRENGTH ADVIL" → "Junior Strength Advil" (only when the text is all capitals). */
export function tidyCase(s: string): string {
  if (s !== s.toUpperCase()) return s;
  return s.toLowerCase().replace(/(^|[\s\-/(])([a-z])/g, (_m, p: string, c: string) => p + c.toUpperCase());
}

/** Open Food Facts and its sister databases share one API. */
export function readOpenFoodFacts(body: unknown, provider: LookupProvider): Found | null {
  const b = body as { status?: number; product?: Record<string, unknown> };
  const p = b?.product;
  if (b?.status !== 1 || !p) return null;
  const name = clean(p.product_name_en) ?? clean(p.product_name) ?? clean(p.generic_name);
  if (!name) return null;
  // "Hydration LLC, LFE Water": the first listed brand is the owner, the last the label people know.
  const brands = (clean(p.brands) ?? '')
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);
  return {
    brand: tidyProductText(brands.length ? brands[brands.length - 1]! : null),
    name: tidyProductText(name) ?? name,
    category_key: provider.category_key,
    size: clean(p.quantity),
    image_url: clean(p.image_front_url) ?? clean(p.image_url),
    values: {},
  };
}

/** The 10-digit NDC from a barcode, written the three ways the FDA may list it. */
export function ndcHyphenations(ndc10: string): string[] {
  const d = ndc10.replace(/\D/g, '');
  if (d.length !== 10) return [];
  return [
    `${d.slice(0, 4)}-${d.slice(4, 8)}-${d.slice(8)}`,
    `${d.slice(0, 5)}-${d.slice(5, 8)}-${d.slice(8)}`,
    `${d.slice(0, 5)}-${d.slice(5, 9)}-${d.slice(9)}`,
  ];
}

export function readOpenFdaNdc(body: unknown, provider: LookupProvider, ndc10: string): Found | null {
  const r = (body as { results?: Record<string, unknown>[] })?.results?.[0];
  if (!r) return null;
  const brand = clean(r.brand_name);
  const generic = clean(r.generic_name);
  if (!brand && !generic) return null;
  const pkg = ((r.packaging as { package_ndc?: string; description?: string }[]) ?? []).find(
    (x) => (x.package_ndc ?? '').replace(/\D/g, '') === ndc10,
  );
  const rx = /PRESCRIPTION/i.test(String(r.product_type ?? ''));
  const form = clean(r.dosage_form);
  const nameParts = [
    brand ? tidyCase(brand) : null,
    generic && brand ? `(${generic.toLowerCase()})` : generic,
  ];
  return {
    brand: null,
    name: [nameParts.filter(Boolean).join(' '), form ? form.toLowerCase() : null].filter(Boolean).join(', '),
    category_key: rx && provider.rx_category_key ? provider.rx_category_key : provider.category_key,
    size: clean(pkg?.description),
    image_url: null,
    values: { ndc: ndc10 },
  };
}

export function readVpic(body: unknown, provider: LookupProvider, vin: string): Found | null {
  const r = (body as { Results?: Record<string, unknown>[] })?.Results?.[0];
  const make = clean(r?.Make);
  if (!r || !make) return null;
  const model = clean(r.Model);
  const year = Number(clean(r.ModelYear));
  const values: Record<string, string | number> = { vin };
  values.vehicle_make = tidyCase(make);
  if (model) values.vehicle_model = model;
  if (Number.isInteger(year) && year > 1900) values.model_year = year;
  return {
    brand: tidyCase(make),
    name: [model, Number.isInteger(year) && year > 1900 ? String(year) : null, clean(r.Trim)]
      .filter(Boolean)
      .join(' '),
    category_key: provider.category_key,
    size: null,
    image_url: null,
    values,
  };
}

function requestUrl(provider: LookupProvider, code: string): string[] {
  if (provider.kind === 'openfda_ndc') {
    const q = ndcHyphenations(code)
      .map((h) => `"${h}"`)
      .join('+');
    return q ? [`${provider.url}?search=packaging.package_ndc:(${q})&limit=1`] : [];
  }
  return [provider.url.replace('{code}', encodeURIComponent(code))];
}

function read(provider: LookupProvider, body: unknown, code: string): Found | null {
  switch (provider.kind) {
    case 'openfoodfacts':
      return readOpenFoodFacts(body, provider);
    case 'openfda_ndc':
      return readOpenFdaNdc(body, provider, code);
    case 'vpic':
      return readVpic(body, provider, code);
    default:
      return null;
  }
}

/** The code each kind of database is asked about, from what was scanned. */
export function codeFor(provider: LookupProvider, scan: ScannedCode): string | null {
  if (provider.codes === 'vin') return scan.vin;
  if (provider.codes === 'ndc') return scan.ndc;
  if (scan.barcode) return scan.barcode;
  return scan.gtin ? scan.gtin.replace(/^0(?=\d{13}$)/, '') : null;
}

// ---------------------------------------------------------------------------------------------

/** Ask one database (or reuse its earlier answer). Network errors are not remembered. */
async function askProvider(
  sql: Sql | TxSql,
  settings: LookupSettings,
  provider: LookupProvider,
  code: string,
  fetchFn: FetchFn,
): Promise<Found | null> {
  const [cached] = await sql<{ found: boolean; result: Found | null; fresh: boolean }[]>`
    select found, result,
           fetched_at > now() - make_interval(days => case when found then ${settings.cache_days}::int
                                                          else ${settings.miss_cache_days}::int end) as fresh
      from public.product_lookup where provider = ${provider.key} and code = ${code}`;
  if (cached?.fresh) {
    await sql`update public.product_lookup set hits = hits + 1 where provider = ${provider.key} and code = ${code}`;
    return cached.found ? cached.result : null;
  }
  let found: Found | null = null;
  try {
    for (const url of requestUrl(provider, code)) {
      const res = await fetchFn(url, {
        headers: { 'user-agent': settings.user_agent, accept: 'application/json' },
        signal: AbortSignal.timeout(settings.timeout_ms),
      });
      // openFDA answers "no match" with 404; anything else that is not 2xx is a failure to retry later.
      if (res.status === 404) break;
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      found = read(provider, await res.json(), code);
      if (found) break;
    }
  } catch {
    return null;
  }
  await sql`
    insert into public.product_lookup (provider, code, found, result)
    values (${provider.key}, ${code}, ${!!found}, ${found ? sql.json(found as never) : null})
    on conflict (provider, code) do update
      set found = excluded.found, result = excluded.result, fetched_at = now(),
          hits = public.product_lookup.hits + 1, error = null`;
  return found;
}

/**
 * Ask the outside databases about a scanned code, in the configured order, and return the first
 * answer. Databases for the same kind of code are asked at the same time. Only the code is sent.
 */
export async function externalLookup(
  sql: Sql | TxSql,
  scan: ScannedCode,
  opts: { fetchFn?: FetchFn; onlyFree?: boolean } = {},
): Promise<LookupSuggestion | null> {
  const settings = await loadLookupSettings(sql);
  const fetchFn = opts.fetchFn ?? ((url, init) => fetch(url, init));
  const asks = settings.providers
    .filter((p) => p.enabled && (!opts.onlyFree || p.free))
    .map((p) => ({ p, code: codeFor(p, scan) }))
    .filter((x): x is { p: LookupProvider; code: string } => !!x.code);
  const answers = await Promise.all(asks.map(({ p, code }) => askProvider(sql, settings, p, code, fetchFn)));
  const i = answers.findIndex(Boolean);
  if (i < 0) return null;
  const { p, code } = asks[i]!;
  return { provider: p.key, provider_name: p.name, attribution: p.attribution, code, ...answers[i]! };
}

/**
 * A scanned or typed code for a signed-in user: MERA's catalogue first, then (if the plan includes
 * it) the outside databases. Nothing about the user is sent outside.
 */
export async function lookupCodeForUser(
  sql: Sql,
  userId: string,
  code: string,
  symbology?: string,
  opts: { fetchFn?: FetchFn } = {},
): Promise<CodeLookup> {
  const r = await lookupCode(sql, code, symbology);
  if (r.product || (!r.scan.barcode && !r.scan.gtin && !r.scan.ndc && !r.scan.vin))
    return { ...r, external: 'skipped' };
  const entitled = await userCan(sql, userId, 'catalog.external_lookup');
  // Without the entitlement, only providers marked free are asked (a VIN decode, for one).
  const suggestion = await externalLookup(sql, r.scan, { ...opts, onlyFree: !entitled });
  if (!entitled && !suggestion) return { ...r, external: 'not_entitled' };
  return { ...r, suggestion, external: 'asked' };
}

/**
 * Fill an item's empty fields from a code it carries (today: a VIN gives make, model and year), so
 * an item saved with only a VIN can still be checked for recalls. Only fields the category's form
 * has are filled, and nothing the person typed is replaced.
 */
export async function fillFromCodes(
  sql: Sql,
  userId: string,
  form: Pick<CategoryForm, 'fields'>,
  values: Record<string, unknown>,
  opts: { fetchFn?: FetchFn } = {},
): Promise<{ values: Record<string, unknown>; filledFrom: string | null }> {
  const empty = (k: string) => values[k] === undefined || values[k] === null || values[k] === '';
  for (const f of form.fields) {
    if (f.attribute.matching_identifier_type !== 'VIN' || empty(f.key)) continue;
    if (!form.fields.some((x) => x.key !== f.key && x.attribute.is_matching_key && empty(x.key))) continue;
    const r = await lookupCodeForUser(sql, userId, String(values[f.key]), undefined, opts);
    const suggestion = r.suggestion as LookupSuggestion | undefined;
    const found: Record<string, unknown> = suggestion?.values ?? {};
    const out = { ...values };
    let filled = false;
    for (const [k, v] of Object.entries(found)) {
      if (form.fields.some((x) => x.key === k) && empty(k) && v !== null && v !== '') {
        out[k] = v;
        filled = true;
      }
    }
    return { values: out, filledFrom: filled ? (suggestion?.provider_name ?? null) : null };
  }
  return { values, filledFrom: null };
}
