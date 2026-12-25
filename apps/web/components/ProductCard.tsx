import type { ProductCard as Card } from '@/lib/api';
import { productTitle } from '@/lib/api';
import { Stars } from './Stars';

export function ProductCards({ items }: { items: Card[] }) {
  return (
    <ul className="cards">
      {items.map((p) => (
        <li key={p.path}>
          <a className="card pcard" href={p.path}>
            {p.photo_id ? (
              <img src={`/photos/${p.photo_id}?v=thumb`} alt="" width={64} height={64} loading="lazy" />
            ) : (
              <span className="ph" aria-hidden>
                {(p.brand ?? p.name).slice(0, 1).toUpperCase()}
              </span>
            )}
            <span style={{ minWidth: 0 }}>
              <strong className="pname">{productTitle(p)}</strong>
              <span className="row small" style={{ gap: 6 }}>
                <Stars value={p.average} size={14} /> {p.average.toFixed(1)} · {p.count}{' '}
                {p.count === 1 ? 'review' : 'reviews'}
              </span>
              <span className="muted small">{p.category}</span>
            </span>
          </a>
        </li>
      ))}
    </ul>
  );
}

export function SearchBox({ q = '' }: { q?: string }) {
  return (
    <form action="/search" method="get" role="search" className="search">
      <input
        name="q"
        defaultValue={q}
        placeholder="Search products or a barcode"
        aria-label="Search products"
      />
      <button className="button" type="submit">
        Search
      </button>
    </form>
  );
}
