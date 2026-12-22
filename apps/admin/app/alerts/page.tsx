'use client';
import { api } from '@/lib/api';
import { useApi, when } from '@/lib/useApi';

interface Alert {
  id: string;
  kind: string;
  severity: string;
  message: string;
  at: string;
  acknowledged_at: string | null;
}

export default function AlertsPage() {
  const { data, error, reload } = useApi<{ data: Alert[] }>('/v1/admin/alerts', 10_000);
  return (
    <>
      <h2>Admin alerts</h2>
      <p className="muted">Raised when a source fails or goes quiet for longer than expected.</p>
      {error && <p className="error">{error}</p>}
      <table>
        <thead>
          <tr>
            <th>When</th>
            <th>Severity</th>
            <th>Kind</th>
            <th>Message</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {data?.data.map((a) => (
            <tr key={a.id} className={a.acknowledged_at ? 'inactive' : undefined}>
              <td>{when(a.at)}</td>
              <td className={a.severity === 'critical' ? 'error' : undefined}>{a.severity}</td>
              <td>{a.kind}</td>
              <td>{a.message}</td>
              <td>
                {a.acknowledged_at ? (
                  <span className="muted">acknowledged {when(a.acknowledged_at)}</span>
                ) : (
                  <button
                    onClick={async () => {
                      await api('POST', `/v1/admin/alerts/${a.id}/ack`);
                      void reload();
                    }}
                  >
                    Acknowledge
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {data?.data.length === 0 && <p className="muted">No alerts.</p>}
    </>
  );
}
