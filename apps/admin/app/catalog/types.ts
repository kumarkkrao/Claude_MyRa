export interface Product {
  id: string;
  category_id: string;
  category_key: string;
  brand: string | null;
  name: string;
  manufacturer: string | null;
  data_quality: string;
  source: string;
  source_ref: string | null;
  status: string;
  merged_into_id: string | null;
  is_test: boolean;
  created_at: string;
  item_count: number;
  identifiers: { type: string; value: string; current: boolean }[];
}

export const QUALITIES = ['verified', 'external_source', 'user_submitted', 'llm_extracted'];

export const label = (p: Pick<Product, 'brand' | 'name'>) => [p.brand, p.name].filter(Boolean).join(' ');

export const ids = (p: Pick<Product, 'identifiers'>, all = false) =>
  p.identifiers
    .filter((i) => all || i.current)
    .map((i) => `${i.type} ${i.value}${i.current ? '' : ' (old)'}`)
    .join(', ') || '—';
