'use client';
import { useState } from 'react';
import { api } from '@/lib/api';
import { useMaker } from '@/lib/maker';
import { errorText, useApi, when } from '@/lib/useApi';

interface Row {
  id: string;
  status: string;
  source_reference: string;
  title: string | null;
  recall_status: string | null;
  households_alerted: number;
  channel: string;
  created_at: string;
  errors: unknown;
}
interface Result {
  checked: number;
  errors: { line: number; message: string }[];
  results: { line: number; reference: string; status: string; errors?: unknown }[];
}

const FIELDS: [key: string, label: string, hint?: string][] = [
  [
    'Recall number',
    'Recall number',
    'Your own reference, e.g. CW-2026-001. Sending it again updates the recall.',
  ],
  ['Title', 'Title', 'e.g. Honey Oat Granola recalled for undeclared peanuts'],
  ['Hazard', 'Hazard'],
  ['Remedy', 'What people should do'],
  ['Severity', 'Severity', 'e.g. Class I, High'],
  ['Category', 'Category', 'e.g. food.packaged, baby.car_seat'],
  ['Countries', 'Countries', 'e.g. US'],
  ['Official URL', 'Official notice (link)'],
  ['Brand', 'Brand', 'One of your approved brands'],
  ['Name', 'Product name'],
  ['UPC', 'UPC / barcode'],
  ['Lots', 'Lots', 'e.g. L2401, L2405-L2410, or all'],
  ['Best before', 'Best-before dates', 'e.g. 2027-01-01 to 2027-03-31'],
];

const STATUS: Record<string, string> = {
  published: 'Live: matched against people’s items',
  held_for_review: 'Waiting for MERA review (your first recalls are checked by MERA staff)',
  rejected: 'Not accepted',
  withdrawn: 'Withdrawn',
};

const csvCell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

/** Recalls for the manufacturer portal: a form for one recall, or CSV for many. */
export default function MakerRecalls() {
  const { org } = useMaker();
  const list = useApi<{ data: Row[] }>(org ? `/v1/maker/orgs/${org.id}/recalls` : null);
  const [mode, setMode] = useState<'form' | 'csv'>('form');
  const [form, setForm] = useState<Record<string, string>>({ Countries: 'US', Brand: org?.brands[0] ?? '' });
  const [csv, setCsv] = useState('');
  const [test, setTest] = useState(true);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!org) return <p className="muted">You are not a member of any manufacturer.</p>;

  const body = () => {
    if (mode === 'csv') return csv;
    const keys = FIELDS.map(([k]) => k).filter((k) => form[k]?.trim());
    return `${keys.join(',')}\n${keys.map((k) => csvCell(form[k]!.trim())).join(',')}`;
  };
  const send = async (dryRun: boolean) => {
    setError(null);
    setResult(null);
    setBusy(true);
    try {
      const r = await api<Result>('POST', `/v1/maker/orgs/${org.id}/recalls`, {
        csv: body(),
        env: test ? 'sandbox' : 'production',
        dry_run: dryRun,
      });
      setResult(r);
      if (!dryRun) await list.reload();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <h2>Recalls · {org.name}</h2>
      <p className="muted">
        Recalls you send reach people who own the product, within minutes. Approved brands:{' '}
        {org.brands.length ? org.brands.join(', ') : 'none yet — ask MERA to approve your brands'}. You see
        how many households were alerted, never who.
      </p>
      <div className="card">
        <div className="row" style={{ marginBottom: 12 }}>
          <button className={mode === 'form' ? 'primary' : undefined} onClick={() => setMode('form')}>
            One recall (form)
          </button>
          <button className={mode === 'csv' ? 'primary' : undefined} onClick={() => setMode('csv')}>
            Many recalls (CSV)
          </button>
        </div>
        {mode === 'form' ? (
          <div
            style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 12 }}
          >
            {FIELDS.map(([k, label, hint]) => (
              <label key={k} style={{ display: 'block' }}>
                <strong>{label}</strong>
                {k === 'Brand' && org.brands.length ? (
                  <select
                    value={form[k] ?? ''}
                    onChange={(e) => setForm({ ...form, [k]: e.target.value })}
                    style={{ width: '100%', padding: 8 }}
                  >
                    {org.brands.map((b) => (
                      <option key={b}>{b}</option>
                    ))}
                  </select>
                ) : (
                  <input value={form[k] ?? ''} onChange={(e) => setForm({ ...form, [k]: e.target.value })} />
                )}
                {hint && <span className="muted small">{hint}</span>}
              </label>
            ))}
          </div>
        ) : (
          <>
            <p className="muted">
              One row per product; rows with the same recall number are one recall. Columns as in the form
              above (Recall number, Title, Hazard, Remedy, Severity, Category, Countries, Official URL, Brand,
              Name, UPC, Lots, Best before).
            </p>
            <textarea value={csv} onChange={(e) => setCsv(e.target.value)} aria-label="Recalls CSV" />
            <input
              type="file"
              accept=".csv,text/csv"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (f) setCsv(await f.text());
              }}
            />
          </>
        )}
        <label className="row" style={{ marginTop: 12 }}>
          <input
            type="checkbox"
            style={{ width: 'auto' }}
            checked={test}
            onChange={(e) => setTest(e.target.checked)}
          />
          Test only (reaches MERA test accounts, not the public)
        </label>
        <div className="row" style={{ marginTop: 12 }}>
          <button disabled={busy} onClick={() => send(true)}>
            Check
          </button>
          <button className="primary" disabled={busy} onClick={() => send(false)}>
            {test ? 'Send test recall' : 'Send recall'}
          </button>
        </div>
        {error && <p className="error">{error}</p>}
        {result && (
          <div style={{ marginTop: 12 }}>
            {result.errors.map((e, i) => (
              <p key={i} className="error">
                Row {e.line}: {e.message}
              </p>
            ))}
            {result.results.length === 0 && result.errors.length === 0 && (
              <p className="ok">{result.checked} recall(s) look right. Press Send when ready.</p>
            )}
            {result.results.map((r) => (
              <p key={r.reference} className={r.status === 'rejected' ? 'error' : 'ok'}>
                {r.reference}: {STATUS[r.status] ?? r.status}
                {r.status === 'rejected' && r.errors ? ` — ${JSON.stringify(r.errors)}` : ''}
              </p>
            ))}
          </div>
        )}
      </div>

      <h3>Sent recalls</h3>
      {list.error && <p className="error">{list.error}</p>}
      <table>
        <thead>
          <tr>
            <th>Sent</th>
            <th>Reference</th>
            <th>Title</th>
            <th>Status</th>
            <th>Households alerted</th>
            <th>Via</th>
          </tr>
        </thead>
        <tbody>
          {list.data?.data.map((r) => (
            <tr key={r.id}>
              <td>{when(r.created_at)}</td>
              <td>{r.source_reference}</td>
              <td title={r.title ?? ''}>{r.title}</td>
              <td title={STATUS[r.status]}>{r.status.replace(/_/g, ' ')}</td>
              <td>{r.households_alerted}</td>
              <td>{r.channel}</td>
            </tr>
          ))}
          {list.data?.data.length === 0 && (
            <tr>
              <td colSpan={6} className="muted">
                No recalls yet.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </>
  );
}
