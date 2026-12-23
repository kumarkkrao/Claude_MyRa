'use client';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { errorText, useApi, when } from '@/lib/useApi';
import { ids, label, QUALITIES, type Product } from './types';

interface Detail extends Product {
  merged_from: { id: string; brand: string | null; name: string }[];
  duplicate_candidates: {
    id: string;
    similarity: number;
    reason: string;
    status: string;
    other_id: string;
  }[];
}

function ProductDetail({ id }: { id: string }) {
  const { data, error, reload } = useApi<Detail>(`/v1/admin/catalog/${id}`);
  const [form, setForm] = useState({ brand: '', name: '', manufacturer: '' });
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    if (data) setForm({ brand: data.brand ?? '', name: data.name, manufacturer: data.manufacturer ?? '' });
  }, [data]);
  if (error) return <p className="error">{error}</p>;
  if (!data) return <p className="muted">Loading…</p>;
  const save = async (patch: Record<string, unknown>) => {
    try {
      await api('PATCH', `/v1/admin/catalog/${id}`, patch);
      setMsg('Saved.');
      await reload();
    } catch (e) {
      setMsg(errorText(e));
    }
  };
  const merged = data.status === 'merged';
  return (
    <div className="card">
      <h3 style={{ marginTop: 0 }}>
        {label(data)} {data.is_test && <span className="pill">test</span>}{' '}
        <span className="pill">{data.status}</span>
      </h3>
      <p className="muted">
        {data.category_key} · {data.data_quality} · source {data.source}
        {data.source_ref ? ` (${data.source_ref})` : ''} · added {when(data.created_at)} · {data.item_count}{' '}
        users&apos; items
      </p>
      {merged && data.merged_into_id && (
        <p>
          Merged into <Link href={`/catalog?id=${data.merged_into_id}`}>this product</Link>.
        </p>
      )}
      <p>
        <b>Identifiers:</b> {ids(data, true)}
      </p>
      {!merged && (
        <>
          <div className="row">
            <input
              placeholder="Brand"
              value={form.brand}
              onChange={(e) => setForm({ ...form, brand: e.target.value })}
            />
            <input
              placeholder="Name"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
            <input
              placeholder="Manufacturer"
              value={form.manufacturer}
              onChange={(e) => setForm({ ...form, manufacturer: e.target.value })}
            />
            <button
              onClick={() =>
                void save({
                  brand: form.brand || null,
                  name: form.name,
                  manufacturer: form.manufacturer || null,
                })
              }
            >
              Save
            </button>
          </div>
          <div className="row" style={{ marginTop: 8 }}>
            <span>Data quality:</span>
            <select value={data.data_quality} onChange={(e) => void save({ data_quality: e.target.value })}>
              {QUALITIES.map((q) => (
                <option key={q}>{q}</option>
              ))}
            </select>
            <button onClick={() => void save({ status: data.status === 'active' ? 'inactive' : 'active' })}>
              {data.status === 'active' ? 'Deactivate' : 'Activate'}
            </button>
            {msg && <span className="muted">{msg}</span>}
          </div>
        </>
      )}
      {data.merged_from.length > 0 && (
        <p>
          <b>Merged into this one:</b>{' '}
          {data.merged_from.map((m) => (
            <Link key={m.id} href={`/catalog?id=${m.id}`} style={{ marginRight: 8 }}>
              {label(m)}
            </Link>
          ))}
        </p>
      )}
      {data.duplicate_candidates.length > 0 && (
        <p>
          <b>Duplicate pairs:</b>{' '}
          {data.duplicate_candidates.map((d) => (
            <span key={d.id} style={{ marginRight: 12 }}>
              <Link href={`/catalog?id=${d.other_id}`}>{Math.round(d.similarity * 100)}% alike</Link> (
              {d.status})
            </span>
          ))}{' '}
          <Link href="/catalog/duplicates">Review queue</Link>
        </p>
      )}
    </div>
  );
}

function Catalog() {
  const params = useSearchParams();
  const router = useRouter();
  const id = params.get('id');
  const [q, setQ] = useState('');
  const [quality, setQuality] = useState('');
  const [status, setStatus] = useState('active');
  const query = new URLSearchParams({
    ...(q && { q }),
    ...(quality && { quality }),
    ...(status && { status }),
  });
  const { data, error } = useApi<{ data: Product[] }>(`/v1/admin/catalog?${query.toString()}`);
  return (
    <>
      <h2>Catalogue</h2>
      <p className="muted">
        Every product users have added, plus imports. Products are never deleted: deactivate or merge them.{' '}
        <Link href="/catalog/duplicates">Duplicate queue</Link> ·{' '}
        <Link href="/catalog/import">Import CSV</Link>
      </p>
      {id && <ProductDetail key={id} id={id} />}
      <div className="row" style={{ marginBottom: 12 }}>
        <input
          style={{ maxWidth: 320 }}
          placeholder="Brand, name or barcode"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <select value={quality} onChange={(e) => setQuality(e.target.value)}>
          <option value="">Any quality</option>
          {QUALITIES.map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
        <select value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">Any status</option>
          <option>active</option>
          <option>inactive</option>
          <option>merged</option>
        </select>
      </div>
      {error && <p className="error">{error}</p>}
      <table>
        <thead>
          <tr>
            <th>Added</th>
            <th>Product</th>
            <th>Category</th>
            <th>Identifiers</th>
            <th>Quality</th>
            <th>Source</th>
            <th>Items</th>
          </tr>
        </thead>
        <tbody>
          {(data?.data ?? []).map((p) => (
            <tr key={p.id} onClick={() => router.push(`/catalog?id=${p.id}`)} style={{ cursor: 'pointer' }}>
              <td className="muted">{when(p.created_at)}</td>
              <td>
                {label(p)} {p.is_test && <span className="pill">test</span>}
                {p.status !== 'active' && <span className="pill">{p.status}</span>}
              </td>
              <td>{p.category_key}</td>
              <td className="muted">{ids(p)}</td>
              <td>
                <span className="pill">{p.data_quality}</span>
              </td>
              <td className="muted">{p.source}</td>
              <td>{p.item_count}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

export default function Page() {
  return (
    <Suspense>
      <Catalog />
    </Suspense>
  );
}
