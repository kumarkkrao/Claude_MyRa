import type { Sql, TxSql } from '@mera/db';
import { getSetting } from './config.js';

// Kept free of other domain imports: the catalogue calls it when it creates a product.

export interface DedupeSettings {
  min_similarity: number;
  min_brand_similarity: number;
  scan_limit: number;
}

export async function dedupeSettings(sql: Sql | TxSql): Promise<DedupeSettings> {
  return {
    min_similarity: 0.55,
    min_brand_similarity: 0.5,
    scan_limit: 5000,
    ...(await getSetting<Partial<DedupeSettings>>(sql, 'catalog.dedupe', {})),
  };
}

/** Identifier families compared for conflicts: UPC, EAN and GTIN are one family. */
const FAMILY_SQL = `case when type in ('UPC','EAN','GTIN') then 'GTIN' when type in ('MODEL','MPN') then 'MODEL' else type end`;

/**
 * Queue likely duplicates of one product for admin review (never merged automatically). A likely
 * duplicate is in the same main category, has a similar brand and name, and no conflicting
 * identifier (two different barcodes mean two products, such as two sizes). A shared identifier
 * always counts. Returns how many new candidates were queued.
 */
export async function findDuplicatesFor(sql: Sql | TxSql, productId: string): Promise<number> {
  const st = await dedupeSettings(sql);
  const rows = await sql<{ other: string; sim: number; reason: string }[]>`
    with p as (
      select cp.*, coalesce(c.parent_id, c.id) as root,
             coalesce(cp.normalized_brand, '') || ' ' || cp.normalized_name as label
        from public.catalog_product cp join public.category c on c.id = cp.category_id
       where cp.id = ${productId} and cp.status = 'active'
    ),
    ids as (
      select product_id, ${sql.unsafe(FAMILY_SQL)} as fam, normalized_value
        from public.product_identifier where is_current
    ),
    shared as (
      select distinct b.product_id as other
        from ids a join ids b on a.fam = b.fam and a.normalized_value = b.normalized_value
                              and b.product_id <> a.product_id
        join public.catalog_product o on o.id = b.product_id and o.status = 'active'
       where a.product_id = ${productId}
    ),
    alike as (
      select o.id as other,
             similarity(coalesce(o.normalized_brand, '') || ' ' || o.normalized_name, p.label) as sim,
             similarity(coalesce(o.normalized_brand, ''), coalesce(p.normalized_brand, '')) as brand_sim,
             o.normalized_brand is not null and p.normalized_brand is not null as both_branded
        from p join public.catalog_product o
          on o.id <> p.id and o.status = 'active' and o.is_test = p.is_test and o.normalized_name % p.normalized_name
        join public.category oc on oc.id = o.category_id and coalesce(oc.parent_id, oc.id) = p.root
       where not exists (
               -- a conflicting identifier: same family, different value, and none shared
               select 1 from ids a join ids b on a.fam = b.fam and a.normalized_value <> b.normalized_value
                where a.product_id = p.id and b.product_id = o.id
                  and not exists (select 1 from ids x join ids y on x.fam = y.fam and x.normalized_value = y.normalized_value
                                   where x.product_id = p.id and y.product_id = o.id))
    )
    select other, 1::float8 as sim, 'Same identifier (barcode, model number, drug code or VIN)' as reason from shared
    union all
    select other, sim::float8,
           case when both_branded and brand_sim >= 0.99 then 'Same brand, similar name'
                when both_branded then 'Similar brand and name'
                else 'Similar name (one has no brand)' end
      from alike
     where sim >= ${st.min_similarity}
       and (not both_branded or brand_sim >= ${st.min_brand_similarity})
       and other not in (select other from shared)`;
  let added = 0;
  for (const r of rows) {
    const [a, b] = productId < r.other ? [productId, r.other] : [r.other, productId];
    const res = await sql`
      insert into public.duplicate_candidate (product_a, product_b, similarity, reason)
      values (${a}, ${b}, ${Math.min(1, Number(r.sim)).toFixed(4)}, ${r.reason})
      on conflict (product_a, product_b) do nothing`;
    added += res.count;
  }
  return added;
}

// ---------------------------------------------------------------------------------------------
// Ranking: added to the search score by data quality (setting catalog.quality_rank).

export async function qualityBonus(sql: Sql | TxSql): Promise<Record<string, number>> {
  return getSetting<Record<string, number>>(sql, 'catalog.quality_rank', {
    verified: 0.15,
    external_source: 0.05,
    user_submitted: 0,
    llm_extracted: -0.05,
  });
}

/**
 * Close open pairs that a new identifier has settled: if the two products now carry different codes
 * of the same kind (two barcodes, two model numbers) and share none, they are different products.
 */
export async function closeSettledPairs(sql: Sql | TxSql, productId: string): Promise<number> {
  const res = await sql`
    with ids as (
      select product_id, ${sql.unsafe(FAMILY_SQL)} as fam, normalized_value
        from public.product_identifier where is_current
    )
    update public.duplicate_candidate d
       set status = 'not_duplicate', reviewed_at = now()
     where d.status = 'open' and ${productId} in (d.product_a, d.product_b)
       and exists (select 1 from ids a join ids b on a.fam = b.fam and a.normalized_value <> b.normalized_value
                    where a.product_id = d.product_a and b.product_id = d.product_b)
       and not exists (select 1 from ids a join ids b on a.fam = b.fam and a.normalized_value = b.normalized_value
                        where a.product_id = d.product_a and b.product_id = d.product_b)`;
  return res.count;
}
