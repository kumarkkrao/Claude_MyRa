import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import 'react-native-url-polyfill/auto';
import { setTokenProvider } from './api';
import { ALLOW_DEV_TOKEN, SUPABASE_ANON_KEY, SUPABASE_URL } from './env';

const DEV_TOKEN_KEY = 'mera.devToken';

export const supabase: SupabaseClient | null =
  SUPABASE_URL && SUPABASE_ANON_KEY
    ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
        auth: {
          storage: AsyncStorage,
          autoRefreshToken: true,
          persistSession: true,
          detectSessionInUrl: false,
        },
      })
    : null;

interface SessionState {
  ready: boolean;
  signedIn: boolean;
  session: Session | null;
  signInWithDevToken(token: string): Promise<void>;
  signOut(): Promise<void>;
}

const Ctx = createContext<SessionState | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [session, setSession] = useState<Session | null>(null);
  const [devToken, setDevToken] = useState<string | null>(null);

  useEffect(() => {
    let unsub: (() => void) | undefined;
    (async () => {
      if (ALLOW_DEV_TOKEN) setDevToken(await AsyncStorage.getItem(DEV_TOKEN_KEY));
      if (supabase) {
        const { data } = await supabase.auth.getSession();
        setSession(data.session);
        unsub = supabase.auth.onAuthStateChange((_e, s) => setSession(s)).data.subscription.unsubscribe;
      }
      setReady(true);
    })();
    return () => unsub?.();
  }, []);

  useEffect(() => {
    setTokenProvider(async () => session?.access_token ?? devToken);
  }, [session, devToken]);

  const signInWithDevToken = useCallback(async (token: string) => {
    await AsyncStorage.setItem(DEV_TOKEN_KEY, token.trim());
    setDevToken(token.trim());
  }, []);

  const signOut = useCallback(async () => {
    await AsyncStorage.removeItem(DEV_TOKEN_KEY);
    setDevToken(null);
    await supabase?.auth.signOut();
  }, []);

  const value = useMemo(
    () => ({ ready, session, signedIn: !!session || !!devToken, signInWithDevToken, signOut }),
    [ready, session, devToken, signInWithDevToken, signOut],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession(): SessionState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useSession outside SessionProvider');
  return v;
}
