'use client';
import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from './api';

/** GET a console endpoint, with reload and optional auto-refresh (ms). */
export function useApi<T>(path: string | null, refreshMs?: number) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    if (!path) return;
    try {
      setData(await api<T>('GET', path));
      setError(null);
    } catch (e) {
      setError(errorText(e));
    }
  }, [path]);
  useEffect(() => {
    void load();
    if (!refreshMs) return;
    const t = setInterval(() => void load(), refreshMs);
    return () => clearInterval(t);
  }, [load, refreshMs]);
  return { data, error, reload: load };
}

export function errorText(e: unknown): string {
  if (e instanceof ApiError) {
    const d = e.details as { fieldErrors?: Record<string, string[]>; formErrors?: string[] } | undefined;
    const fields = d?.fieldErrors
      ? Object.entries(d.fieldErrors).map(([k, v]) => `${k}: ${v.join(', ')}`)
      : [];
    return [e.message, ...(d?.formErrors ?? []), ...fields].join(' · ');
  }
  return String(e);
}

export const when = (s: string | null | undefined) => (s ? new Date(s).toLocaleString() : '—');
export const secs = (n: number | null | undefined) =>
  n == null ? '—' : n < 120 ? `${n.toFixed(1)} s` : `${(n / 60).toFixed(1)} min`;
