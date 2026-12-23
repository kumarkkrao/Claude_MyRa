'use client';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { api, ApiError } from '@/lib/api';
import { ALLOW_DEV_TOKEN, getAccessToken, setDevToken, supabase } from '@/lib/session';

interface Me {
  user: { id: string; email: string | null };
  staff_roles: string[];
}

/** Signs staff in (Supabase email + password, then a two-factor code) and checks they hold a staff role. */
export function AuthGate({ children }: { children: (me: Me) => ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [state, setState] = useState<'loading' | 'signed_out' | 'mfa' | 'ready' | 'not_staff'>('loading');
  const [error, setError] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [devToken, setDevTokenInput] = useState('');

  const refresh = useCallback(async () => {
    setError(null);
    if (!(await getAccessToken())) return setState('signed_out');
    const sb = supabase();
    if (sb) {
      const { data } = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
      if (data && data.nextLevel === 'aal2' && data.currentLevel !== 'aal2') return setState('mfa');
    }
    try {
      const m = await api<Me>('GET', '/v1/me');
      setMe(m);
      setState(m.staff_roles.length ? 'ready' : 'not_staff');
    } catch (e) {
      setError(e instanceof ApiError ? `${e.message} (${e.code})` : String(e));
      setState('signed_out');
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const signIn = async () => {
    setError(null);
    const sb = supabase();
    if (!sb) return;
    const { error: err } = await sb.auth.signInWithPassword({ email, password });
    if (err) return setError(err.message);
    await refresh();
  };

  const verifyMfa = async () => {
    const sb = supabase();
    if (!sb) return;
    const { data: factors } = await sb.auth.mfa.listFactors();
    const totp = factors?.totp[0];
    if (!totp) return setError('No authenticator app is enrolled for this account.');
    const { error: err } = await sb.auth.mfa.challengeAndVerify({ factorId: totp.id, code });
    if (err) return setError(err.message);
    await refresh();
  };

  if (state === 'ready' && me) return <>{children(me)}</>;
  return (
    <main style={{ maxWidth: 460, margin: '10vh auto' }}>
      <div className="card">
        <h2>MERA admin</h2>
        {state === 'loading' && <p className="muted">Checking your session…</p>}
        {state === 'not_staff' && (
          <p className="error">This account has no staff role. Ask a super admin for access.</p>
        )}
        {state === 'mfa' && (
          <>
            <p>Enter the 6-digit code from your authenticator app.</p>
            <input
              value={code}
              onChange={(e) => setCode(e.target.value)}
              inputMode="numeric"
              aria-label="Two-factor code"
            />
            <p>
              <button className="primary" onClick={verifyMfa}>
                Verify
              </button>
            </p>
          </>
        )}
        {state === 'signed_out' && supabase() && (
          <>
            <label>
              Email
              <input value={email} onChange={(e) => setEmail(e.target.value)} type="email" />
            </label>
            <label>
              Password
              <input value={password} onChange={(e) => setPassword(e.target.value)} type="password" />
            </label>
            <p>
              <button className="primary" onClick={signIn}>
                Sign in
              </button>
            </p>
          </>
        )}
        {state === 'signed_out' && ALLOW_DEV_TOKEN && (
          <>
            <p className="muted">
              Development: paste a token from{' '}
              <code>pnpm --filter @mera/api dev-token &lt;id&gt; &lt;email&gt; --aal2</code>
            </p>
            <textarea
              style={{ minHeight: 80 }}
              value={devToken}
              onChange={(e) => setDevTokenInput(e.target.value)}
              aria-label="Dev token"
            />
            <p>
              <button
                onClick={() => {
                  setDevToken(devToken);
                  void refresh();
                }}
              >
                Use dev token
              </button>
            </p>
          </>
        )}
        {state === 'signed_out' && !supabase() && !ALLOW_DEV_TOKEN && (
          <p className="error">
            Sign-in is not configured (set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY).
          </p>
        )}
        {error && <p className="error">{error}</p>}
      </div>
    </main>
  );
}
