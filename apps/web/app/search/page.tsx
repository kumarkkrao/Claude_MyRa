import type { Metadata } from 'next';
import { ProductCards, SearchBox } from '@/components/ProductCard';
import { browse } from '@/lib/api';

// Search results are for people, not search engines (the usual practice): never indexed.
export const metadata: Metadata = { title: 'Search reviews', robots: { index: false, follow: true } };

export default async function Search(props: { searchParams: Promise<{ q?: string | string[] }> }) {
  const raw = (await props.searchParams).q;
  const q = (Array.isArray(raw) ? raw[0] : raw)?.trim().slice(0, 100) ?? '';
  const res = q ? (await browse({ q })).data : null;
  return (
    <>
      <h1>Search reviews</h1>
      <SearchBox q={q} />
      {res && (
        <>
          <p className="muted" style={{ marginTop: 16 }}>
            {res.total === 0
              ? `No reviewed products match “${q}” yet.`
              : `${res.total} ${res.total === 1 ? 'product' : 'products'} match “${q}”.`}
          </p>
          <ProductCards items={res.data} />
        </>
      )}
    </>
  );
}
