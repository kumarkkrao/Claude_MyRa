import type { Metadata } from 'next';
import { getCategories } from '@/lib/api';
import { SITE_NAME } from '@/lib/content';

export const metadata: Metadata = {
  title: 'Browse product reviews',
  description: `Product reviews by people who own the product, by category, on ${SITE_NAME}.`,
  alternates: { canonical: '/categories' },
};

export default async function Categories() {
  const all = await getCategories();
  const top = all.filter((c) => !c.parent_key);
  return (
    <>
      <h1>Browse product reviews</h1>
      <p className="muted">Reviews by people who own the product.</p>
      {top.length === 0 && <p>No reviews yet.</p>}
      {top.map((c) => {
        const subs = all.filter((s) => s.parent_key === c.key);
        return (
          <section key={c.key} className="card">
            <h2 style={{ margin: '0 0 10px' }}>
              <a href={c.path}>{c.name}</a> <span className="muted small">({c.count})</span>
            </h2>
            {subs.length > 0 && (
              <div className="chips">
                {subs.map((s) => (
                  <a key={s.key} className="chip" href={s.path}>
                    {s.name} ({s.count})
                  </a>
                ))}
              </div>
            )}
          </section>
        );
      })}
    </>
  );
}
