import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import { Platform } from 'react-native';
import { api } from './api';
import { setRemember, supabase } from './session';

/**
 * Sign-in for the screens, the same on every server: on live servers it is Supabase Auth; on a
 * developer's or tester's PC (no Supabase project) it is the MERA API's local sign-in, which asks
 * which "Google" or "Microsoft" account to use instead of opening the real page.
 */

export type Provider = 'google' | 'microsoft';

export interface AuthConfig {
  mode: 'local' | 'supabase';
  providers: Provider[];
  password_min_length: number;
  remember_me_days: number;
}

interface Issued {
  token: string;
  remember: boolean;
}

let config: Promise<AuthConfig> | null = null;
export function authConfig(): Promise<AuthConfig> {
  config ??= api<AuthConfig>('GET', '/v1/auth/config').catch((e) => {
    config = null;
    // Without the API the app cannot work anyway; this keeps the screen readable.
    if (supabase)
      return {
        mode: 'supabase',
        providers: ['google', 'microsoft'],
        password_min_length: 8,
        remember_me_days: 30,
      } as AuthConfig;
    throw e;
  });
  return config;
}

const web = Platform.OS === 'web';

/** Where links from emails and Google / Microsoft come back to. */
export function returnUrl(path: string) {
  if (web && typeof window !== 'undefined') return `${window.location.origin}/app${path}`;
  return Linking.createURL(path);
}

export type SignInResult = { kind: 'signed_in'; issued?: Issued } | { kind: 'check_email' };

export async function signUp(input: {
  email: string;
  password: string;
  name: string;
  remember: boolean;
}): Promise<SignInResult> {
  const cfg = await authConfig();
  if (cfg.mode === 'local') {
    const r = await api<Issued>('POST', '/v1/auth/local/sign-up', {
      email: input.email.trim(),
      password: input.password,
      display_name: input.name.trim() || undefined,
      remember: input.remember,
    });
    return { kind: 'signed_in', issued: r };
  }
  setRemember(input.remember);
  const { data, error } = await supabase!.auth.signUp({
    email: input.email.trim(),
    password: input.password,
    options: { data: { display_name: input.name.trim() }, emailRedirectTo: returnUrl('/home') },
  });
  if (error) throw error;
  // When the project asks people to confirm their email first, there is no session yet.
  return data.session ? { kind: 'signed_in' } : { kind: 'check_email' };
}

export async function signIn(input: {
  email: string;
  password: string;
  remember: boolean;
}): Promise<SignInResult> {
  const cfg = await authConfig();
  if (cfg.mode === 'local') {
    const r = await api<Issued>('POST', '/v1/auth/local/sign-in', {
      email: input.email.trim(),
      password: input.password,
      remember: input.remember,
      purpose: 'app',
    });
    return { kind: 'signed_in', issued: r };
  }
  setRemember(input.remember);
  const { error } = await supabase!.auth.signInWithPassword({
    email: input.email.trim(),
    password: input.password,
  });
  if (error) throw error;
  return { kind: 'signed_in' };
}

/** Local PC only: the stand-in for the Google / Microsoft account chooser. */
export async function localSocial(input: {
  provider: Provider;
  email: string;
  name: string;
  remember: boolean;
}): Promise<SignInResult> {
  const r = await api<Issued>('POST', '/v1/auth/local/social', {
    provider: input.provider,
    email: input.email.trim(),
    display_name: input.name.trim() || undefined,
    remember: input.remember,
    purpose: 'app',
  });
  return { kind: 'signed_in', issued: r };
}

/** Live servers: the real Google / Microsoft sign-in page (Microsoft is "azure" at Supabase). */
export async function socialSignIn(provider: Provider, remember: boolean): Promise<SignInResult | null> {
  setRemember(remember);
  const redirectTo = returnUrl('/home');
  const { data, error } = await supabase!.auth.signInWithOAuth({
    provider: provider === 'microsoft' ? 'azure' : 'google',
    options: {
      redirectTo,
      skipBrowserRedirect: !web,
      scopes: provider === 'microsoft' ? 'email' : undefined,
    },
  });
  if (error) throw error;
  if (web) return null; // The browser goes to the provider and comes back signed in.
  const res = await WebBrowser.openAuthSessionAsync(data.url, redirectTo);
  if (res.type !== 'success') return null;
  const code = new URL(res.url).searchParams.get('code');
  if (!code) throw new Error('The sign-in did not finish. Please try again.');
  const { error: e } = await supabase!.auth.exchangeCodeForSession(code);
  if (e) throw e;
  return { kind: 'signed_in' };
}

export async function forgotPassword(email: string) {
  const cfg = await authConfig();
  if (cfg.mode === 'local') {
    await api('POST', '/v1/auth/local/forgot', { email: email.trim(), return_to: 'app' });
    return;
  }
  const { error } = await supabase!.auth.resetPasswordForEmail(email.trim(), {
    redirectTo: returnUrl('/reset-password'),
  });
  if (error) throw error;
}

/** Local PC only: the reset email a real service would have sent, so testers can open its link. */
export async function latestLocalEmail(to: string) {
  const r = await api<{ data: { to_email: string; link: string | null; created_at: string }[] }>(
    'GET',
    '/v1/auth/local/emails',
  );
  return r.data.find((e) => e.to_email === to.trim().toLowerCase()) ?? null;
}

/**
 * Sets the new password from the email link: `token` from the local service, or `code` from
 * Supabase (which signs the person in first, as the link proves they own the email).
 */
export async function resetPassword(input: { token?: string; code?: string; password: string }) {
  const cfg = await authConfig();
  if (cfg.mode === 'local') {
    if (!input.token) throw new Error('This link is not complete. Ask for a new one.');
    await api('POST', '/v1/auth/local/reset', { token: input.token, password: input.password });
    return;
  }
  if (input.code) {
    const { error } = await supabase!.auth.exchangeCodeForSession(input.code);
    // On the web the page may already have used the code itself (detectSessionInUrl).
    if (error && !(await supabase!.auth.getSession()).data.session) throw error;
  }
  const { error } = await supabase!.auth.updateUser({ password: input.password });
  if (error) throw error;
}

/** A readable message from any sign-in error. */
export function authError(e: unknown): string {
  if (e && typeof e === 'object' && 'message' in e) return String((e as { message: string }).message);
  return 'Something went wrong. Please try again.';
}
