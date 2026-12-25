import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { JsonLd } from '@/components/JsonLd';
import { ProductCards } from '@/components/ProductCard';
import { browse, getCategories, getSite, type PublicCategory } from '@/lib/api';
import { SITE_NAME } from '@/lib/content';

type Props = {
  params: Promise<{ key: string[] }>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
};

/** A category of reviewed products, best rated first. Only categories with reviewed products exist. */
async function load(props: Props) {
  const { key } = await props.params;
  const q = await props.searchParams;
  const page = Math.max(1, Number(Array.isArray(q.page) ? q.page[0] : q.page) || 1);
  const all = await getCategories();
  const cat = all.find((c) => c.key === key.join('.'));
  if (!cat) notFound();
  const { data } = await browse({ category: cat.key, page });
  if (!data || !data.data.length) notFound();
  const chain: PublicCategory[] = [];
  for (let c: PublicCategory | undefined = cat; c; c = all.find((x) => x.key === c!.parent_key))
    chain.unshift(c);
  return { cat, chain, subs: all.filter((c) => c.parent_key === cat.key), list: data, page };
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const { cat, page } = await load(props);
  const title = `Best-rated ${cat.name.toLowerCase()}: owner reviews`;
  return {
    title,
    description: `${cat.count} ${cat.name.toLowerCase()} products rated by people who own them on ${SITE_NAME}.`,
    alternates: { canonical: cat.path + (page > 1 ? `?page=${page}` : '') },
  };
}

export default async function CategoryPage(props: Props) {
  const { cat, chain, subs, list, page } = await load(props);
  const site = await getSite();
  return (
    <>
      <JsonLd
        data={[
          {
            '@context': 'https://schema.org',
            '@type': 'CollectionPage',
            name: `${cat.name} reviews`,
            url: site.base_url + cat.path,
            mainEntity: {
              '@type': 'ItemList',
              itemListElement: list.data.map((p, i) => ({
                '@type': 'ListItem',
                position: (page - 1) * 24 + i + 1,
                url: site.base_url + p.path,
                name: [p.brand, p.name].filter(Boolean).join(' '),
              })),
            },
          },
          {
            '@context': 'https://schema.org',
            '@type': 'BreadcrumbList',
            itemListElement: [
              { '@type': 'ListItem', position: 1, name: SITE_NAME, item: site.base_url },
              ...chain.map((c, i) => ({
                '@type': 'ListItem',
                position: i + 2,
                name: c.name,
                item: site.base_url + c.path,
              })),
            ],
          },
        ]}
      />
      <nav className="crumbs" aria-label="Breadcrumb">
        <a href="/">{SITE_NAME}</a> › <a href="/categories">Browse</a>
        {chain.map((c) => (
          <span key={c.key}>
            {' › '}
            <a href={c.path}>{c.name}</a>
          </span>
        ))}
      </nav>
      <h1>{cat.name}: reviews by owners</h1>
      <p className="muted">
        {list.total} {list.total === 1 ? 'product' : 'products'}, best rated first.
      </p>
      {subs.length > 0 && (
        <div className="chips" style={{ marginBottom: 16 }}>
          {subs.map((s) => (
            <a key={s.key} className="chip" href={s.path}>
              {s.name} ({s.count})
            </a>
          ))}
        </div>
      )}
      <ProductCards items={list.data} />
      {list.pages > 1 && (
        <nav className="pager" aria-label="Pages">
          {page > 1 ? (
            <a href={page === 2 ? cat.path : `${cat.path}?page=${page - 1}`}>← Previous</a>
          ) : (
            <span />
          )}
          {page < list.pages && <a href={`${cat.path}?page=${page + 1}`}>Next →</a>}
        </nav>
      )}
    </>
  );
}
