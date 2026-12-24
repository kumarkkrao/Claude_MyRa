import { useCallback, useEffect, useState } from 'react';
import { api } from './api';

export interface Me {
  user: {
    id: string;
    email: string | null;
    display_name: string | null;
    is_test: boolean;
    country: string;
    language: string;
    time_zone: string;
  };
  households: { id: string; name: string; role: string; plan_key: string }[];
  staff_roles: string[];
}
export interface Entitlements {
  plan_key: string;
  trial_all_features: boolean;
  usage: { active_items: number };
  features: Record<string, { allowed: boolean; reason: string; limit?: number | null; viaTrial: boolean }>;
}

export function useMe() {
  const [me, setMe] = useState<Me | null>(null);
  const [ent, setEnt] = useState<Entitlements | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(
    () =>
      Promise.all([api<Me>('GET', '/v1/me'), api<Entitlements>('GET', '/v1/me/entitlements')]).then(
        ([m, e]) => {
          setMe(m);
          setEnt(e);
          setError(null);
        },
        (e) => setError(e instanceof Error ? e.message : String(e)),
      ),
    [],
  );
  useEffect(() => {
    void reload();
  }, [reload]);
  return { me, ent, error, reload };
}
