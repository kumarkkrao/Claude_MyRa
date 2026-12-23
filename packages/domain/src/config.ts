import type { ConfigBundle, FeatureFlag, Plan, TrialSetting } from '@mera/config-engine';
import { ConfigBundle as ConfigBundleSchema, TrialSetting as TrialSchema } from '@mera/config-engine';
import type { Sql, TxSql } from '@mera/db';

export async function getConfigVersion(sql: Sql): Promise<number> {
  const [row] = await sql<
    { version: number }[]
  >`select version::int as version from public.config_version where id = 1`;
  return row?.version ?? 0;
}

/** Read one app_setting value (server-side settings included). */
export async function getSetting<T = unknown>(sql: Sql | TxSql, key: string, fallback: T): Promise<T> {
  const [row] = await sql<{ value: T }[]>`select value from public.app_setting where key = ${key}`;
  return row ? row.value : fallback;
}

export async function loadPlans(sql: Sql | TxSql): Promise<Plan[]> {
  const plans = await sql`
    select p.id, p.key, p.name, p.description, p.is_default, p.sort_order, p.trial_days, p.prices, p.is_active,
           coalesce(jsonb_object_agg(e.feature_key, e.value) filter (where e.feature_key is not null), '{}'::jsonb) as entitlements
      from public.plan p left join public.entitlement e on e.plan_id = p.id
     group by p.id order by p.sort_order`;
  return plans as unknown as Plan[];
}

export async function loadFlags(sql: Sql | TxSql): Promise<FeatureFlag[]> {
  return (await sql`select key, is_enabled, default_value, rules from public.feature_flag order by key`) as unknown as FeatureFlag[];
}

export async function loadTrial(sql: Sql | TxSql): Promise<TrialSetting | null> {
  const raw = await getSetting<unknown>(sql, 'trial.all_features', null);
  const parsed = TrialSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

interface CacheEntry {
  version: number;
  bundle: ConfigBundle;
}
const cache = new Map<string, CacheEntry>();

/**
 * Build the configuration bundle the app downloads. Cached per (country, language) and rebuilt
 * whenever config_version changes, so an admin edit is visible on the next request.
 */
export async function loadConfigBundle(sql: Sql, country: string, language: string): Promise<ConfigBundle> {
  const version = await getConfigVersion(sql);
  const cacheKey = `${country}:${language}`;
  const hit = cache.get(cacheKey);
  if (hit && hit.version === version) return hit.bundle;

  const [
    countries,
    categories,
    attributes,
    categoryAttributes,
    picklists,
    values,
    rules,
    flags,
    plans,
    settings,
    trial,
  ] = await Promise.all([
    sql`select code, name, is_enabled, languages, default_language, default_time_zone, date_format, currency, sms_available
            from public.country_config order by code`,
    sql`select id, parent_id, key, name, icon, sort_order, expiry_date_types, default_reminder_offsets,
                 typical_shelf_life_days, opened_shelf_life_days, countries, uses_barcode, product_identity, is_active
            from public.category
           where countries is null or ${country} = any(countries)
           order by sort_order, key`,
    sql`select id, key, label, help_text, find_guide, data_type, units, picklist_id, reference_entity, is_matching_key,
                 matching_identifier_type, storage_column, is_system, is_active
            from public.attribute_definition order by key`,
    sql`select category_id, attribute_id, section, display_order, is_required, default_value, visibility_rule,
                 show_in_list, show_in_filters, is_active
            from public.category_attribute`,
    sql`select id, key, name, is_active from public.picklist order by key`,
    sql`select id, picklist_id, key, label, sort_order, is_active from public.picklist_value order by sort_order, key`,
    sql`select id, scope, target_id, rule_type, params, message, severity, is_active from public.validation_rule where is_active`,
    loadFlags(sql),
    loadPlans(sql),
    sql`select key, value from public.app_setting where is_public`,
    loadTrial(sql),
  ]);

  const valuesByList = new Map<string, unknown[]>();
  for (const v of values) {
    const list = valuesByList.get(v.picklist_id as string) ?? [];
    list.push({ id: v.id, key: v.key, label: v.label, sort_order: v.sort_order, is_active: v.is_active });
    valuesByList.set(v.picklist_id as string, list);
  }

  const bundle = ConfigBundleSchema.parse({
    version,
    country,
    language,
    countries,
    categories,
    attributes,
    category_attributes: categoryAttributes,
    picklists: picklists.map((p) => ({ ...p, values: valuesByList.get(p.id as string) ?? [] })),
    validation_rules: rules,
    feature_flags: flags,
    plans,
    trial,
    settings: Object.fromEntries(settings.map((s) => [s.key, s.value])),
  });
  cache.set(cacheKey, { version, bundle });
  return bundle;
}

export function clearConfigCache(): void {
  cache.clear();
}
