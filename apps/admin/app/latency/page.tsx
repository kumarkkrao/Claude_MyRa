'use client';
import { useState } from 'react';
import { secs, useApi, when } from '@/lib/useApi';

interface Stat {
  count: number;
  p50: number | null;
  p95: number | null;
  max: number | null;
}
interface Report {
  hours: number;
  targets: { item_to_inapp: number; run_to_push: number };
  run_to_push: Stat;
  run_to_inapp: Stat;
  item_to_inapp: Stat;
  push_delivery: Stat;
  runs: {
    id: string;
    source_key: string;
    trigger: string;
    status: string;
    run_at: string;
    run_seconds: number | null;
    new_count: number | null;
    matched_count: number | null;
    notified_count: number | null;
    slowest_push_seconds: number | null;
  }[];
}

function Row({ label, s, target }: { label: string; s: Stat; target?: number }) {
  const pass = target == null || s.max == null ? null : s.max <= target;
  return (
    <tr>
      <td>{label}</td>
      <td>{s.count}</td>
      <td>{secs(s.p50)}</td>
      <td>{secs(s.p95)}</td>
      <td>{secs(s.max)}</td>
      <td>
        {target ? (
          <>
            {secs(target)}{' '}
            {pass != null && <span className={pass ? 'ok' : 'error'}>{pass ? 'met' : 'missed'}</span>}
          </>
        ) : (
          ''
        )}
      </td>
    </tr>
  );
}

export default function LatencyPage() {
  const [hours, setHours] = useState(24);
  const { data, error } = useApi<Report>(`/v1/admin/latency?hours=${hours}`, 10_000);
  return (
    <>
      <h2>Latency</h2>
      <div className="row" style={{ marginBottom: 12 }}>
        <span>Last</span>
        <select value={hours} onChange={(e) => setHours(Number(e.target.value))}>
          {[1, 6, 24, 168].map((h) => (
            <option key={h} value={h}>
              {h === 168 ? '7 days' : `${h} h`}
            </option>
          ))}
        </select>
      </div>
      {error && <p className="error">{error}</p>}
      {data && (
        <>
          <table>
            <thead>
              <tr>
                <th>Measure</th>
                <th>Count</th>
                <th>Median</th>
                <th>95%</th>
                <th>Slowest</th>
                <th>Target</th>
              </tr>
            </thead>
            <tbody>
              <Row
                label="Item saved → in-app alert (add from a recall page)"
                s={data.item_to_inapp}
                target={data.targets.item_to_inapp}
              />
              <Row
                label="Run requested or scheduled → push sent"
                s={data.run_to_push}
                target={data.targets.run_to_push}
              />
              <Row label="Run requested or scheduled → in-app alert" s={data.run_to_inapp} />
              <Row label="Push sent → delivered (device receipt)" s={data.push_delivery} />
            </tbody>
          </table>
          <h3>Runs</h3>
          <table>
            <thead>
              <tr>
                <th>Run at</th>
                <th>Source</th>
                <th>Trigger</th>
                <th>Status</th>
                <th>Run took</th>
                <th>New</th>
                <th>Matched</th>
                <th>Alerted</th>
                <th>Slowest push</th>
              </tr>
            </thead>
            <tbody>
              {data.runs.map((r) => (
                <tr key={r.id}>
                  <td>{when(r.run_at)}</td>
                  <td>{r.source_key}</td>
                  <td>{r.trigger}</td>
                  <td>{r.status}</td>
                  <td>{secs(r.run_seconds)}</td>
                  <td>{r.new_count ?? ''}</td>
                  <td>{r.matched_count ?? ''}</td>
                  <td>{r.notified_count ?? ''}</td>
                  <td>{secs(r.slowest_push_seconds)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </>
  );
}
