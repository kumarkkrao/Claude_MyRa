'use client';
import Link from 'next/link';
import { useState } from 'react';
import { api } from '@/lib/api';
import { errorText, useApi, when } from '@/lib/useApi';
import { ids, label, type Product } from '../types';

interface Pair {
  id: string;
  similarity: number;
  reason: string;
  status: string;
  created_at: string;
  a: Product;
  b: Product;
}

function Side({ p }: { p: Product }) {
  return (
    <td style={{ width: '40%' }}>
      <Link href={`/catalog?id=${p.id}`}>
        <b>{label(p)}</b>
      </Link>{' '}
      {p.is_test && <span className="pill">test</span>}
      <div className="muted">
        {p.category_key} · {p.data_quality} · {p.source} · {p.item_count} items · added {when(p.created_at)}
      </div>
      <div className="muted">{ids(p)}</div>
    </td>
  );
}

/** Likely duplicates found when products are added or imported. Nothing merges without a person. */
export default function Duplicates() {
  const [status, setStatus] = useState('open');
  const { data, error, reload } = useApi<{ data: Pair[] }>(`/v1/admin/catalog-duplicates?status=${status}`);
  const [msg, setMsg] = useState<string | null>(null);
  const act = async (path: string, body?: unknown) => {
    try {
      const r = await api<Record<string, unknown>>('POST', path, body);
      setMsg(
        'items_moved' in r
          ? `Merged: ${String(r.items_moved)} users' items and ${String(r.identifiers_moved)} identifiers moved.`
          : 'queued' in r
            ? `Checked ${String(r.checked)} products, ${String(r.queued)} new pairs.`
            : 'Marked as not duplicates.',
      );
      await reload();
    } catch (e) {
      setMsg(errorText(e));
    }
  };
  return (
    <>
      <h2>Duplicate queue</h2>
      <p className="muted">
        Pairs that look like the same product: a similar brand and name in the same main category with no
        conflicting barcode, model number, drug code or VIN, or a shared identifier. Merging keeps both
        records: the merged one points to the one you keep, and its barcodes and users&apos; items move
        across. Thresholds: setting catalog.dedupe.
      </p>
      <div className="row" style={{ marginBottom: 12 }}>
        <select value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="open">Open</option>
          <option value="merged">Merged</option>
          <option value="not_duplicate">Not duplicates</option>
        </select>
        <button onClick={() => void act('/v1/admin/catalog-duplicates/scan')}>
          Scan the whole catalogue
        </button>
        {msg && <span className="muted">{msg}</span>}
      </div>
      {error && <p className="error">{error}</p>}
      {data && data.data.length === 0 && <p className="muted">Nothing here.</p>}
      <table>
        <tbody>
          {(data?.data ?? []).map((d) => (
            <tr key={d.id}>
              <Side p={d.a} />
              <Side p={d.b} />
              <td>
                <div>
                  <b>{Math.round(d.similarity * 100)}%</b> · {d.reason}
                </div>
                {d.status === 'open' ? (
                  <div className="row" style={{ marginTop: 6 }}>
                    <button
                      onClick={() =>
                        void act(`/v1/admin/catalog-duplicates/${d.id}/resolve`, { action: 'merge_into_a' })
                      }
                    >
                      Keep left
                    </button>
                    <button
                      onClick={() =>
                        void act(`/v1/admin/catalog-duplicates/${d.id}/resolve`, { action: 'merge_into_b' })
                      }
                    >
                      Keep right
                    </button>
                    <button
                      onClick={() =>
                        void act(`/v1/admin/catalog-duplicates/${d.id}/resolve`, { action: 'not_duplicate' })
                      }
                    >
                      Not duplicates
                    </button>
                  </div>
                ) : (
                  <span className="pill">{d.status}</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
