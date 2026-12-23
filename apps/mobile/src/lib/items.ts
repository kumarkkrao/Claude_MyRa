import { useCallback, useEffect, useState } from 'react';
import { api } from './api';

export interface Match {
  id: string;
  recall_id: string;
  level: 'exact' | 'likely' | 'possible' | 'not_affected' | 'community';
  score: number;
  matched_fields: string[];
  reason: string;
  status: 'new' | 'confirmed' | 'dismissed' | 'resolved';
  recall_title: string;
  recall_hazard: string | null;
  recall_remedy: string | null;
  official_url: string | null;
  source_name: string;
  published_at: string | null;
}

export interface Item {
  id: string;
  household_id: string;
  category_id: string;
  category_key: string;
  status: 'active' | 'used' | 'discarded';
  lot: string | null;
  expiry_date: string | null;
  best_before_date: string | null;
  expiry_estimated: boolean;
  version: number;
  product: { id: string; brand: string | null; name: string; identifiers: { type: string; value: string }[] };
  created_at?: string;
  country?: string;
  top_match: { level: string; score: number; recall_title: string; match_id: string } | null;
  next_reminder_on: string | null;
}

export interface ItemDetail extends Item {
  values: Record<string, unknown>;
  matches: Match[];
  reminders: {
    date_type: string;
    target_date: string;
    offset_days: number;
    remind_on: string;
    status: string;
  }[];
}

export interface InboxEntry {
  id: string;
  event_type: string;
  title: string | null;
  body: string | null;
  data: Record<string, unknown>;
  queued_at: string;
  read_at: string | null;
}

export const productLabel = (p: { brand: string | null; name: string }) =>
  [p.brand, p.name].filter(Boolean).join(' ');

/** Load an endpoint; `reload` re-fetches (pull to refresh, after a change). */
export function useLoad<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const reload = useCallback(async () => {
    if (!path) return;
    setLoading(true);
    try {
      setData(await api<T>('GET', path));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [path]);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { data, error, loading, reload };
}
