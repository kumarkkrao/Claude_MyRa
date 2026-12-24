'use client';
import { api } from '@/lib/api';
import { errorText, useApi, when } from '@/lib/useApi';
import { useState } from 'react';

interface Coupon {
  id: string;
  organisation: string;
  source_reference: string;
  title: string;
  offer: string;
  brand: string;
  audience: string;
  status: string;
  channel: string;
  starts_at: string;
  expires_at: string;
  is_test: boolean;
  product_count: number;
  email_targets: number;
  marked_used: number;
}

/** Every manufacturer coupon, with counts only: the console never shows who a coupon reached. */
export default function CouponsPage() {
  const { data, error, reload } = useApi<{ data: Coupon[]; email_template: string }>('/v1/admin/coupons');
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <>
      <h2>Coupons</h2>
      <p className="muted">
        Verified manufacturers post coupons for their approved brands with an API key that has the{' '}
        <code>coupons:write</code> scope (<code>POST /v1/partner/coupons</code>), or by email from an approved
        address using the template below. Audience <strong>all</strong> reaches everyone who has the products;{' '}
        <strong>recall</strong> reaches the people one of the maker’s own recalls affects (a replacement);{' '}
        <strong>emails</strong> reaches the people whose email address the maker sent as a SHA-256 hash (API
        only). Limits are in the <code>coupons</code> setting.
      </p>
      {error && <p className="error">{error}</p>}
      {msg && <p className="error">{msg}</p>}
      <table>
        <thead>
          <tr>
            <th>Organisation</th>
            <th>Coupon</th>
            <th>Audience</th>
            <th>Runs</th>
            <th>Products</th>
            <th>Marked used</th>
            <th>Status</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {data?.data.map((c) => (
            <tr key={c.id} className={c.status !== 'active' ? 'inactive' : undefined}>
              <td>
                {c.organisation}
                <div className="muted">
                  {c.source_reference} · {c.channel} {c.is_test && <span className="pill">sandbox</span>}
                </div>
              </td>
              <td>
                <strong>{c.offer}</strong> {c.title}
                <div className="muted">{c.brand}</div>
              </td>
              <td>
                {c.audience}
                {c.audience === 'emails' && <div className="muted">{c.email_targets} hashes</div>}
              </td>
              <td>
                {when(c.starts_at)}
                <div className="muted">to {when(c.expires_at)}</div>
              </td>
              <td>{c.product_count || 'whole brand'}</td>
              <td>{c.marked_used}</td>
              <td>{c.status}</td>
              <td>
                {c.status === 'active' && (
                  <button
                    onClick={async () => {
                      if (!window.confirm(`Withdraw "${c.title}"? People stop seeing it at once.`)) return;
                      try {
                        await api('POST', `/v1/admin/coupons/${c.id}/withdraw`);
                        void reload();
                      } catch (e) {
                        setMsg(errorText(e));
                      }
                    }}
                  >
                    Withdraw
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {data?.data.length === 0 && <p className="muted">No coupons yet.</p>}
      <h3>Email template</h3>
      <p className="muted">
        A coupon email starts with a <code>Coupon:</code> line (or its subject starts with “Coupon”). Several
        UPC lines are allowed; leave them out for every product of the brand. Code formats: qr, code128,
        ean13, upca, datamatrix, gs1_128, databar. Audience: <code>all</code> or{' '}
        <code>recall &lt;your recall number&gt;</code>.
      </p>
      <pre className="card">{data?.email_template}</pre>
    </>
  );
}
