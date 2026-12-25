'use client';

import { useEffect, useState } from 'react';

interface Item {
  id: string;
  expiry_date: string | null;
  best_before_date: string | null;
  status: string;
  top_match: { level: string; recall_title: string } | null;
}

/**
 * For a signed-in owner only, in their own browser: their items of this product, with recall and
 * expiry status, read with their own sign-in. Visitors and search engines never get any of it (it
 * is not in the page; it is fetched here, after the page loads).
 */
function readToken(): string | null {
  // The app keeps the sign-in in localStorage, or in sessionStorage when "Remember me" is off.
  for (const store of [sessionStorage, localStorage]) {
    try {
      const dev = store.getItem('mera.devToken');
      if (dev) return dev;
      for (let i = 0; i < store.length; i++) {
        const k = store.key(i) ?? '';
        if (/^sb-.+-auth-token$/.test(k)) return JSON.parse(store.getItem(k) ?? '{}').access_token ?? null;
      }
    } catch {
      /* no storage */
    }
  }
  return null;
}

const LEVEL: Record<string, string> = {
  exact: 'Recalled: your item matches a recall',
  likely: 'Likely affected by a recall',
  possible: 'Possibly affected by a recall: check it',
};

export function OwnerBox({
  apiUrl,
  productId,
  categoryId,
  brand,
  name,
}: {
  apiUrl: string;
  productId: string;
  categoryId: string;
  brand: string | null;
  name: string;
}) {
  const [items, setItems] = useState<Item[] | null>(null);
  useEffect(() => {
    if (!/(?:^|;\s*)mera_signed_in=1/.test(document.cookie)) return;
    const token = readToken();
    if (!token) return;
    fetch(`${apiUrl}/v1/items?product_id=${productId}`, { headers: { authorization: `Bearer ${token}` } })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { data: Item[] } | null) => j && setItems(j.data.filter((i) => i.status === 'active')))
      .catch(() => undefined);
  }, [apiUrl, productId]);
  if (!items) return null;
  if (!items.length) {
    const qs = new URLSearchParams({ productId, name, ...(brand ? { brand } : {}) });
    return (
      <section className="card owner">
        <h3>Do you have this?</h3>
        <p style={{ marginTop: 0 }}>Add it to your items to get recall alerts and expiry reminders.</p>
        <a className="button" href={`/app/add/${categoryId}?${qs}`}>
          Add to My items
        </a>
      </section>
    );
  }
  return (
    <section className="card owner" aria-label="Your items">
      <h3>In your items</h3>
      {items.map((i) => {
        const date = i.expiry_date ?? i.best_before_date;
        return (
          <a key={i.id} className={`own ${i.top_match ? 'own-alert' : ''}`} href={`/app/item/${i.id}`}>
            <strong>
              {i.top_match ? (LEVEL[i.top_match.level] ?? 'Recall match') : 'No recall found for your item'}
            </strong>
            {i.top_match && <span className="small">{i.top_match.recall_title}</span>}
            {date && <span className="small muted">Expires {date}</span>}
            <span className="small">Open in MERA →</span>
          </a>
        );
      })}
    </section>
  );
}
