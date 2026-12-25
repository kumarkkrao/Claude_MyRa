import { router } from 'expo-router';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { ActivityIndicator, Platform, View } from 'react-native';
import 'react-native-url-polyfill/auto';
import { setTokenProvider, setUnauthenticatedHandler } from './api';
import { ALLOW_DEV_TOKEN, SUPABASE_ANON_KEY, SUPABASE_URL } from './env';

const DEV_TOKEN_KEY = 'mera.devToken';
/** Read by the website (apps/web/proxy.ts); keep the two names the same. */
const SIGNED_IN_COOKIE = 'mera_signed_in';

const web = Platform.OS === 'web' && typeof window !== 'undefined';
/** "Remember me" off (browser only): the sign-in lasts until the browser is closed. */
const REMEMBER_KEY = 'mera.remember';
const remembers = () => !web || window.localStorage.getItem(REMEMBER_KEY) !== '0';
export function setRemember(on: boolean) {
  if (web) window.localStorage.setItem(REMEMBER_KEY, on ? '1' : '0');
}

/** Where sign-ins are kept: the device (phone, or a remembered browser) or this browser session. */
const sessionStore = {
  async getItem(key: string) {
    if (web) {
      const v = window.sessionStorage.getItem(key);
      if (v !== null) return v;
    }
    return AsyncStorage.getItem(key);
  },
  async setItem(key: string, value: string) {
    if (web && !remembers()) {
      window.sessionStorage.setItem(key, value);
      await AsyncStorage.removeItem(key);
    } else await AsyncStorage.setItem(key, value);
  },
  async removeItem(key: string) {
    if (web) window.sessionStorage.removeItem(key);
    await AsyncStorage.removeItem(key);
  },
};

export const supabase: SupabaseClient | null =
  SUPABASE_URL && SUPABASE_ANON_KEY
    ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
        auth: {
          storage: sessionStore,
          autoRefreshToken: true,
          persistSession: true,
          // In a browser, Google / Microsoft and password-reset links come back with the sign-in in
          // the address; on phones the app hands it over itself (lib/auth.ts).
          detectSessionInUrl: web,
          flowType: 'pkce',
        },
      })
    : null;

interface SessionState {
  ready: boolean;
  signedIn: boolean;
  session: Session | null;
  signInWithDevToken(token: string): Promise<void>;
  /** A sign-in from the local sign-in service (a developer's or tester's PC). */
  signInWithToken(token: string, remember: boolean): Promise<void>;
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
      // Local sign-ins are kept like development tokens (both are tokens from this PC's API).
      if (ALLOW_DEV_TOKEN || !supabase) setDevToken(await sessionStore.getItem(DEV_TOKEN_KEY));
      if (supabase) {
        const { data } = await supabase.auth.getSession();
        setSession(data.session);
        unsub = supabase.auth.onAuthStateChange((_e, s) => setSession(s)).data.subscription.unsubscribe;
      }
      setReady(true);
    })();
    return () => unsub?.();
  }, []);

  // Set during render, not in an effect: screens fetch in their own effects, which run before
  // this provider's, so the first request of a screen opened directly (a push tap) had no token.
  const token = useRef<string | null>(null);
  token.current = session?.access_token ?? devToken;
  useMemo(() => setTokenProvider(async () => token.current), []);

  const signInWithDevToken = useCallback(async (token: string) => {
    setRemember(true);
    await sessionStore.setItem(DEV_TOKEN_KEY, token.trim());
    setDevToken(token.trim());
  }, []);

  const signInWithToken = useCallback(async (token: string, remember: boolean) => {
    setRemember(remember);
    await sessionStore.setItem(DEV_TOKEN_KEY, token);
    setDevToken(token);
  }, []);

  const signOut = useCallback(async () => {
    await sessionStore.removeItem(DEV_TOKEN_KEY);
    setDevToken(null);
    await supabase?.auth.signOut();
  }, []);

  // An expired or refused sign-in: forget it and go back to the sign-in screen.
  useMemo(
    () =>
      setUnauthenticatedHandler(() => {
        void (async () => {
          await sessionStore.removeItem(DEV_TOKEN_KEY);
          setDevToken(null);
          await supabase?.auth.signOut();
          router.replace('/sign-in?expired=1');
        })();
      }),
    [],
  );

  // In a browser, tell the website (same address) whether someone is signed in, so it can open
  // the app at once and show owners their own items on product pages. Only a yes/no marker: the
  // sign-in itself never leaves this app's storage.
  const signedIn = !!session || !!devToken;
  useEffect(() => {
    if (!ready || Platform.OS !== 'web' || typeof document === 'undefined') return;
    document.cookie = signedIn
      ? `${SIGNED_IN_COOKIE}=1; Path=/; ${remembers() ? 'Max-Age=31536000; ' : ''}SameSite=Lax`
      : `${SIGNED_IN_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax`;
  }, [ready, signedIn]);

  const value = useMemo(
    () => ({ ready, session, signedIn, signInWithDevToken, signInWithToken, signOut }),
    [ready, session, signedIn, signInWithDevToken, signInWithToken, signOut],
  );
  // Nothing renders until the saved sign-in is loaded, so no screen asks the API too early.
  return (
    <Ctx.Provider value={value}>
      {ready ? (
        children
      ) : (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <ActivityIndicator accessibilityLabel="Loading" />
        </View>
      )}
    </Ctx.Provider>
  );
}

export function useSession(): SessionState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useSession outside SessionProvider');
  return v;
}
