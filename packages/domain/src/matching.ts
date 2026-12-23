import type { Sql, TxSql } from '@mera/db';
import {
  DEFAULT_SETTINGS,
  type MatchItem,
  type MatchRecallProduct,
  type MatchSettings,
  ndcForms,
  normText,
  scoreRecall,
} from '@mera/matching';
import { getSetting } from './config.js';
import { type Actor, systemActor, withTx } from './context.js';
import { DomainError } from './errors.js';
import { memberHouseholds } from './items.js';
import { emitEvent } from './notifications.js';
import { type RecallProductData, recallProducts } from './recalls.js';

export async function loadMatchSettings(sql: Sql | TxSql): Promise<MatchSettings> {
  const [thresholds, weights] = await Promise.all([
    getSetting(sql, 'match.thresholds', DEFAULT_SETTINGS.thresholds),
    getSetting(sql, 'match.weights', DEFAULT_SETTINGS.weights),
  ]);
  const maxAge = await getSetting<Record<string, number | null>>(sql, 'notify.recall_max_age_days', {});
  return {
    thresholds: { ...DEFAULT_SETTINGS.thresholds, ...thresholds },
    weights: { ...DEFAULT_SETTINGS.weights, ...weights },
    maxAgeDays: maxAge,
  };
}

/**
 * Old recalls: a recall published longer ago than the item's category allows (food goes off, a car
 * seat does not) is still matched and shown on the item, but only alerts when it matches exactly
 * (barcode plus lot or date). Without this, loading years of history would alert people about
 * products long gone.
 */
export function isStaleRecall(
  publishedAt: Date | null,
  categoryKey: string,
  maxAgeDays: Record<string, number | null>,
  now = new Date(),
): boolean {
  // The most specific setting wins: "baby.infant_formula", then "baby", then "default".
  const parts = categoryKey.split('.');
  let limit: number | null | undefined;
  for (let n = parts.length; n > 0 && limit === undefined; n--)
    limit = maxAgeDays[parts.slice(0, n).join('.')];
  if (limit === undefined) limit = maxAgeDays.default ?? null;
  if (limit == null || !publishedAt) return false;
  return now.getTime() - new Date(publishedAt).getTime() > limit * 86_400_000;
}

interface ItemMatchRow {
  id: string;
  household_id: string;
  country: string;
  household_is_test: boolean;
  /** The item's category key ("food.dairy"): old-recall alert limits are looked up by it. */
  category_key: string;
  brand: string | null;
  name: string;
  lot: string | null;
  serial: string | null;
  expiry_date: string | null;
  best_before_date: string | null;
  purchase_date: string | null;
  manufacture_date: string | null;
  identifiers: { type: string; value: string }[];
}

/** Items in the shape the scorer needs, with catalogue identifiers and the item's own matching keys. */
async function loadMatchItems(
  sql: Sql | TxSql,
  keys: { household_id: string; id: string }[],
): Promise<ItemMatchRow[]> {
  if (!keys.length) return [];
  const households = [...new Set(keys.map((k) => k.household_id))];
  const ids = keys.map((k) => k.id);
  return sql<ItemMatchRow[]>`
    select i.id, i.household_id, i.country, h.is_test as household_is_test,
           c.key as category_key, p.brand, p.name, i.lot, i.serial,
           to_char(i.expiry_date, 'YYYY-MM-DD') as expiry_date, to_char(i.best_before_date, 'YYYY-MM-DD') as best_before_date,
           to_char(i.purchase_date, 'YYYY-MM-DD') as purchase_date, i.attributes ->> 'manufacture_date' as manufacture_date,
           coalesce((select json_agg(json_build_object('type', pi.type, 'value', pi.normalized_value))
                       from public.product_identifier pi where pi.product_id = p.id and pi.is_current), '[]')::jsonb
           || coalesce((select json_agg(json_build_object('type', k.key, 'value', k.normalized_value))
                          from public.user_item_match_key k where k.household_id = i.household_id and k.item_id = i.id), '[]')::jsonb
             as identifiers
      from public.user_item i
      join public.household h on h.id = i.household_id
      join public.catalog_product p on p.id = i.catalog_product_id
      join public.category c on c.id = i.category_id
     where i.household_id in ${sql(households)} and i.id in ${sql(ids)}
       and i.deleted_at is null and i.status = 'active'`;
}

const toMatchItem = (i: ItemMatchRow): MatchItem => ({
  brand: i.brand,
  name: i.name,
  identifiers: i.identifiers,
  lot: i.lot,
  serial: i.serial,
  dates: {
    expiry: i.expiry_date,
    best_before: i.best_before_date,
    purchase: i.purchase_date,
    manufactured: i.manufacture_date,
  },
});

const toMatchProduct = (p: RecallProductData): MatchRecallProduct => ({
  brand: p.brand,
  name: p.product_name,
  identifiers: p.identifiers.map((i) => ({ type: i.type, value: i.normalized_value })),
  lotSpecs: p.lot_specs.map((s) => ({
    appliesTo: s.applies_to,
    kind: s.kind,
    values: s.values ?? undefined,
    rangePrefix: s.range_prefix,
    rangeStart: s.range_start == null ? null : Number(s.range_start),
    rangeEnd: s.range_end == null ? null : Number(s.range_end),
    pattern: s.pattern,
  })),
  dateSpecs: p.date_specs.map((d) => ({ dateType: d.date_type, from: d.date_from, to: d.date_to })),
});

interface RecallForMatch {
  id: string;
  revision: number;
  title: string;
  official_url: string | null;
  countries: string[];
  status: string;
  is_test: boolean;
  trace_id: string | null;
  published_at: Date | null;
}

export interface MatchOutcome {
  matchId: string;
  recallId: string;
  itemId: string;
  level: string;
  score: number;
  /** True when this run created or upgraded the match and an alert was planned. */
  notified: boolean;
}

const RANK: Record<string, number> = { not_affected: 0, possible: 1, likely: 2, exact: 3 };

/**
 * Score one item against one recall and record the result. A new match, a higher level, or a new
 * recall revision plans an alert; the event's dedupe key (match, revision, level) makes a second
 * alert for the same thing impossible. "Not affected" matches are stored with their reason and
 * never alerted. Dismissed matches stay dismissed.
 */
async function recordMatch(
  tx: TxSql,
  item: ItemMatchRow,
  recall: RecallForMatch,
  products: RecallProductData[],
  settings: MatchSettings,
): Promise<MatchOutcome | null> {
  // Test recalls (simulator, sandbox) reach only test households; real recalls reach everyone.
  if (recall.is_test && !item.household_is_test) return null;
  if (!recall.countries.includes(item.country)) return null;
  const best = scoreRecall(toMatchItem(item), products.map(toMatchProduct), settings);
  const [prev] = await tx<
    {
      id: string;
      match_level: string;
      score: number;
      status: string;
      recall_revision_notified: number | null;
    }[]
  >`
    select id, match_level, score, status, recall_revision_notified from public.recall_match
     where recall_id = ${recall.id} and user_item_id = ${item.id}`;
  if (!best && !prev) return null;
  const level = best?.level ?? 'not_affected';
  const score = best?.score ?? 0;
  const reason = best?.reason ?? 'No longer matches this recall';
  const fields = best?.matchedFields ?? [];
  const productId = best ? products[best.productIndex]!.id : null;
  let matchId: string;
  if (!prev) {
    const [m] = await tx<{ id: string }[]>`
      insert into public.recall_match (recall_id, household_id, user_item_id, recall_product_id, match_level, score,
                                       matched_fields, reason, trace_id, is_test)
      values (${recall.id}, ${item.household_id}, ${item.id}, ${productId}, ${level}, ${score}, ${tx.json(fields)}, ${reason},
              ${recall.trace_id}, ${recall.is_test})
      on conflict (recall_id, user_item_id) do nothing returning id`;
    if (!m) return null; // a concurrent run recorded it
    matchId = m.id;
    await tx`insert into public.recall_match_event (match_id, event, to_level, to_score) values (${matchId}, 'created', ${level}, ${score})`;
  } else {
    matchId = prev.id;
    if (prev.match_level !== level || prev.score !== score) {
      await tx`update public.recall_match set match_level = ${level}, score = ${score}, matched_fields = ${tx.json(fields)},
                 reason = ${reason}, recall_product_id = ${productId}, rescored_at = now()
               where id = ${matchId}`;
      await tx`insert into public.recall_match_event (match_id, event, from_level, to_level, from_score, to_score)
               values (${matchId}, 'rescored', ${prev.match_level}, ${level}, ${prev.score}, ${score})`;
    }
  }
  await tx`update public.recall set first_matched_at = coalesce(first_matched_at, now()) where id = ${recall.id}`;

  const stale = isStaleRecall(recall.published_at, item.category_key, settings.maxAgeDays ?? {});
  const alertable = level !== 'not_affected' && prev?.status !== 'dismissed' && (!stale || level === 'exact');
  const isNew = !prev;
  const upgraded = !!prev && RANK[level]! > RANK[prev.match_level]!;
  const newRevision = !!prev && (prev.recall_revision_notified ?? 0) < recall.revision && RANK[level]! > 0;
  let notified = false;
  if (alertable && (isNew || upgraded || newRevision)) {
    const eventId = await emitEvent(tx, {
      type: `recall.${level}`,
      dedupeKey: `recall:${matchId}:r${recall.revision}:${level}`,
      householdId: item.household_id,
      priority: level === 'exact' ? 1 : level === 'likely' ? 3 : 5,
      isTest: recall.is_test || item.household_is_test,
      traceId: recall.trace_id,
      payload: {
        product_name: [item.brand, item.name].filter(Boolean).join(' '),
        recall_title: recall.title,
        recall_url: recall.official_url ?? '',
        score,
        level,
        matched_fields: fields,
        reason,
        match_id: matchId,
        item_id: item.id,
        recall_id: recall.id,
        recall_revision: recall.revision,
        updated: !isNew && newRevision && !upgraded,
      },
    });
    if (eventId) {
      notified = true;
      await tx`update public.recall_match set recall_revision_notified = ${recall.revision} where id = ${matchId}`;
      await tx`update public.recall set first_notified_at = coalesce(first_notified_at, now()) where id = ${recall.id}`;
    }
  }
  return { matchId, recallId: recall.id, itemId: item.id, level, score, notified };
}

async function loadRecalls(sql: Sql | TxSql, ids: string[]): Promise<RecallForMatch[]> {
  if (!ids.length) return [];
  return sql<RecallForMatch[]>`
    select id, revision, title, official_url, countries, status, is_test, trace_id, published_at
      from public.recall where id in ${sql(ids)} and status <> 'withdrawn'`;
}

/**
 * Item → recalls: match one item against every known recall, at once, when it is added or edited
 * (whatever the recall schedule). Candidates come from indexes: the item's identifiers, its own
 * matching keys, and brand/name similarity.
 */
export async function matchItem(
  sql: Sql,
  item: { id: string; household_id: string },
  actor: Actor = systemActor(),
): Promise<MatchOutcome[]> {
  const [row] = await loadMatchItems(sql, [item]);
  if (!row) return [];
  const settings = await loadMatchSettings(sql);
  const values = row.identifiers.map((i) => i.value);
  const ndc = row.identifiers
    .filter((i) => i.type === 'NDC')
    .flatMap((i) => ndcForms(i.value).map((f) => f.slice(0, 9)));
  const brand = normText(row.brand);
  const name = normText(row.name);
  const candidates = await sql<{ recall_id: string }[]>`
    select distinct rp.recall_id from public.recall_product rp
      join public.recall r on r.id = rp.recall_id and rp.revision = r.revision
     where ${row.country} = any(r.countries) and r.status <> 'withdrawn'
       and (exists (select 1 from public.recall_product_identifier i
                     where i.recall_product_id = rp.id
                       and (i.normalized_value = any(${values}::text[])
                            or (i.type = 'NDC' and left(i.normalized_value, 9) = any(${ndc}::text[]))))
            or (${brand}::text is not null and rp.normalized_brand % ${brand}
                and (rp.normalized_name % ${name} or ${name} <% rp.normalized_name)))
     limit 1000`;
  const recalls = await loadRecalls(
    sql,
    candidates.map((c) => c.recall_id),
  );
  // Existing matches are re-scored too, so an edit can also lower or clear a match.
  const existing = await sql<{ recall_id: string }[]>`
    select recall_id from public.recall_match where household_id = ${item.household_id} and user_item_id = ${item.id}`;
  const all = [
    ...new Map(
      [
        ...recalls,
        ...(await loadRecalls(
          sql,
          existing.map((e) => e.recall_id),
        )),
      ].map((r) => [r.id, r]),
    ).values(),
  ];
  if (!all.length) return [];
  const products = await recallProducts(
    sql,
    all.map((r) => r.id),
  );
  return withTx(sql, actor, async (tx) => {
    const out: MatchOutcome[] = [];
    for (const r of all) {
      const res = await recordMatch(
        tx,
        row,
        r,
        products.filter((p) => p.recall_id === r.id),
        settings,
      );
      if (res) out.push(res);
    }
    return out;
  });
}

/**
 * Recall → items: match a new or changed recall against every user's items in its countries.
 * Candidate items come from the catalogue identifier index, the items' own matching keys and
 * brand/name similarity on the catalogue, then each is scored. Batched in transactions of 200.
 */
export async function matchRecall(
  sql: Sql,
  recallId: string,
  actor: Actor = systemActor(),
): Promise<MatchOutcome[]> {
  const [recall] = await loadRecalls(sql, [recallId]);
  if (!recall) return [];
  const products = await recallProducts(sql, [recallId]);
  const settings = await loadMatchSettings(sql);
  const max = await getSetting<number>(sql, 'recall.match.max_items_per_recall', 100_000);
  const values = [...new Set(products.flatMap((p) => p.identifiers.map((i) => i.normalized_value)))];
  const ndc = products.flatMap((p) =>
    p.identifiers.filter((i) => i.type === 'NDC').map((i) => i.normalized_value.slice(0, 9)),
  );
  const names = products
    .map((p) => ({ brand: normText(p.brand), name: normText(p.product_name) }))
    .filter((p): p is { brand: string; name: string } => !!p.brand && !!p.name);
  const productIds = new Set<string>();
  if (values.length || ndc.length) {
    for (const r of await sql<{ id: string }[]>`
      select distinct coalesce(p.merged_into_id, p.id) as id
        from public.product_identifier pi join public.catalog_product p on p.id = pi.product_id
       where pi.is_current and (pi.normalized_value = any(${values}::text[])
                                or (pi.type = 'NDC' and left(pi.normalized_value, 9) = any(${ndc}::text[])))`)
      productIds.add(r.id);
  }
  for (const n of names) {
    for (const r of await sql<{ id: string }[]>`
      select id from public.catalog_product
       where status = 'active' and normalized_brand % ${n.brand}
         and (normalized_name % ${n.name} or normalized_name <% ${n.name} or ${n.name} <% normalized_name)
       limit 5000`)
      productIds.add(r.id);
  }
  const itemKeys = new Map<string, { household_id: string; id: string }>();
  if (productIds.size) {
    for (const r of await sql<{ household_id: string; id: string }[]>`
      select household_id, id from public.user_item
       where catalog_product_id in ${sql([...productIds])} and deleted_at is null and status = 'active'
         and country = any(${recall.countries}::text[]) limit ${max}`)
      itemKeys.set(r.id, r);
  }
  if (values.length) {
    for (const r of await sql<{ household_id: string; id: string }[]>`
      select k.household_id, k.item_id as id from public.user_item_match_key k
       where k.normalized_value = any(${values}::text[]) limit ${max}`)
      itemKeys.set(r.id, r);
  }
  // Items already matched (a changed recall can lower or clear them).
  for (const r of await sql<{ household_id: string; id: string }[]>`
    select household_id, user_item_id as id from public.recall_match where recall_id = ${recallId}`)
    itemKeys.set(r.id, r);

  const keys = [...itemKeys.values()];
  const out: MatchOutcome[] = [];
  for (let i = 0; i < keys.length; i += 200) {
    const items = await loadMatchItems(sql, keys.slice(i, i + 200));
    const batch = await withTx(sql, actor, async (tx) => {
      const res: MatchOutcome[] = [];
      for (const item of items) {
        const r = await recordMatch(tx, item, recall, products, settings);
        if (r) res.push(r);
      }
      return res;
    });
    out.push(...batch);
  }
  return out;
}

/** "I have this one" or "Not mine". Stored on the match and in its history. */
export async function matchFeedback(
  sql: Sql,
  actor: Actor,
  matchId: string,
  answer: 'confirmed' | 'dismissed',
): Promise<void> {
  if (!actor.id) throw new DomainError('unauthenticated', 'Sign in required');
  const households = (await memberHouseholds(sql, actor.id)).map((h) => h.id);
  if (!households.length) throw new DomainError('not_found', 'Match not found');
  await withTx(sql, actor, async (tx) => {
    const [m] = await tx<{ id: string; status: string }[]>`
      update public.recall_match set status = ${answer} where id = ${matchId} and household_id in ${tx(households)}
      returning id, status`;
    if (!m) throw new DomainError('not_found', 'Match not found');
    await tx`insert into public.recall_match_event (match_id, event, actor_id) values (${matchId}, ${answer}, ${actor.id})`;
  });
}
