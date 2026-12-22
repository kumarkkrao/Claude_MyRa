'use client';
import { useSearchParams, useRouter } from 'next/navigation';
import { Suspense, useState } from 'react';
import { api } from '@/lib/api';
import { errorText, useApi, when } from '@/lib/useApi';

interface Recall {
  id: string;
  source_key: string;
  source_reference: string;
  revision: number;
  title: string;
  severity: string;
  status: string;
  official_url: string | null;
  fetched_at: string;
  is_test: boolean;
  match_counts?: Record<string, number>;
}

interface Detail extends Recall {
  hazard: string | null;
  remedy: string | null;
  description: string | null;
  products: {
    brand: string | null;
    product_name: string | null;
    identifiers: { type: string; normalized_value: string }[];
    lot_specs: unknown[];
    date_specs: unknown[];
  }[];
  matches: {
    id: string;
    level: string;
    score: number;
    matched_fields: string[];
    reason: string;
    status: string;
    household_name: string;
    household_is_test: boolean;
    item_label: string;
    lot: string | null;
    history: { event: string; from: string | null; to: string | null; at: string }[] | null;
  }[];
}

const LEVELS = ['exact', 'likely', 'possible', 'not_affected'];

function RecallDetail({ id }: { id: string }) {
  const { data, error, reload } = useApi<Detail>(`/v1/admin/recalls/${id}`);
  const [msg, setMsg] = useState<string | null>(null);
  if (error) return <p className="error">{error}</p>;
  if (!data) return <p className="muted">Loading…</p>;
  return (
    <div className="card">
      <h3 style={{ marginTop: 0 }}>
        {data.title} {data.is_test && <span className="pill">test</span>}
      </h3>
      <p className="muted">
        {data.source_key} · {data.source_reference} · revision {data.revision} · {data.severity} ·{' '}
        {data.status} · fetched {when(data.fetched_at)}
        {data.official_url && (
          <>
            {' · '}
            <a href={data.official_url} target="_blank" rel="noreferrer">
              official notice
            </a>
          </>
        )}
      </p>
      {data.hazard && (
        <p>
          <b>Hazard:</b> {data.hazard}
        </p>
      )}
      {data.remedy && (
        <p>
          <b>Remedy:</b> {data.remedy}
        </p>
      )}
      <h4>Products</h4>
      <table>
        <thead>
          <tr>
            <th>Brand</th>
            <th>Name</th>
            <th>Identifiers</th>
            <th>Lots</th>
            <th>Dates</th>
          </tr>
        </thead>
        <tbody>
          {data.products.map((p, i) => (
            <tr key={i}>
              <td>{p.brand}</td>
              <td>{p.product_name}</td>
              <td>{p.identifiers.map((x) => `${x.type} ${x.normalized_value}`).join(', ')}</td>
              <td>
                <code>{JSON.stringify(p.lot_specs)}</code>
              </td>
              <td>
                <code>{JSON.stringify(p.date_specs)}</code>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="row" style={{ margin: '12px 0' }}>
        <h4 style={{ margin: 0 }}>Matches ({data.matches.length})</h4>
        <button
          onClick={async () => {
            try {
              await api('POST', `/v1/admin/recalls/${id}/rematch`);
              setMsg('Matching queued; reload in a few seconds.');
            } catch (e) {
              setMsg(errorText(e));
            }
          }}
        >
          Match again
        </button>
        <button onClick={() => void reload()}>Reload</button>
        {msg && <span className="muted">{msg}</span>}
      </div>
      <table>
        <thead>
          <tr>
            <th>Level</th>
            <th>Score</th>
            <th>Item</th>
            <th>Household</th>
            <th>Why</th>
            <th>Status</th>
            <th>History</th>
          </tr>
        </thead>
        <tbody>
          {data.matches.map((m) => (
            <tr key={m.id}>
              <td>
                <span className={`pill level-${m.level}`}>{m.level}</span>
              </td>
              <td>{m.score}</td>
              <td>
                {m.item_label}
                {m.lot ? ` (lot ${m.lot})` : ''}
              </td>
              <td>
                {m.household_name} {m.household_is_test && <span className="pill">test</span>}
              </td>
              <td>
                {m.reason}
                <div className="muted">{m.matched_fields.join(', ')}</div>
              </td>
              <td>{m.status}</td>
              <td className="muted">
                {(m.history ?? []).map((h) => `${h.event}${h.to ? ` → ${h.to}` : ''}`).join(', ')}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Recalls() {
  const params = useSearchParams();
  const router = useRouter();
  const id = params.get('id');
  const [q, setQ] = useState('');
  const [source, setSource] = useState('');
  const query = new URLSearchParams({ ...(q && { q }), ...(source && { source }) }).toString();
  const { data, error } = useApi<{ data: Recall[] }>(`/v1/admin/recalls${query ? `?${query}` : ''}`, 10_000);
  return (
    <>
      <h2>Recalls</h2>
      {id && <RecallDetail id={id} />}
      <div className="row" style={{ marginBottom: 12 }}>
        <input
          style={{ maxWidth: 320 }}
          placeholder="Title or recall number"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <select value={source} onChange={(e) => setSource(e.target.value)}>
          <option value="">All sources</option>
          {['us.openfda.food', 'us.cpsc', 'us.nhtsa', 'test.simulator'].map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <span className="muted">Refreshes every 10 s</span>
      </div>
      {error && <p className="error">{error}</p>}
      <table>
        <thead>
          <tr>
            <th>Fetched</th>
            <th>Source</th>
            <th>Recall</th>
            <th>Severity</th>
            {LEVELS.map((l) => (
              <th key={l}>{l.replace('_', ' ')}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data?.data.map((r) => (
            <tr
              key={r.id}
              className={r.id === id ? 'selected' : undefined}
              style={{ cursor: 'pointer' }}
              onClick={() => router.push(`/recalls?id=${r.id}`)}
            >
              <td>{when(r.fetched_at)}</td>
              <td>{r.source_key}</td>
              <td>
                {r.title} {r.is_test && <span className="pill">test</span>}
                <div className="muted">
                  {r.source_reference} · r{r.revision}
                </div>
              </td>
              <td>{r.severity}</td>
              {LEVELS.map((l) => (
                <td key={l}>{r.match_counts?.[l] ?? ''}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {data?.data.length === 0 && (
        <p className="muted">
          No recalls yet. Run a source on the Sources page, or simulate one under Test tools.
        </p>
      )}
    </>
  );
}

export default function Page() {
  return (
    <Suspense>
      <Recalls />
    </Suspense>
  );
}
