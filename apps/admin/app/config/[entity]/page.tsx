'use client';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, ApiError, ENTITY_LABELS, ENTITY_TEMPLATES, rowId } from '@/lib/api';

type Row = Record<string, unknown>;

const show = (v: unknown) =>
  v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
const HIDDEN = new Set(['created_at', 'updated_at']);

/**
 * Generic configuration editor: list rows, create a row, edit a row (JSON), and deactivate.
 * The API validates every change and records it in the audit log.
 */
export default function ConfigEntityPage() {
  const { entity } = useParams<{ entity: string }>();
  const [rows, setRows] = useState<Row[]>([]);
  const [filter, setFilter] = useState('');
  const [editing, setEditing] = useState<{ id: string | null; text: string } | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await api<{ data: Row[] }>('GET', `/v1/admin/config/${entity}?limit=1000`);
    setRows(res.data);
  }, [entity]);

  useEffect(() => {
    load().catch((e) => setMessage({ ok: false, text: String(e) }));
  }, [load]);

  const columns = useMemo(() => {
    const keys = new Set<string>();
    rows.slice(0, 50).forEach((r) => Object.keys(r).forEach((k) => !HIDDEN.has(k) && keys.add(k)));
    return [...keys];
  }, [rows]);

  const visible = rows.filter(
    (r) => !filter || JSON.stringify(r).toLowerCase().includes(filter.toLowerCase()),
  );

  const save = async () => {
    if (!editing) return;
    setBusy(true);
    setMessage(null);
    try {
      const body = JSON.parse(editing.text);
      if (editing.id === null) await api('POST', `/v1/admin/config/${entity}`, body);
      else await api('PATCH', `/v1/admin/config/${entity}/${encodeURIComponent(editing.id)}`, body);
      setMessage({ ok: true, text: 'Saved. The app will pick this up on its next configuration check.' });
      setEditing(null);
      await load();
    } catch (e) {
      const text =
        e instanceof ApiError
          ? `${e.message}${e.details ? `\n${JSON.stringify(e.details, null, 2)}` : ''}`
          : String(e);
      setMessage({ ok: false, text });
    } finally {
      setBusy(false);
    }
  };

  const toggleActive = async (row: Row) => {
    setMessage(null);
    try {
      await api('PATCH', `/v1/admin/config/${entity}/${encodeURIComponent(rowId(entity, row))}`, {
        is_active: !row.is_active,
      });
      await load();
    } catch (e) {
      setMessage({ ok: false, text: String(e) });
    }
  };

  const editable = (row: Row) => {
    const copy: Row = {};
    for (const [k, v] of Object.entries(row)) if (!HIDDEN.has(k) && k !== 'id') copy[k] = v;
    return copy;
  };

  return (
    <>
      <h2>{ENTITY_LABELS[entity] ?? entity}</h2>
      <div className="row" style={{ marginBottom: 12 }}>
        <input
          style={{ maxWidth: 320 }}
          placeholder="Filter…"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          aria-label="Filter rows"
        />
        <button
          className="primary"
          onClick={() =>
            setEditing({ id: null, text: JSON.stringify(ENTITY_TEMPLATES[entity] ?? {}, null, 2) })
          }
        >
          New row
        </button>
        <span className="muted">
          {visible.length} of {rows.length} rows
        </span>
      </div>
      {message && <p className={message.ok ? 'ok' : 'error'}>{message.text}</p>}
      {editing && (
        <div className="card">
          <h3 style={{ marginTop: 0 }}>{editing.id === null ? 'New row' : `Edit ${editing.id}`}</h3>
          <p className="muted">
            {editing.id === null
              ? 'Fill in the JSON and save.'
              : 'Change the values you want; keys and data types cannot change after creation (the API will say which).'}
          </p>
          <textarea
            value={editing.text}
            onChange={(e) => setEditing({ ...editing, text: e.target.value })}
            aria-label="Row JSON"
          />
          <div className="row">
            <button className="primary" disabled={busy} onClick={save}>
              Save
            </button>
            <button onClick={() => setEditing(null)}>Cancel</button>
          </div>
        </div>
      )}
      <div style={{ overflowX: 'auto' }}>
        <table>
          <thead>
            <tr>
              <th />
              {columns.map((c) => (
                <th key={c}>{c}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visible.map((r) => (
              <tr key={rowId(entity, r)} className={r.is_active === false ? 'inactive' : undefined}>
                <td className="row" style={{ whiteSpace: 'nowrap' }}>
                  <button
                    onClick={() =>
                      setEditing({ id: rowId(entity, r), text: JSON.stringify(editable(r), null, 2) })
                    }
                  >
                    Edit
                  </button>
                  {'is_active' in r && (
                    <button onClick={() => toggleActive(r)}>{r.is_active ? 'Deactivate' : 'Activate'}</button>
                  )}
                </td>
                {columns.map((c) => (
                  <td key={c} title={show(r[c])}>
                    {show(r[c])}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
