'use client';
import { api, API_URL } from '@/lib/api';
import { errorText, useApi, when } from '@/lib/useApi';
import Link from 'next/link';
import { useState } from 'react';

interface Photo {
  id: string;
  status: 'visible' | 'held' | 'rejected';
  thumb_url: string;
  url: string;
  screen: Record<string, number> | null;
}
interface Review {
  id: string;
  product: string;
  rating: number;
  title: string | null;
  body: string | null;
  status: string;
  hidden_reason: string | null;
  report_count: number;
  reports: { reason: string; note: string | null }[];
  author_email: string | null;
  is_test: boolean;
  updated_at: string;
  photos: Photo[];
}

const top = (s: Record<string, number> | null) =>
  s
    ? Object.entries(s)
        .filter(([k]) => k !== 'Neutral' && k !== 'Drawing')
        .map(([k, v]) => `${k} ${Math.round(v * 100)}%`)
        .join(' · ')
    : 'not screened';

/** Review moderation: reports, hidden reviews and photos the screening held back. */
export default function ReviewsPage() {
  const [filter, setFilter] = useState<'attention' | 'hidden' | 'all'>('attention');
  const { data, error, reload } = useApi<{ data: Review[] }>(`/v1/admin/reviews?filter=${filter}`);
  const [msg, setMsg] = useState<string | null>(null);
  const act = async (fn: () => Promise<unknown>) => {
    setMsg(null);
    try {
      await fn();
      void reload();
    } catch (e) {
      setMsg(errorText(e));
    }
  };
  return (
    <>
      <h2>Reviews</h2>
      <p className="muted">
        People who own a product can review it with up to the allowed number of photos. Words on the{' '}
        <Link href="/config/app-settings">blocked word list</Link> (<code>moderation.blocked_words</code>) are
        refused as they type. Photos are screened on the server by an open image model: explicit ones are
        refused, borderline ones are held here (<code>moderation.photo_check</code>). Reviews with enough
        reports are hidden until you look. Moderators and config admins can act; support and read-only staff
        can look.
      </p>
      <div className="row">
        {(['attention', 'hidden', 'all'] as const).map((f) => (
          <button key={f} className={filter === f ? 'primary' : undefined} onClick={() => setFilter(f)}>
            {f === 'attention' ? 'Needs a look' : f === 'hidden' ? 'Hidden' : 'All recent'}
          </button>
        ))}
      </div>
      {error && <p className="error">{error}</p>}
      {msg && <p className="error">{msg}</p>}
      {data?.data.length === 0 && <p className="muted">Nothing here.</p>}
      {data?.data.map((r) => (
        <div key={r.id} className="card" style={{ marginBottom: 12 }}>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <strong>
              {'★'.repeat(r.rating)}
              {'☆'.repeat(5 - r.rating)} {r.product}
            </strong>
            <span className="muted">
              {r.author_email ?? 'no email'} · {when(r.updated_at)}{' '}
              {r.is_test && <span className="pill">test</span>}
            </span>
          </div>
          {r.title && <p style={{ fontWeight: 600, margin: '6px 0' }}>{r.title}</p>}
          {r.body && <p style={{ margin: '6px 0', whiteSpace: 'pre-wrap' }}>{r.body}</p>}
          <p className="muted">
            Status: <strong>{r.status}</strong>
            {r.hidden_reason ? ` (${r.hidden_reason})` : ''} · reports: {r.report_count}
            {r.reports.length > 0 &&
              ` — ${r.reports.map((x) => x.reason + (x.note ? `: ${x.note}` : '')).join('; ')}`}
          </p>
          {r.photos.length > 0 && (
            <div className="row" style={{ alignItems: 'flex-start' }}>
              {r.photos.map((p) => (
                <div key={p.id} style={{ width: 160 }}>
                  <a href={API_URL + p.url} target="_blank" rel="noreferrer">
                    <img
                      src={API_URL + p.thumb_url}
                      alt="Review photo"
                      width={160}
                      height={120}
                      style={{
                        objectFit: 'cover',
                        borderRadius: 6,
                        filter: p.status === 'held' ? 'blur(12px)' : undefined,
                      }}
                    />
                  </a>
                  <div className="muted" style={{ fontSize: 12 }}>
                    {p.status} · {top(p.screen)}
                  </div>
                  <div className="row">
                    {p.status !== 'visible' && (
                      <button
                        onClick={() =>
                          void act(() =>
                            api('POST', `/v1/admin/review-photos/${p.id}`, { status: 'visible' }),
                          )
                        }
                      >
                        Approve
                      </button>
                    )}
                    <button
                      onClick={() =>
                        void act(() => api('POST', `/v1/admin/review-photos/${p.id}`, { status: 'rejected' }))
                      }
                    >
                      Reject and delete
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
          <div className="row" style={{ marginTop: 8 }}>
            {r.status === 'hidden' ? (
              <button
                className="primary"
                onClick={() =>
                  void act(() => api('POST', `/v1/admin/reviews/${r.id}`, { status: 'published' }))
                }
              >
                Show again
              </button>
            ) : (
              <button
                onClick={() =>
                  void act(() =>
                    api('POST', `/v1/admin/reviews/${r.id}`, { status: 'hidden', reason: 'Hidden by staff' }),
                  )
                }
              >
                Hide
              </button>
            )}
          </div>
        </div>
      ))}
    </>
  );
}
