'use client';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '';
export const ALLOW_DEV_TOKEN = process.env.NEXT_PUBLIC_ALLOW_DEV_TOKEN === 'true';
/** Development tokens and sign-ins from the local sign-in service (a developer's or tester's PC). */
const TOKEN_KEY = 'mera.admin.devToken';
/** "Remember me" off: the sign-in lasts until the browser is closed (sessionStorage). */
const REMEMBER_KEY = 'mera.admin.remember';

const browser = () => typeof window !== 'undefined';
const remembers = () => !browser() || window.localStorage.getItem(REMEMBER_KEY) !== '0';
export function setRemember(on: boolean) {
  if (browser()) window.localStorage.setItem(REMEMBER_KEY, on ? '1' : '0');
}
const store = () => (remembers() ? window.localStorage : window.sessionStorage);

/** Supabase keeps its sign-in where "Remember me" says. */
const supabaseStorage = {
  getItem: (k: string) => window.sessionStorage.getItem(k) ?? window.localStorage.getItem(k),
  setItem: (k: string, v: string) => {
    window.sessionStorage.removeItem(k);
    window.localStorage.removeItem(k);
    store().setItem(k, v);
  },
  removeItem: (k: string) => {
    window.sessionStorage.removeItem(k);
    window.localStorage.removeItem(k);
  },
};

let client: SupabaseClient | null = null;
export function supabase(): SupabaseClient | null {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !browser()) return null;
  client ??= createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, storage: supabaseStorage, flowType: 'pkce' },
  });
  return client;
}

function storedToken(): string | null {
  if (!browser()) return null;
  return window.sessionStorage.getItem(TOKEN_KEY) ?? window.localStorage.getItem(TOKEN_KEY);
}

export async function getAccessToken(): Promise<string | null> {
  const sb = supabase();
  if (sb) {
    const { data } = await sb.auth.getSession();
    if (data.session) return data.session.access_token;
  }
  return storedToken();
}

/** Keeps a token from the local sign-in service, or a pasted development token. */
export function setToken(token: string | null, remember = true) {
  window.sessionStorage.removeItem(TOKEN_KEY);
  window.localStorage.removeItem(TOKEN_KEY);
  if (!token) return;
  setRemember(remember);
  store().setItem(TOKEN_KEY, token.trim());
}

export async function signOut() {
  setToken(null);
  await supabase()?.auth.signOut();
}
