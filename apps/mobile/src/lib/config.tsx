import AsyncStorage from '@react-native-async-storage/async-storage';
import { ConfigBundle, type ConfigBundle as Bundle } from '@mera/config-engine';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import { language } from '../i18n';
import { api } from './api';

const CACHE_KEY = `mera.config.${language}`;

interface ConfigState {
  bundle: Bundle | null;
  error: string | null;
  refresh(force?: boolean): Promise<void>;
}
const Ctx = createContext<ConfigState | null>(null);

/**
 * The app builds its forms, validation and feature checks from the configuration bundle.
 * It caches the bundle on the device, checks the version on launch and when returning to the
 * foreground, and downloads a new bundle only when the version changed.
 */
export function ConfigProvider({ children, country = 'US' }: { children: ReactNode; country?: string }) {
  const [bundle, setBundle] = useState<Bundle | null>(null);
  const [error, setError] = useState<string | null>(null);
  const current = useRef<Bundle | null>(null);

  const refresh = useCallback(
    async (force = false) => {
      try {
        const { version } = await api<{ version: number }>('GET', '/v1/config/version');
        if (!force && current.current?.version === version) return;
        const raw = await api<unknown>('GET', `/v1/config/bundle?country=${country}&lang=${language}`);
        const parsed = ConfigBundle.parse(raw);
        current.current = parsed;
        setBundle(parsed);
        setError(null);
        await AsyncStorage.setItem(CACHE_KEY, JSON.stringify(parsed));
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    },
    [country],
  );

  useEffect(() => {
    (async () => {
      const cached = await AsyncStorage.getItem(CACHE_KEY);
      if (cached) {
        const parsed = ConfigBundle.safeParse(JSON.parse(cached));
        if (parsed.success) {
          current.current = parsed.data;
          setBundle(parsed.data);
        }
      }
      await refresh();
    })();
    const sub = AppState.addEventListener('change', (s) => s === 'active' && void refresh());
    return () => sub.remove();
  }, [refresh]);

  return <Ctx.Provider value={{ bundle, error, refresh }}>{children}</Ctx.Provider>;
}

export function useConfig(): ConfigState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useConfig outside ConfigProvider');
  return v;
}
