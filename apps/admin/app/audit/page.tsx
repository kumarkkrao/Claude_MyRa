'use client';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';

interface Entry {
  id: string;
  at: string;
  actor_type: string;
  actor_id: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  before: unknown;
  after: unknown;
  trace_id: string | null;
}

function diff(before: unknown, after: unknown): string {
  if (!before || !after || typeof before !== 'object' || typeof after !== 'object') return '';
  const b = before as Record<string, unknown>;
  const a = after as Record<string, unknown>;
  return Object.keys(a)
    .filter((k) => k !== 'updated_at' && JSON.stringify(a[k]) !== JSON.stringify(b[k]))
    .map((k) => `${k}: ${JSON.stringify(b[k])} → ${JSON.stringify(a[k])}`)
    .join('; ');
}

export default function AuditPage() {
  const [rows, setRows] = useState<Entry[]>([]);
  const [entityType, setEntityType] = useState('');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const q = entityType ? `?entity_type=${encodeURIComponent(entityType)}&limit=200` : '?limit=200';
    api<{ data: Entry[] }>('GET', `/v1/admin/audit-log${q}`).then(
      (r) => setRows(r.data),
      (e) => setError(String(e)),
    );
  }, [entityType]);
  return (
    <>
      <h2>Audit log</h2>
      <div className="row" style={{ marginBottom: 12 }}>
        <input
          style={{ maxWidth: 320 }}
          placeholder="Entity type, e.g. category_attribute"
          value={entityType}
          onChange={(e) => setEntityType(e.target.value)}
        />
      </div>
      {error && <p className="error">{error}</p>}
      <table>
        <thead>
          <tr>
            <th>When</th>
            <th>Who</th>
            <th>Action</th>
            <th>Entity</th>
            <th>Change</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td>{new Date(r.at).toLocaleString()}</td>
              <td>
                {r.actor_type}
                {r.actor_id ? ` ${r.actor_id.slice(0, 8)}` : ''}
              </td>
              <td>{r.action}</td>
              <td>
                {r.entity_type} {r.entity_id}
              </td>
              <td title={diff(r.before, r.after)}>
                {r.action === 'update' ? diff(r.before, r.after) : r.action === 'insert' ? 'created' : ''}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
