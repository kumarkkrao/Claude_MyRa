'use client';
import { useState } from 'react';
import { api } from '@/lib/api';
import { errorText, useApi, when } from '@/lib/useApi';

interface Org {
  id: string;
  name: string;
  slug: string;
  status: string;
  require_review_first_n: number;
  brands: number;
  keys: number;
  senders: number;
  submissions: number;
  held: number;
  last_submission_at: string | null;
}
interface Detail {
  id: string;
  name: string;
  slug: string;
  status: 'applied' | 'verified' | 'suspended';
  require_review_first_n: number;
  notes: string | null;
  contact: { name?: string; email?: string; phone?: string };
  brands: { brand: string; approved_at: string | null }[];
  senders: { id: string; email: string; revoked_at: string | null; created_at: string }[];
  keys: {
    id: string;
    client_id: string;
    env: string;
    scopes: string[];
    last_used_at: string | null;
    revoked_at: string | null;
    created_at: string;
  }[];
  sources: { key: string; processing_mode: string; is_enabled: boolean; is_test: boolean }[];
  usage: { channel: string; status: string; n: number; last_at: string }[];
}

/**
 * Manufacturers who post their own recalls. Verify an organisation, approve the brands it may post
 * for and the email addresses it may send from, and give it API keys.
 */
export default function Partners() {
  const list = useApi<{ data: Org[]; email_address: string; email_template: string }>('/v1/admin/partners');
  const [open, setOpen] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [contact, setContact] = useState('');
  const [error, setError] = useState<string | null>(null);
  const add = async () => {
    setError(null);
    try {
      const org = await api<{ id: string }>('POST', '/v1/admin/partners', {
        name,
        contact: contact ? { email: contact } : {},
      });
      setName('');
      setContact('');
      await list.reload();
      setOpen(org.id);
    } catch (e) {
      setError(errorText(e));
    }
  };
  return (
    <>
      <h2>Manufacturer organisations</h2>
      <p className="muted">
        Verified manufacturers post recalls straight to MERA, by API or by email to{' '}
        <code>{list.data?.email_address}</code>. Their recalls count as official and alert matching users at
        once. Each one may post only for the brands approved here; email counts only from approved addresses
        (and must pass the mail server&apos;s DKIM or SPF check).
      </p>
      <div className="row" style={{ marginBottom: 12 }}>
        <input placeholder="Organisation name" value={name} onChange={(e) => setName(e.target.value)} />
        <input
          placeholder="Contact email (optional)"
          value={contact}
          onChange={(e) => setContact(e.target.value)}
        />
        <button disabled={name.trim().length < 2} onClick={() => void add()}>
          Add organisation
        </button>
      </div>
      {(error ?? list.error) && <p className="error">{error ?? list.error}</p>}
      <table>
        <thead>
          <tr>
            <th>Organisation</th>
            <th>Status</th>
            <th>Brands</th>
            <th>Email senders</th>
            <th>Keys</th>
            <th>Submissions</th>
            <th>Held</th>
            <th>Last</th>
          </tr>
        </thead>
        <tbody>
          {list.data?.data.map((o) => (
            <tr key={o.id} onClick={() => setOpen(o.id)} style={{ cursor: 'pointer' }}>
              <td>
                <b>{o.name}</b> <span className="muted">{o.slug}</span>
              </td>
              <td>
                <span
                  className={`pill ${o.status === 'verified' ? 'level-likely' : o.status === 'suspended' ? 'level-exact' : ''}`}
                >
                  {o.status}
                </span>
              </td>
              <td>{o.brands}</td>
              <td>{o.senders}</td>
              <td>{o.keys}</td>
              <td>{o.submissions}</td>
              <td>{o.held || ''}</td>
              <td>{when(o.last_submission_at)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {list.data && !list.data.data.length && <p className="muted">No organisations yet.</p>}
      {open && <OrgDetail id={open} onChange={() => void list.reload()} />}
      {list.data && (
        <details style={{ marginTop: 16 }}>
          <summary>The email template manufacturers are given</summary>
          <pre className="card" style={{ whiteSpace: 'pre-wrap' }}>
            {list.data.email_template}
          </pre>
        </details>
      )}
    </>
  );
}

function OrgDetail({ id, onChange }: { id: string; onChange: () => void }) {
  const d = useApi<Detail>(`/v1/admin/partners/${id}`);
  const [brand, setBrand] = useState('');
  const [sender, setSender] = useState('');
  const [newKey, setNewKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const act = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      await d.reload();
      onChange();
    } catch (e) {
      setError(errorText(e));
    }
  };
  const o = d.data;
  if (!o) return <p className="muted">{d.error ?? 'Loading…'}</p>;
  const source = o.sources.find((s) => !s.is_test);
  return (
    <div className="card" style={{ marginTop: 16 }}>
      <h3>
        {o.name} <span className="pill">{o.status}</span>
      </h3>
      {error && <p className="error">{error}</p>}
      <div className="row">
        {o.status !== 'verified' && (
          <button
            onClick={() => void act(() => api('PATCH', `/v1/admin/partners/${id}`, { status: 'verified' }))}
          >
            Verify organisation
          </button>
        )}
        {o.status === 'verified' && (
          <button
            onClick={() => void act(() => api('PATCH', `/v1/admin/partners/${id}`, { status: 'suspended' }))}
          >
            Suspend (keys and email stop at once)
          </button>
        )}
        <label>
          Hold the first{' '}
          <input
            type="number"
            min={0}
            style={{ width: 60 }}
            defaultValue={o.require_review_first_n}
            onBlur={(e) =>
              Number(e.target.value) !== o.require_review_first_n &&
              void act(() =>
                api('PATCH', `/v1/admin/partners/${id}`, { require_review_first_n: Number(e.target.value) }),
              )
            }
          />{' '}
          recalls for review
        </label>
        <label>
          Processing{' '}
          <select
            value={source?.processing_mode ?? 'immediate'}
            onChange={(e) =>
              void act(() => api('PATCH', `/v1/admin/partners/${id}`, { processing_mode: e.target.value }))
            }
          >
            <option value="immediate">immediate</option>
            <option value="scheduled">with the daily run</option>
          </select>
        </label>
      </div>
      <p className="muted">
        Verify only after checking who they are (for example, a call to a number on their own website).
      </p>

      <h4>Brands they may post recalls for</h4>
      {o.brands.length === 0 && (
        <p className="error">
          No brands approved yet, so every recall from them is refused. Type a brand and click Approve brand.
        </p>
      )}
      <div className="row">
        {o.brands.map((b) => (
          <span key={b.brand} className="pill">
            {b.brand}{' '}
            <a
              href="#"
              onClick={(e) => (
                e.preventDefault(),
                void act(() => api('POST', `/v1/admin/partners/${id}/brands`, { remove: [b.brand] }))
              )}
            >
              ×
            </a>
          </span>
        ))}
        <input
          placeholder="Brand"
          value={brand}
          onChange={(e) => setBrand(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && brand.trim())
              void act(
                async () => (
                  await api('POST', `/v1/admin/partners/${id}/brands`, { add: [brand] }),
                  setBrand('')
                ),
              );
          }}
        />
        <button
          disabled={!brand.trim()}
          onClick={() =>
            void act(
              async () => (
                await api('POST', `/v1/admin/partners/${id}/brands`, { add: [brand] }),
                setBrand('')
              ),
            )
          }
        >
          Approve brand
        </button>
      </div>

      <Members orgId={id} />

      <h4>Email addresses they may send recalls from</h4>
      <table>
        <tbody>
          {o.senders.map((s) => (
            <tr key={s.id}>
              <td>{s.email}</td>
              <td>
                {s.revoked_at ? <span className="muted">stopped {when(s.revoked_at)}</span> : 'approved'}
              </td>
              <td>
                {!s.revoked_at && (
                  <button
                    onClick={() =>
                      void act(() => api('POST', `/v1/admin/partners/${id}/senders/${s.id}/revoke`, {}))
                    }
                  >
                    Stop
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="row">
        <input
          placeholder="recalls@their-company.com"
          value={sender}
          onChange={(e) => setSender(e.target.value)}
        />
        <button
          disabled={!sender.includes('@')}
          onClick={() =>
            void act(
              async () => (
                await api('POST', `/v1/admin/partners/${id}/senders`, { email: sender }),
                setSender('')
              ),
            )
          }
        >
          Approve address
        </button>
      </div>

      <h4>API keys</h4>
      {newKey && (
        <div className="card" style={{ background: '#fff8e1' }}>
          <p>
            <b>
              Copy this key now and send it to them securely. MERA keeps only a hash, so it cannot be shown
              again.
            </b>
          </p>
          <code style={{ wordBreak: 'break-all' }}>{newKey}</code>
          <div>
            <button onClick={() => void navigator.clipboard.writeText(newKey)}>Copy</button>{' '}
            <button onClick={() => setNewKey(null)}>Done</button>
          </div>
        </div>
      )}
      <table>
        <thead>
          <tr>
            <th>Key</th>
            <th>For</th>
            <th>Scopes</th>
            <th>Last used</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {o.keys.map((k) => (
            <tr key={k.id}>
              <td>
                <code>…_{k.client_id}_…</code>
              </td>
              <td>{k.env}</td>
              <td>{k.scopes.join(', ')}</td>
              <td>{when(k.last_used_at)}</td>
              <td>
                {k.revoked_at ? (
                  <span className="muted">revoked</span>
                ) : (
                  <button
                    onClick={() =>
                      void act(() => api('POST', `/v1/admin/partners/${id}/keys/${k.id}/revoke`, {}))
                    }
                  >
                    Revoke
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="row">
        <button
          disabled={o.status !== 'verified'}
          onClick={() =>
            void act(async () =>
              setNewKey(
                (
                  await api<{ api_key: string }>('POST', `/v1/admin/partners/${id}/keys`, {
                    env: 'production',
                  })
                ).api_key,
              ),
            )
          }
        >
          New production key
        </button>
        <button
          onClick={() =>
            void act(async () =>
              setNewKey(
                (await api<{ api_key: string }>('POST', `/v1/admin/partners/${id}/keys`, { env: 'sandbox' }))
                  .api_key,
              ),
            )
          }
        >
          New sandbox key
        </button>
        <span className="muted">Sandbox recalls reach only test accounts.</span>
      </div>

      {o.usage.length > 0 && (
        <>
          <h4>Last 30 days</h4>
          <p>
            {o.usage.map((u) => (
              <span key={u.channel + u.status} className="pill">
                {u.channel} · {u.status}: {u.n}
              </span>
            ))}
          </p>
        </>
      )}
    </div>
  );
}

interface Member {
  id: string;
  email: string;
  role: string;
  created_at: string;
  has_signed_in: boolean;
}

/** People of the organisation who may sign in to the manufacturer portal of this console. */
function Members({ orgId }: { orgId: string }) {
  const m = useApi<{ data: Member[] }>(`/v1/admin/partners/${orgId}/members`);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<'member' | 'admin'>('member');
  const [error, setError] = useState<string | null>(null);
  const act = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      await m.reload();
    } catch (e) {
      setError(errorText(e));
    }
  };
  return (
    <>
      <h4>People who may sign in to the manufacturer portal</h4>
      <p className="muted">
        They sign in on this console&apos;s sign-in page with this email (password, Google or Microsoft) and
        see only Recalls, Coupons and Reviews for this organisation.
      </p>
      {error && <p className="error">{error}</p>}
      <table>
        <tbody>
          {m.data?.data.map((p) => (
            <tr key={p.id}>
              <td>{p.email}</td>
              <td>{p.role}</td>
              <td className="muted">{p.has_signed_in ? 'has signed in' : 'not signed in yet'}</td>
              <td>
                <button
                  onClick={() =>
                    confirm(`Take away ${p.email}'s access?`) &&
                    void act(() => api('POST', `/v1/admin/partners/${orgId}/members/${p.id}/remove`, {}))
                  }
                >
                  Remove
                </button>
              </td>
            </tr>
          ))}
          {m.data?.data.length === 0 && (
            <tr>
              <td className="muted">Nobody yet.</td>
            </tr>
          )}
        </tbody>
      </table>
      <div className="row">
        <input
          placeholder="name@their-company.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <select value={role} onChange={(e) => setRole(e.target.value as 'member' | 'admin')}>
          <option value="member">member</option>
          <option value="admin">admin</option>
        </select>
        <button
          disabled={!email.includes('@')}
          onClick={() =>
            void act(async () => {
              await api('POST', `/v1/admin/partners/${orgId}/members`, { email: email.trim(), role });
              setEmail('');
            })
          }
        >
          Add person
        </button>
      </div>
    </>
  );
}
