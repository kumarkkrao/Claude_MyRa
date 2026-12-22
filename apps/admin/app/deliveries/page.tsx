'use client';
import { useState } from 'react';
import { useApi, when } from '@/lib/useApi';

interface N {
  id: string;
  email: string | null;
  channel: string;
  status: string;
  error: string | null;
  attempt_count: number;
  provider_ref: string | null;
  rendered: { subject?: string | null; body?: string | null } | null;
  queued_at: string;
  sent_at: string | null;
  delivered_at: string | null;
  read_at: string | null;
  is_test: boolean;
  event_type: string;
}

export default function DeliveriesPage() {
  const [channel, setChannel] = useState('email');
  const [user, setUser] = useState('');
  const [status, setStatus] = useState('');
  const q = new URLSearchParams({
    ...(channel && { channel }),
    ...(user && { user }),
    ...(status && { status }),
  }).toString();
  const { data, error } = useApi<{ data: N[] }>(`/v1/admin/notifications${q ? `?${q}` : ''}`, 5000);
  const [open, setOpen] = useState<string | null>(null);
  return (
    <>
      <h2>Deliveries</h2>
      <p className="muted">
        With no email server configured (<code>SMTP_URL</code>), emails are not sent: they are kept here, in
        the outbox, marked <code>outbox:</code>. Click a row to read it.
      </p>
      <div className="row" style={{ marginBottom: 12 }}>
        <select value={channel} onChange={(e) => setChannel(e.target.value)}>
          <option value="">All channels</option>
          {['email', 'push', 'inapp', 'sms'].map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
        <select value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">Any status</option>
          {['queued', 'sent', 'delivered', 'failed', 'suppressed', 'fallback'].map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
        <input
          style={{ maxWidth: 280 }}
          placeholder="User email or id"
          value={user}
          onChange={(e) => setUser(e.target.value)}
        />
      </div>
      {error && <p className="error">{error}</p>}
      <table>
        <thead>
          <tr>
            <th>Queued</th>
            <th>To</th>
            <th>Channel</th>
            <th>Event</th>
            <th>Subject / text</th>
            <th>Status</th>
            <th>Tries</th>
            <th>Sent</th>
            <th>Delivered</th>
          </tr>
        </thead>
        <tbody>
          {data?.data.map((n) => (
            <tr key={n.id} onClick={() => setOpen(open === n.id ? null : n.id)} style={{ cursor: 'pointer' }}>
              <td>{when(n.queued_at)}</td>
              <td>
                {n.email ?? '—'} {n.is_test && <span className="pill">test</span>}
              </td>
              <td>{n.channel}</td>
              <td>{n.event_type}</td>
              <td>
                <b>{n.rendered?.subject}</b>
                {open === n.id ? (
                  <pre style={{ whiteSpace: 'pre-wrap', margin: '6px 0 0' }}>{n.rendered?.body}</pre>
                ) : (
                  <div className="muted">{n.rendered?.body?.slice(0, 90)}</div>
                )}
              </td>
              <td>
                {n.status}
                {n.error && <div className="error">{n.error}</div>}
                {n.provider_ref?.startsWith('outbox:') && <div className="muted">outbox</div>}
              </td>
              <td>{n.attempt_count}</td>
              <td>{when(n.sent_at)}</td>
              <td>{when(n.delivered_at)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
