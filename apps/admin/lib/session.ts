'use client';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '';
export const ALLOW_DEV_TOKEN = process.env.NEXT_PUBLIC_ALLOW_DEV_TOKEN === 'true';
const DEV_TOKEN_KEY = 'mera.admin.devToken';

let client: SupabaseClient | null = null;
export function supabase(): SupabaseClient | null {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) return null;
  client ??= createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: true, autoRefreshToken: true },
  });
  return client;
}

export async function getAccessToken(): Promise<string | null> {
  const sb = supabase();
  if (sb) {
    const { data } = await sb.auth.getSession();
    if (data.session) return data.session.access_token;
  }
  if (ALLOW_DEV_TOKEN && typeof window !== 'undefined') return window.localStorage.getItem(DEV_TOKEN_KEY);
  return null;
}

export function setDevToken(token: string | null) {
  if (token) window.localStorage.setItem(DEV_TOKEN_KEY, token.trim());
  else window.localStorage.removeItem(DEV_TOKEN_KEY);
}

export async function signOut() {
  setDevToken(null);
  await supabase()?.auth.signOut();
}
