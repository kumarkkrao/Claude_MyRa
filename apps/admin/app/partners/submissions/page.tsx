'use client';
import Link from 'next/link';
import { useState } from 'react';
import { api } from '@/lib/api';
import { errorText, useApi, when } from '@/lib/useApi';

interface Submission {
  id: string;
  org_name: string | null;
  channel: string;
  status: string;
  source_reference: string | null;
  sender: string | null;
  recall_id: string | null;
  errors: unknown;
  created_at: string;
  payload: { title?: string; products?: { brand?: string; name?: string }[]; subject?: string };
}

/** Everything manufacturers sent, with held recalls to publish or reject, and a box to process an email by hand. */
export default function Submissions() {
  const [status, setStatus] = useState('');
  const list = useApi<{ data: Submission[] }>(
    `/v1/admin/partner-submissions${status ? `?status=${status}` : ''}`,
  );
  const [error, setError] = useState<string | null>(null);
  const [from, setFrom] = useState('');
  const [text, setText] = useState('');
  const [result, setResult] = useState<string | null>(null);
  const review = async (id: string, decision: 'publish' | 'reject') => {
    setError(null);
    try {
      await api('POST', `/v1/admin/partner-submissions/${id}/review`, { decision });
      await list.reload();
    } catch (e) {
      setError(errorText(e));
    }
  };
  const processEmail = async () => {
    setError(null);
    setResult(null);
    try {
      const r = await api<{ status: string; reason?: string; errors?: unknown }>(
        'POST',
        '/v1/admin/partner-email',
        { from, text },
      );
      setResult(
        r.status === 'ignored'
          ? r.reason === 'unknown_sender'
            ? 'Ignored: this address is not approved for a verified organisation.'
            : 'Ignored.'
          : r.status === 'rejected'
            ? `Rejected: ${JSON.stringify(r.errors)}`
            : r.status === 'held_for_review'
              ? 'Held for review (see the list below).'
              : 'Published: matching users are being alerted now.',
      );
      await list.reload();
    } catch (e) {
      setError(errorText(e));
    }
  };
  return (
    <>
      <h2>Manufacturer submissions</h2>
      <div className="row">
        <span>Show</span>
        <select value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">all</option>
          <option value="held_for_review">held for review</option>
          <option value="published">published</option>
          <option value="rejected">rejected</option>
        </select>
      </div>
      {(error ?? list.error) && <p className="error">{error ?? list.error}</p>}
      <table>
        <thead>
          <tr>
            <th>When</th>
            <th>Organisation</th>
            <th>How</th>
            <th>Recall</th>
            <th>Status</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {list.data?.data.map((s) => (
            <tr key={s.id}>
              <td>{when(s.created_at)}</td>
              <td>{s.org_name}</td>
              <td>
                {s.channel}
                {s.sender && <div className="muted">{s.sender}</div>}
              </td>
              <td>
                <b>{s.source_reference}</b> {s.payload.title ?? s.payload.subject}
                <div className="muted">
                  {s.payload.products?.map((p) => [p.brand, p.name].filter(Boolean).join(' ')).join(' · ')}
                </div>
                {s.errors != null && <div className="error">{JSON.stringify(s.errors)}</div>}
              </td>
              <td>
                <span
                  className={`pill ${s.status === 'rejected' ? 'level-exact' : s.status === 'published' ? 'level-likely' : ''}`}
                >
                  {s.status}
                </span>
              </td>
              <td>
                {s.status === 'held_for_review' && (
                  <>
                    <button onClick={() => void review(s.id, 'publish')}>Publish</button>{' '}
                    <button onClick={() => void review(s.id, 'reject')}>Reject</button>
                  </>
                )}
                {s.recall_id && <Link href={`/recalls?id=${s.recall_id}`}>Recall</Link>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {list.data && !list.data.data.length && <p className="muted">Nothing yet.</p>}

      <h3 style={{ marginTop: 24 }}>Process a recall email by hand</h3>
      <p className="muted">
        Paste an email a manufacturer sent (for example, when it reached a staff inbox instead). The same
        checks apply as for mail that arrives by itself: the sender must be an approved address of a verified
        organisation, and the brands must be theirs.
      </p>
      <div className="row">
        <input
          style={{ width: 320 }}
          placeholder="From (e.g. recalls@their-company.com)"
          value={from}
          onChange={(e) => setFrom(e.target.value)}
        />
      </div>
      <textarea
        rows={12}
        style={{ width: '100%', fontFamily: 'monospace' }}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="Recall number: …"
      />
      <div className="row">
        <button disabled={!from || !text} onClick={() => void processEmail()}>
          Process email
        </button>
        {result && <span>{result}</span>}
      </div>
    </>
  );
}
