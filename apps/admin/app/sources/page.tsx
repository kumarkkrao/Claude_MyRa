'use client';
import { useState } from 'react';
import { api } from '@/lib/api';
import { errorText, secs, useApi, when } from '@/lib/useApi';

interface Source {
  id: string;
  key: string;
  name: string;
  adapter_key: string;
  config: { history_from?: string; history_days?: number };
  is_enabled: boolean;
  is_test: boolean;
  schedule_cron: string | null;
  last_success_at: string | null;
  consecutive_errors: number;
  recall_count: number;
  last_run: { status: string; error: string | null; created_at: string } | null;
}
interface Run {
  id: string;
  source_key: string;
  trigger: string;
  status: string;
  error: string | null;
  created_at: string;
  seconds: number | null;
  fetched_count: number | null;
  new_count: number | null;
  updated_count: number | null;
  matched_count: number | null;
  notified_count: number | null;
  backfill: boolean;
  until: string | null;
}

export default function SourcesPage() {
  const sources = useApi<{ data: Source[] }>('/v1/admin/sources', 5000);
  const runs = useApi<{ data: Run[] }>('/v1/admin/runs', 3000);
  const worker = useApi<{
    due: number;
    running: number;
    failed_24h: number;
    last_completed_at: string | null;
    delivery: { queued: number } | null;
  }>('/v1/admin/worker', 3000);
  const [msg, setMsg] = useState<string | null>(null);
  const runNow = async (key: string) => {
    try {
      await api('POST', `/v1/admin/sources/${key}/run`, {});
      setMsg(`${key}: run queued. The worker picks it up within a few seconds.`);
      void runs.reload();
    } catch (e) {
      setMsg(errorText(e));
    }
  };
  const loadHistory = async (src: Source) => {
    const def =
      src.config.history_from ??
      new Date(Date.now() - (src.config.history_days ?? 0) * 86_400_000).toISOString().slice(0, 10);
    const from = window.prompt(
      `Load every ${src.name} recall published since (YYYY-MM-DD). It runs in the background, newest first; ` +
        'old recalls appear on matching items but only alert on an exact match.',
      def,
    );
    if (!from) return;
    try {
      await api('POST', `/v1/admin/sources/${src.key}/backfill`, { from });
      setMsg(`${src.key}: loading history since ${from}. Watch "Recent runs" (one run per window).`);
      void runs.reload();
    } catch (e) {
      setMsg(errorText(e));
    }
  };
  const w = worker.data;
  const stale =
    w && w.due > 0 && (!w.last_completed_at || Date.now() - Date.parse(w.last_completed_at) > 30_000);
  return (
    <>
      <h2>Sources and runs</h2>
      <div className="card">
        {w && (
          <p style={{ margin: 0 }}>
            Worker queue: <b>{w.due}</b> due · <b>{w.running}</b> running · <b>{w.failed_24h}</b> failed today
            · <b>{w.delivery?.queued ?? 0}</b> deliveries queued · last finished {when(w.last_completed_at)}
            {stale && <span className="error"> · Work is waiting: is the worker window running?</span>}
          </p>
        )}
      </div>
      {msg && <p className="muted">{msg}</p>}
      {sources.error && <p className="error">{sources.error}</p>}
      <table>
        <thead>
          <tr>
            <th>Source</th>
            <th>Enabled</th>
            <th>Schedule</th>
            <th>Last success</th>
            <th>Errors in a row</th>
            <th>Recalls</th>
            <th>Last run</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {sources.data?.data.map((s) => (
            <tr key={s.id}>
              <td>
                {s.name}
                <div className="muted">
                  {s.key} · {s.adapter_key}
                </div>
              </td>
              <td>{s.is_enabled ? <span className="ok">yes</span> : 'no'}</td>
              <td>
                <code>{s.schedule_cron ?? 'default'}</code>
              </td>
              <td>{when(s.last_success_at)}</td>
              <td className={s.consecutive_errors ? 'error' : undefined}>{s.consecutive_errors}</td>
              <td>{s.recall_count}</td>
              <td>
                {s.last_run ? (
                  <>
                    {s.last_run.status}
                    {s.last_run.error && <div className="error">{s.last_run.error}</div>}
                  </>
                ) : (
                  '—'
                )}
              </td>
              <td>
                {!s.is_test && <button onClick={() => void runNow(s.key)}>Run now</button>}{' '}
                {!s.is_test && (s.config.history_from || s.config.history_days) && (
                  <button onClick={() => void loadHistory(s)}>Load history</button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted">
        Enable a source and set its schedule under Configuration → Recall sources (for example{' '}
        <code>* * * * *</code> for every minute while testing). The default schedule is the app setting{' '}
        <code>recall.run.cron</code>.
      </p>
      <h3>Recent runs</h3>
      <table>
        <thead>
          <tr>
            <th>Requested</th>
            <th>Source</th>
            <th>Trigger</th>
            <th>Status</th>
            <th>Took</th>
            <th>Fetched</th>
            <th>New</th>
            <th>Changed</th>
            <th>Matched</th>
            <th>Alerted</th>
          </tr>
        </thead>
        <tbody>
          {runs.data?.data.map((r) => (
            <tr key={r.id}>
              <td>{when(r.created_at)}</td>
              <td>{r.source_key}</td>
              <td>
                {r.backfill ? 'history' : r.trigger}
                {r.until && <div className="muted">to {r.until.slice(0, 10)}</div>}
              </td>
              <td>
                {r.status}
                {r.error && <div className="error">{r.error}</div>}
              </td>
              <td>{secs(r.seconds)}</td>
              <td>{r.fetched_count ?? ''}</td>
              <td>{r.new_count ?? ''}</td>
              <td>{r.updated_count ?? ''}</td>
              <td>{r.matched_count ?? ''}</td>
              <td>{r.notified_count ?? ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
