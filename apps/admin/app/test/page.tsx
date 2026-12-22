'use client';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { errorText, useApi, when } from '@/lib/useApi';

interface Household {
  id: string;
  name: string;
  time_zone: string;
  clock_offset_days: number;
  household_today: string;
  members: { user_id: string; email: string | null; role: string }[] | null;
  items: number;
  push_devices: number;
}
interface Raw {
  id: string;
  source_key: string;
  source_record_id: string;
  received_at: string;
  preview: string;
}

function Simulate() {
  const [brand, setBrand] = useState('Acme Foods');
  const [name, setName] = useState('Creamy Peanut Butter');
  const [upc, setUpc] = useState('');
  const [lots, setLots] = useState('');
  const [severity, setSeverity] = useState('class_i');
  const [edited, setEdited] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const generated = useMemo(
    () =>
      JSON.stringify(
        {
          sourceReference: `SIM-${new Date().toISOString().replace(/\D/g, '').slice(0, 14)}`,
          title: `${brand} ${name} recalled (simulated)`,
          hazard: 'Simulated hazard for testing',
          severity,
          officialUrl: 'https://example.test/recall',
          countries: ['US'],
          products: [
            {
              brand,
              name,
              identifiers: upc ? [{ type: 'UPC', value: upc }] : [],
              lotSpecs: lots.trim()
                ? [{ kind: 'list', values: lots.split(/[,\s]+/).filter(Boolean) }]
                : upc
                  ? [{ kind: 'all' }]
                  : [],
            },
          ],
        },
        null,
        2,
      ),
    [brand, name, upc, lots, severity],
  );
  const text = edited ?? generated;
  return (
    <div className="card">
      <h3 style={{ marginTop: 0 }}>Simulate a recall</h3>
      <p className="muted">
        Publishes a made-up recall through the whole pipeline: stored, matched, alerted. It reaches test
        accounts (@example.test) only. Use the barcode of an item in your test account to see an exact match;
        leave the barcode empty to test brand-and-name matching.
      </p>
      <div className="row">
        <input
          placeholder="Brand"
          value={brand}
          onChange={(e) => (setBrand(e.target.value), setEdited(null))}
        />
        <input
          placeholder="Product name"
          value={name}
          onChange={(e) => (setName(e.target.value), setEdited(null))}
        />
        <input
          placeholder="Barcode (UPC/EAN)"
          value={upc}
          onChange={(e) => (setUpc(e.target.value), setEdited(null))}
        />
        <input
          placeholder="Lots, e.g. 1234, 1235 (empty = all lots)"
          value={lots}
          onChange={(e) => (setLots(e.target.value), setEdited(null))}
        />
        <select value={severity} onChange={(e) => (setSeverity(e.target.value), setEdited(null))}>
          {['class_i', 'class_ii', 'class_iii', 'high', 'unknown'].map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
      </div>
      <textarea
        rows={12}
        style={{ width: '100%', fontFamily: 'monospace', marginTop: 8 }}
        value={text}
        onChange={(e) => setEdited(e.target.value)}
      />
      <div className="row">
        <button
          className="primary"
          onClick={async () => {
            try {
              const r = await api<{ run_id: string }>('POST', '/v1/admin/test/simulate', {
                recall: JSON.parse(text),
              });
              setMsg({
                ok: true,
                text: `Queued run ${r.run_id.slice(0, 8)}. Watch it on Sources and runs; the alert should reach the phone within seconds.`,
              });
              setEdited(null);
            } catch (e) {
              setMsg({ ok: false, text: errorText(e) });
            }
          }}
        >
          Publish simulated recall
        </button>
        {edited && <button onClick={() => setEdited(null)}>Reset JSON</button>}
        {msg && <span className={msg.ok ? 'ok' : 'error'}>{msg.text}</span>}
      </div>
    </div>
  );
}

function Replay() {
  const [q, setQ] = useState('');
  const { data, error } = useApi<{ data: Raw[] }>(
    `/v1/admin/raw-records${q ? `?q=${encodeURIComponent(q)}` : ''}`,
  );
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <div className="card">
      <h3 style={{ marginTop: 0 }}>Replay a real recall</h3>
      <p className="muted">
        Processes a record already received from a real source again, as a test recall: add the product to
        your test account first, then replay it. Real users are never alerted.
      </p>
      <input
        style={{ maxWidth: 320 }}
        placeholder="Search recall number or text"
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />
      {error && <p className="error">{error}</p>}
      {msg && <p className="muted">{msg}</p>}
      <table>
        <thead>
          <tr>
            <th>Received</th>
            <th>Source</th>
            <th>Record</th>
            <th>Preview</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {data?.data.map((r) => (
            <tr key={r.id}>
              <td>{when(r.received_at)}</td>
              <td>{r.source_key}</td>
              <td>{r.source_record_id}</td>
              <td
                className="muted"
                style={{ maxWidth: 420, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
              >
                {r.preview}
              </td>
              <td>
                <button
                  onClick={async () => {
                    try {
                      await api('POST', '/v1/admin/test/replay', { raw_record_id: r.id });
                      setMsg(`Replay of ${r.source_record_id} queued.`);
                    } catch (e) {
                      setMsg(errorText(e));
                    }
                  }}
                >
                  Replay
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {data?.data.length === 0 && (
        <p className="muted">No real records yet: enable a source and press Run now on Sources and runs.</p>
      )}
    </div>
  );
}

function Clock() {
  const { data, error, reload } = useApi<{ data: Household[] }>('/v1/admin/test/households');
  const [days, setDays] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<string | null>(null);
  const move = async (h: Household, offset: number) => {
    try {
      await api('POST', '/v1/admin/test/clock', { household_id: h.id, offset_days: offset });
      setMsg(
        `${h.name}: clock ${offset ? `moved ${offset} days ahead` : 'reset'}; due reminders are being sent.`,
      );
      void reload();
    } catch (e) {
      setMsg(errorText(e));
    }
  };
  return (
    <div className="card">
      <h3 style={{ marginTop: 0 }}>Clock override</h3>
      <p className="muted">
        Moves one test household’s “today” so expiry reminders that would come in a few days arrive now.
      </p>
      {error && <p className="error">{error}</p>}
      {msg && <p className="muted">{msg}</p>}
      <table>
        <thead>
          <tr>
            <th>Household</th>
            <th>Members</th>
            <th>Items</th>
            <th>Push devices</th>
            <th>Its today</th>
            <th>Offset</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {data?.data.map((h) => (
            <tr key={h.id}>
              <td>{h.name}</td>
              <td>{(h.members ?? []).map((m) => m.email).join(', ')}</td>
              <td>{h.items}</td>
              <td>{h.push_devices}</td>
              <td>{h.household_today}</td>
              <td>{h.clock_offset_days ? `+${h.clock_offset_days} days` : 'none'}</td>
              <td className="row">
                <input
                  style={{ width: 70 }}
                  type="number"
                  placeholder="days"
                  value={days[h.id] ?? ''}
                  onChange={(e) => setDays({ ...days, [h.id]: e.target.value })}
                />
                <button onClick={() => void move(h, Number(days[h.id] || 0))}>Move</button>
                {h.clock_offset_days !== 0 && <button onClick={() => void move(h, 0)}>Reset</button>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ChannelTest() {
  const [user, setUser] = useState('me@example.test');
  const [channels, setChannels] = useState<string[]>(['inapp', 'push', 'email']);
  const [rows, setRows] = useState<{ channel: string; status: string; error: string | null }[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  return (
    <div className="card">
      <h3 style={{ marginTop: 0 }}>Channel test</h3>
      <div className="row">
        <input value={user} onChange={(e) => setUser(e.target.value)} placeholder="Test account email" />
        {['inapp', 'push', 'email', 'sms'].map((c) => (
          <label key={c}>
            <input
              type="checkbox"
              checked={channels.includes(c)}
              onChange={(e) =>
                setChannels(e.target.checked ? [...channels, c] : channels.filter((x) => x !== c))
              }
            />{' '}
            {c}
          </label>
        ))}
        <button
          className="primary"
          onClick={async () => {
            try {
              setErr(null);
              setRows(
                (await api<{ data: typeof rows }>('POST', '/v1/admin/test/channel', { user, channels })).data,
              );
            } catch (e) {
              setErr(errorText(e));
            }
          }}
        >
          Send test
        </button>
        <button
          onClick={async () => {
            try {
              await api('POST', '/v1/admin/test/expiry-run', {});
              setErr('Expiry job queued for all households.');
            } catch (e) {
              setErr(errorText(e));
            }
          }}
        >
          Run expiry job now
        </button>
      </div>
      {err && <p className="muted">{err}</p>}
      {rows && (
        <p>
          {rows.map((r) => (
            <span key={r.channel} className="pill">
              {r.channel}: {r.status}
              {r.error ? ` (${r.error})` : ''}
            </span>
          ))}{' '}
          <Link href="/deliveries">Follow on Deliveries</Link>
        </p>
      )}
    </div>
  );
}

export default function TestTools() {
  return (
    <>
      <h2>Test tools</h2>
      <Simulate />
      <ChannelTest />
      <Clock />
      <Replay />
    </>
  );
}
