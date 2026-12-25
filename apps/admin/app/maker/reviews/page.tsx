'use client';
import { useMaker } from '@/lib/maker';
import { useApi, when } from '@/lib/useApi';

interface Product {
  product_id: string;
  path: string;
  brand: string | null;
  name: string;
  average: number;
  count: number;
  low_ratings: number;
  latest: { rating: number; title: string | null; body: string | null; author: string; updated_at: string }[];
}

const stars = (n: number) => '★★★★★'.slice(0, Math.round(n)) + '☆☆☆☆☆'.slice(0, 5 - Math.round(n));
const SITE = process.env.NEXT_PUBLIC_WEBSITE_URL ?? 'http://localhost:3001';

/** What people say about the manufacturer's products: the same reviews as on the public website. */
export default function MakerReviews() {
  const { org } = useMaker();
  const { data, error } = useApi<{ data: Product[] }>(org ? `/v1/maker/orgs/${org.id}/reviews` : null);
  if (!org) return <p className="muted">You are not a member of any manufacturer.</p>;
  const all = data?.data ?? [];
  const total = all.reduce((n, p) => n + p.count, 0);
  const avg = total ? all.reduce((n, p) => n + p.average * p.count, 0) / total : 0;
  return (
    <>
      <h2>Reviews · {org.name}</h2>
      <p className="muted">
        Ratings and reviews of products of your approved brands ({org.brands.join(', ') || 'none yet'}), as
        shown publicly. Reviewers appear by first name and initial.
      </p>
      {error && <p className="error">{error}</p>}
      <div className="row" style={{ gap: 16, marginBottom: 16 }}>
        <div className="card" style={{ margin: 0 }}>
          <div className="muted">Products reviewed</div>
          <div className="stat">{all.length}</div>
        </div>
        <div className="card" style={{ margin: 0 }}>
          <div className="muted">Reviews</div>
          <div className="stat">{total}</div>
        </div>
        <div className="card" style={{ margin: 0 }}>
          <div className="muted">Average rating</div>
          <div className="stat">{total ? avg.toFixed(1) : '—'}</div>
        </div>
        <div className="card" style={{ margin: 0 }}>
          <div className="muted">1–2 star reviews</div>
          <div className="stat">{all.reduce((n, p) => n + p.low_ratings, 0)}</div>
        </div>
      </div>
      {data && all.length === 0 && <p className="muted">No reviews of your products yet.</p>}
      {all.map((p) => (
        <div key={p.product_id} className="card">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <strong>
              {p.brand} {p.name}
            </strong>
            <span>
              <span style={{ color: '#b7791f' }}>{stars(p.average)}</span> {p.average.toFixed(1)} · {p.count}{' '}
              review
              {p.count === 1 ? '' : 's'}
              {p.low_ratings > 0 && <span className="pill">{p.low_ratings} low</span>}{' '}
              <a href={`${SITE}${p.path}`} target="_blank" rel="noreferrer">
                Public page ↗
              </a>
            </span>
          </div>
          {p.latest.map((r, i) => (
            <div key={i} style={{ borderTop: '1px solid var(--line)', marginTop: 8, paddingTop: 8 }}>
              <span style={{ color: '#b7791f' }}>{stars(r.rating)}</span> <strong>{r.title}</strong>{' '}
              <span className="muted">
                — {r.author}, {when(r.updated_at)}
              </span>
              {r.body && <p style={{ margin: '4px 0 0', whiteSpace: 'pre-wrap' }}>{r.body}</p>}
            </div>
          ))}
        </div>
      ))}
    </>
  );
}
