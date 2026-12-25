'use client';
import { useState } from 'react';
import { api } from '@/lib/api';
import { useMaker } from '@/lib/maker';
import { errorText, useApi, when } from '@/lib/useApi';

interface Coupon {
  id: string;
  source_reference: string;
  title: string;
  offer: string;
  brand: string;
  status: string;
  expires_at: string;
  channel: string;
  is_test: boolean;
  product_count: number;
}

const inDays = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

/** Coupons for the manufacturer portal: same rules as the manufacturer API. */
export default function MakerCoupons() {
  const { org } = useMaker();
  const list = useApi<{ data: Coupon[] }>(org ? `/v1/maker/orgs/${org.id}/coupons` : null);
  const [f, setF] = useState({
    sourceReference: '',
    title: '',
    offer: '',
    brand: org?.brands[0] ?? '',
    promoCode: '',
    redeemUrl: '',
    expiresAt: inDays(60),
    description: '',
    upc: '',
  });
  const [test, setTest] = useState(true);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  if (!org) return <p className="muted">You are not a member of any manufacturer.</p>;
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) =>
    setF({ ...f, [k]: e.target.value });

  const save = async () => {
    setMsg(null);
    setBusy(true);
    try {
      const coupon = {
        sourceReference: f.sourceReference.trim(),
        title: f.title.trim(),
        offer: f.offer.trim(),
        brand: f.brand,
        promoCode: f.promoCode.trim() || undefined,
        redeemUrl: f.redeemUrl.trim() || undefined,
        expiresAt: f.expiresAt,
        description: f.description.trim() || undefined,
        products: f.upc.trim()
          ? f.upc
              .split(/[\s,]+/)
              .filter(Boolean)
              .map((value) => ({ type: 'UPC', value }))
          : [],
      };
      const r = await api<{ status: string; errors?: unknown }>('POST', `/v1/maker/orgs/${org.id}/coupons`, {
        env: test ? 'sandbox' : 'production',
        coupon,
      });
      const errors = (r.errors as { fieldErrors?: Record<string, string[]> } | undefined)?.fieldErrors;
      setMsg(
        r.status === 'rejected'
          ? {
              ok: false,
              text: errors
                ? Object.entries(errors)
                    .map(([k, v]) => `${k}: ${v.join(', ')}`)
                    .join(' · ')
                : JSON.stringify(r.errors),
            }
          : { ok: true, text: `Saved (${r.status}).` },
      );
      await list.reload();
    } catch (e) {
      setMsg({ ok: false, text: errorText(e) });
    } finally {
      setBusy(false);
    }
  };

  const field = (k: keyof typeof f, label: string, hint?: string, type = 'text') => (
    <label style={{ display: 'block' }}>
      <strong>{label}</strong>
      <input type={type} value={f[k]} onChange={set(k)} />
      {hint && <span className="muted small">{hint}</span>}
    </label>
  );

  return (
    <>
      <h2>Coupons · {org.name}</h2>
      <p className="muted">
        Coupons show in the MERA app to people who own your products (or everyone, for a brand-wide offer).
      </p>
      <div className="card">
        <div
          style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 12 }}
        >
          {field('sourceReference', 'Reference', 'Your own code for this offer; saving it again updates it.')}
          {field('title', 'Title', 'e.g. Spring savings on granola')}
          {field('offer', 'Offer', 'e.g. $1.00 off')}
          <label style={{ display: 'block' }}>
            <strong>Brand</strong>
            <select value={f.brand} onChange={set('brand')} style={{ width: '100%', padding: 8 }}>
              {org.brands.map((b) => (
                <option key={b}>{b}</option>
              ))}
            </select>
          </label>
          {field('promoCode', 'Promo code', 'Typed at checkout (or give a link)')}
          {field('redeemUrl', 'Link', 'https://…')}
          {field('expiresAt', 'Expires', undefined, 'date')}
          {field('upc', 'Only for these products (UPCs)', 'Leave empty for the whole brand')}
          {field('description', 'Description')}
        </div>
        <label className="row" style={{ marginTop: 12 }}>
          <input
            type="checkbox"
            style={{ width: 'auto' }}
            checked={test}
            onChange={(e) => setTest(e.target.checked)}
          />
          Test only (shown to MERA test accounts, not the public)
        </label>
        <div className="row" style={{ marginTop: 12 }}>
          <button
            className="primary"
            disabled={busy || !f.sourceReference || !f.title || !f.offer}
            onClick={save}
          >
            Save coupon
          </button>
        </div>
        {msg && <p className={msg.ok ? 'ok' : 'error'}>{msg.text}</p>}
      </div>
      <h3>Your coupons</h3>
      {list.error && <p className="error">{list.error}</p>}
      <table>
        <thead>
          <tr>
            <th>Reference</th>
            <th>Title</th>
            <th>Offer</th>
            <th>Brand</th>
            <th>Status</th>
            <th>Expires</th>
            <th>Products</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {list.data?.data.map((c) => (
            <tr key={c.id}>
              <td>
                {c.source_reference} {c.is_test && <span className="pill">test</span>}
              </td>
              <td>{c.title}</td>
              <td>{c.offer}</td>
              <td>{c.brand}</td>
              <td>{c.status}</td>
              <td>{when(c.expires_at)}</td>
              <td>{c.product_count || 'whole brand'}</td>
              <td>
                {c.status !== 'withdrawn' && (
                  <button
                    onClick={async () => {
                      if (!confirm(`Withdraw ${c.source_reference}? It disappears from the app.`)) return;
                      await api('POST', `/v1/maker/orgs/${org.id}/coupons/withdraw`, {
                        reference: c.source_reference,
                      });
                      await list.reload();
                    }}
                  >
                    Withdraw
                  </button>
                )}
              </td>
            </tr>
          ))}
          {list.data?.data.length === 0 && (
            <tr>
              <td colSpan={8} className="muted">
                No coupons yet.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </>
  );
}
