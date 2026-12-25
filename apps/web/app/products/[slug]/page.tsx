import type { Metadata } from 'next';
import { notFound, permanentRedirect } from 'next/navigation';
import { GetApp } from '@/components/GetApp';
import { JsonLd } from '@/components/JsonLd';
import { OwnerBox } from '@/components/OwnerBox';
import { Stars } from '@/components/Stars';
import { VisitorOnly } from '@/components/VisitorOnly';
import {
  categoryPath,
  getProduct,
  getSite,
  idFromSlug,
  productTitle,
  PUBLIC_API_URL,
  type PublicProduct,
} from '@/lib/api';
import { CTA_TEXT, CTA_TITLE, DATA_CREDITS, SITE_NAME } from '@/lib/content';

type Props = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
};

/**
 * One product's public page: its rating and the reviews of people who own it. Never its recall
 * status (owner decision 2026-12-25): the page invites people to add it in the app for that.
 */
async function load(props: Props): Promise<PublicProduct> {
  const { slug } = await props.params;
  const q = await props.searchParams;
  const page = Math.max(1, Number(Array.isArray(q.page) ? q.page[0] : q.page) || 1);
  const id = idFromSlug(slug);
  if (!id) notFound();
  const { data } = await getProduct(id, page);
  if (!data) notFound();
  if ('moved_to' in data) permanentRedirect(data.moved_to);
  // Old or hand-typed slugs go to the one canonical address (the name may have been corrected).
  const want = data.path.split('/').pop()!;
  if (slug !== want) permanentRedirect(data.path + (page > 1 ? `?page=${page}` : ''));
  return data;
}

const pageUrl = (p: PublicProduct) => p.path + (p.page > 1 ? `?page=${p.page}` : '');

function describe(p: PublicProduct): string {
  const title = productTitle(p);
  const n = p.summary.count;
  return `${title}: rated ${p.summary.average.toFixed(1)} out of 5 by ${n} ${n === 1 ? 'owner' : 'owners'} on ${SITE_NAME}. Read their reviews, and add it to ${SITE_NAME} for recall alerts and expiry reminders.`;
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const p = await load(props);
  // The launch switch is read from the site settings (refreshed every minute), like every page.
  const site = await getSite();
  const title = `${productTitle(p)} reviews`;
  const firstPhoto = p.reviews.flatMap((r) => r.photos)[0];
  return {
    title,
    description: describe(p),
    alternates: { canonical: pageUrl(p) },
    robots: site.indexing ? { index: true, follow: true } : { index: false, follow: false },
    openGraph: {
      title: `${title} | ${SITE_NAME}`,
      description: describe(p),
      url: pageUrl(p),
      type: 'website',
      images: firstPhoto ? [{ url: `/photos/${firstPhoto.id}` }] : undefined,
    },
  };
}

export default async function ProductPage(props: Props) {
  const p = await load(props);
  const site = await getSite();
  const url = site.base_url + pageUrl(p);
  const title = productTitle(p);
  const max = Math.max(1, ...Object.values(p.summary.distribution));
  const credit = p.data_source ? DATA_CREDITS[p.data_source] : undefined;
  const n = p.summary.count;
  const top = p.reviews.filter((r) => r.body || r.title).slice(0, 1)[0];
  // Category keys follow the tree ("food.packaged" is under "food"), one key per name.
  const parts = p.category.key.split('.');
  const crumbs = p.category.names.map((n, i) => ({
    name: n,
    path: parts.length === p.category.names.length ? categoryPath(parts.slice(0, i + 1).join('.')) : null,
  }));

  return (
    <>
      <JsonLd
        data={[
          {
            '@context': 'https://schema.org',
            '@type': 'Product',
            '@id': `${site.base_url}${p.path}#product`,
            name: title,
            ...(p.brand ? { brand: { '@type': 'Brand', name: p.brand } } : {}),
            ...(p.manufacturer ? { manufacturer: { '@type': 'Organization', name: p.manufacturer } } : {}),
            ...(p.gtins[0] ? { gtin: p.gtins[0] } : {}),
            category: p.category.names.join(' > '),
            url,
            aggregateRating: {
              '@type': 'AggregateRating',
              ratingValue: p.summary.average,
              reviewCount: n,
              bestRating: 5,
              worstRating: 1,
            },
            review: p.reviews.map((r) => ({
              '@type': 'Review',
              author: { '@type': 'Person', name: r.author },
              datePublished: r.created_at.slice(0, 10),
              ...(r.title ? { name: r.title } : {}),
              ...(r.body ? { reviewBody: r.body } : {}),
              reviewRating: { '@type': 'Rating', ratingValue: r.rating, bestRating: 5, worstRating: 1 },
            })),
          },
          {
            '@context': 'https://schema.org',
            '@type': 'BreadcrumbList',
            itemListElement: [
              { '@type': 'ListItem', position: 1, name: SITE_NAME, item: site.base_url },
              ...crumbs.map((c, i) => ({
                '@type': 'ListItem',
                position: i + 2,
                name: c.name,
                ...(c.path ? { item: site.base_url + c.path } : {}),
              })),
              { '@type': 'ListItem', position: p.category.names.length + 2, name: title, item: url },
            ],
          },
        ]}
      />
      <nav className="crumbs" aria-label="Breadcrumb">
        <a href="/">{SITE_NAME}</a>
        {crumbs.map((c) => (
          <span key={c.name}>
            {' › '}
            {c.path ? <a href={c.path}>{c.name}</a> : c.name}
          </span>
        ))}
      </nav>
      <h1>{title}</h1>
      {p.gtins.length > 0 && <p className="muted small">Barcode {p.gtins.join(', ')}</p>}

      <section className="card summary" aria-label="Rating">
        <div style={{ textAlign: 'center', minWidth: 120 }}>
          <div className="big">{p.summary.average.toFixed(1)}</div>
          <Stars value={p.summary.average} />
          <div className="muted small">
            {n} {n === 1 ? 'review' : 'reviews'}
          </div>
        </div>
        <div className="bars">
          {[5, 4, 3, 2, 1].map((s) => {
            const c = p.summary.distribution[String(s)] ?? 0;
            return (
              <div className="bar" key={s}>
                <span>{s}</span>
                <span className="track">
                  <span className="fill" style={{ width: `${(c / max) * 100}%` }} />
                </span>
                <span>{c}</span>
              </div>
            );
          })}
        </div>
      </section>

      {/* A plain answer, in a form AI answer tools can quote. */}
      <h2>What do owners think of {title}?</h2>
      <p>
        {n} {n === 1 ? 'person who owns' : 'people who own'} {title} rated it {p.summary.average.toFixed(1)}{' '}
        out of 5 on {SITE_NAME}.
        {top && (
          <>
            {' '}
            {top.author} wrote: “{(top.title ?? top.body ?? '').slice(0, 200)}”
          </>
        )}
      </p>

      <OwnerBox
        apiUrl={PUBLIC_API_URL}
        productId={p.id}
        categoryId={p.category.id}
        brand={p.brand}
        name={p.name}
      />

      <VisitorOnly>
        <section className="card cta">
          <h3>{CTA_TITLE}</h3>
          <p style={{ marginTop: 0 }}>{CTA_TEXT}</p>
          <GetApp site={site} />
        </section>
      </VisitorOnly>

      <h2>Reviews</h2>
      {p.reviews.map((r) => (
        <article key={r.id} className="card review">
          <header>
            <div>
              <strong>{r.author}</strong>{' '}
              <time className="muted small" dateTime={r.created_at}>
                {new Date(r.created_at).toLocaleDateString('en-US', { dateStyle: 'medium' })}
              </time>
            </div>
            <Stars value={r.rating} size={16} />
          </header>
          {r.title && <h3 style={{ marginTop: 8 }}>{r.title}</h3>}
          {r.body && <p style={{ whiteSpace: 'pre-wrap', marginBottom: 0 }}>{r.body}</p>}
          {r.photos.length > 0 && (
            <div className="photos">
              {r.photos.map((ph, i) => (
                <a key={ph.id} href={`/photos/${ph.id}`}>
                  <img
                    src={`/photos/${ph.id}?v=thumb`}
                    alt={`Photo ${i + 1} of ${title} by ${r.author}`}
                    width={110}
                    height={110}
                    loading="lazy"
                  />
                </a>
              ))}
            </div>
          )}
        </article>
      ))}
      {p.pages > 1 && (
        <nav className="pager" aria-label="Review pages">
          {p.page > 1 ? (
            <a href={p.page === 2 ? p.path : `${p.path}?page=${p.page - 1}`} rel="prev">
              ← Newer reviews
            </a>
          ) : (
            <span />
          )}
          {p.page < p.pages && (
            <a href={`${p.path}?page=${p.page + 1}`} rel="next">
              Older reviews →
            </a>
          )}
        </nav>
      )}
      {credit && (
        <p className="muted small">
          <a href={credit.url} rel="nofollow">
            {credit.text}
          </a>
        </p>
      )}
    </>
  );
}
