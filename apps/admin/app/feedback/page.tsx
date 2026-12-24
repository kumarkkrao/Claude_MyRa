'use client';
import { api } from '@/lib/api';
import { errorText, useApi, when } from '@/lib/useApi';
import { useState } from 'react';

interface Thread {
  id: string;
  category: string;
  first_rating: number;
  rating: number;
  status: 'open' | 'answered' | 'resolved';
  email: string | null;
  display_name: string | null;
  is_test: boolean;
  last_message_at: string;
  messages: { id: string; author: 'user' | 'staff'; body: string; created_at: string }[];
}
interface Data {
  stats: { count: number; open: number; first_average: number | null; average: number | null };
  data: Thread[];
}

const stars = (n: number) => '★'.repeat(n) + '☆'.repeat(5 - n);

function ThreadCard({ t, onDone }: { t: Thread; onDone(): void }) {
  const [reply, setReply] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const send = async (resolve: boolean) => {
    try {
      await api('POST', `/v1/admin/feedback/${t.id}/reply`, { message: reply, resolve });
      setReply('');
      onDone();
    } catch (e) {
      setMsg(errorText(e));
    }
  };
  return (
    <div className="card" style={{ marginBottom: 12 }}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <strong>
          {t.display_name ?? t.email ?? 'Someone'} · {t.category}{' '}
          {t.is_test && <span className="pill">test</span>}
        </strong>
        <span>
          <span title="Current rating">{stars(t.rating)}</span>
          {t.first_rating !== t.rating && <span className="muted"> (was {stars(t.first_rating)})</span>}
        </span>
      </div>
      <p className="muted">
        {t.email} · {t.status} · last message {when(t.last_message_at)}
      </p>
      {t.messages.map((m) => (
        <div
          key={m.id}
          style={{
            margin: '6px 0',
            padding: '8px 12px',
            borderRadius: 8,
            background: m.author === 'staff' ? '#e5f3f0' : '#f4f6f8',
            marginLeft: m.author === 'staff' ? 40 : 0,
            marginRight: m.author === 'staff' ? 0 : 40,
            whiteSpace: 'pre-wrap',
          }}
        >
          <div className="muted" style={{ fontSize: 12 }}>
            {m.author === 'staff' ? 'MERA support' : 'Them'} · {when(m.created_at)}
          </div>
          {m.body}
        </div>
      ))}
      <textarea
        rows={3}
        style={{ width: '100%' }}
        placeholder="Reply: they get an alert in the app, by push and by email"
        value={reply}
        onChange={(e) => setReply(e.target.value)}
      />
      {msg && <p className="error">{msg}</p>}
      <div className="row">
        <button className="primary" disabled={!reply.trim()} onClick={() => void send(false)}>
          Reply
        </button>
        <button disabled={!reply.trim()} onClick={() => void send(true)}>
          Reply and resolve
        </button>
        {t.status !== 'resolved' ? (
          <button
            onClick={async () => {
              await api('POST', `/v1/admin/feedback/${t.id}/status`, { status: 'resolved' });
              onDone();
            }}
          >
            Mark resolved
          </button>
        ) : (
          <button
            onClick={async () => {
              await api('POST', `/v1/admin/feedback/${t.id}/status`, { status: 'open' });
              onDone();
            }}
          >
            Open again
          </button>
        )}
      </div>
    </div>
  );
}

/** Feedback from people, with replies: the aim is to solve their problem (and so their rating goes up). */
export default function FeedbackPage() {
  const [status, setStatus] = useState<'open' | 'answered' | 'resolved' | 'all'>('open');
  const { data, error, reload } = useApi<Data>(`/v1/admin/feedback?status=${status}`, 30_000);
  return (
    <>
      <h2>Feedback</h2>
      <p className="muted">
        People rate MERA and write from ☰ → Send feedback. Reply here to solve the problem; they can answer
        and change their rating, and the first rating is kept so you can see the difference. Support,
        moderators and config admins can reply. Topics and length are in the <code>feedback</code> setting.
      </p>
      {data && (
        <div className="row">
          <div className="card">
            <div className="muted">Conversations</div>
            <strong>{data.stats.count}</strong>
          </div>
          <div className="card">
            <div className="muted">Waiting for a reply</div>
            <strong>{data.stats.open}</strong>
          </div>
          <div className="card">
            <div className="muted">Average first rating</div>
            <strong>{data.stats.first_average ?? '—'}</strong>
          </div>
          <div className="card">
            <div className="muted">Average rating now</div>
            <strong>{data.stats.average ?? '—'}</strong>
          </div>
        </div>
      )}
      <div className="row" style={{ margin: '12px 0' }}>
        {(['open', 'answered', 'resolved', 'all'] as const).map((s) => (
          <button key={s} className={status === s ? 'primary' : undefined} onClick={() => setStatus(s)}>
            {s === 'open'
              ? 'Waiting for us'
              : s === 'answered'
                ? 'Answered'
                : s === 'resolved'
                  ? 'Resolved'
                  : 'All'}
          </button>
        ))}
      </div>
      {error && <p className="error">{error}</p>}
      {data?.data.length === 0 && <p className="muted">Nothing here.</p>}
      {data?.data.map((t) => (
        <ThreadCard key={t.id} t={t} onDone={() => void reload()} />
      ))}
    </>
  );
}
