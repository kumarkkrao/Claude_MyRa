'use client';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';

export default function Overview() {
  const [health, setHealth] = useState<{ ok: boolean; env: string; config_version: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<{ ok: boolean; env: string; config_version: number }>('GET', '/v1/health').then(setHealth, (e) =>
      setError(String(e)),
    );
  }, []);
  return (
    <>
      <h2>Overview</h2>
      <div className="card">
        {error && <p className="error">{error}</p>}
        {health && (
          <p>
            API <span className="ok">healthy</span> · environment <b>{health.env}</b> · configuration version{' '}
            <b>{health.config_version}</b>
          </p>
        )}
        <p className="muted">
          Every change made in Configuration takes effect without an app release: the app checks the
          configuration version on launch and downloads the new bundle. Rows are never deleted; set{' '}
          <code>is_active</code> to false to retire a field or value.
        </p>
      </div>
    </>
  );
}
