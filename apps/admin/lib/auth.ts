'use client';
import { api } from './api';
import { setRemember, setToken, supabase } from './session';

/**
 * Console sign-in: Supabase Auth on live servers; on a developer's or tester's PC (no Supabase
 * project) the MERA API's local sign-in, with the same steps: password, Google / Microsoft, the
 * staff code step, forgot password.
 */

export type Provider = 'google' | 'microsoft';
export interface AuthConfig {
  mode: 'local' | 'supabase';
  providers: Provider[];
  password_min_length: number;
}
export interface TwoStep {
  challenge: string;
  remember: boolean;
  test_code?: string;
}
type Answer = { token: string; remember: boolean } | { two_step: TwoStep };

let config: Promise<AuthConfig> | null = null;
export function authConfig() {
  config ??= api<AuthConfig>('GET', '/v1/auth/config').catch((e) => {
    config = null;
    throw e;
  });
  return config;
}

/** Signed in (true), or the staff code step to show. */
function settle(a: Answer): true | TwoStep {
  if ('two_step' in a) return a.two_step;
  setToken(a.token, a.remember);
  return true;
}

export async function signIn(email: string, password: string, remember: boolean): Promise<true | TwoStep> {
  if ((await authConfig()).mode === 'local')
    return settle(
      await api<Answer>('POST', '/v1/auth/local/sign-in', { email, password, remember, purpose: 'console' }),
    );
  setRemember(remember);
  const { error } = await supabase()!.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return true; // The gate then asks for the authenticator code if the account has one.
}

export async function finishTwoStep(step: TwoStep, code: string) {
  settle(
    await api<Answer>('POST', '/v1/auth/local/two-step', {
      challenge: step.challenge,
      code,
      remember: step.remember,
    }),
  );
}

export async function localSocial(provider: Provider, email: string, name: string, remember: boolean) {
  return settle(
    await api<Answer>('POST', '/v1/auth/local/social', {
      provider,
      email,
      display_name: name || undefined,
      remember,
      purpose: 'console',
    }),
  );
}

/** Live servers: the real Google / Microsoft page, coming back to the console signed in. */
export async function socialSignIn(provider: Provider, remember: boolean) {
  setRemember(remember);
  const { error } = await supabase()!.auth.signInWithOAuth({
    provider: provider === 'microsoft' ? 'azure' : 'google',
    options: { redirectTo: window.location.origin, scopes: provider === 'microsoft' ? 'email' : undefined },
  });
  if (error) throw error;
}

export async function forgotPassword(email: string) {
  if ((await authConfig()).mode === 'local')
    return void (await api('POST', '/v1/auth/local/forgot', { email, return_to: 'console' }));
  const { error } = await supabase()!.auth.resetPasswordForEmail(email, {
    redirectTo: `${window.location.origin}/reset-password`,
  });
  if (error) throw error;
}

export async function latestLocalEmail(to: string) {
  const r = await api<{ data: { to_email: string; link: string | null }[] }>('GET', '/v1/auth/local/emails');
  return r.data.find((e) => e.to_email === to.trim().toLowerCase()) ?? null;
}

export async function resetPassword(input: {
  token?: string | null;
  code?: string | null;
  password: string;
}) {
  if ((await authConfig()).mode === 'local') {
    if (!input.token) throw new Error('This link is not complete. Ask for a new one.');
    return void (await api('POST', '/v1/auth/local/reset', { token: input.token, password: input.password }));
  }
  const sb = supabase()!;
  if (input.code) {
    const { error } = await sb.auth.exchangeCodeForSession(input.code);
    if (error && !(await sb.auth.getSession()).data.session) throw error;
  }
  const { error } = await sb.auth.updateUser({ password: input.password });
  if (error) throw error;
}

export const message = (e: unknown) =>
  e && typeof e === 'object' && 'message' in e ? String((e as { message: unknown }).message) : String(e);
