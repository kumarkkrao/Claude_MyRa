'use client';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { api, ApiError } from '@/lib/api';
import {
  authConfig,
  finishTwoStep,
  forgotPassword,
  latestLocalEmail,
  localSocial,
  message,
  signIn,
  socialSignIn,
  type AuthConfig,
  type Provider,
  type TwoStep,
} from '@/lib/auth';
import { ALLOW_DEV_TOKEN, getAccessToken, setToken, signOut, supabase } from '@/lib/session';

export interface MakerOrg {
  id: string;
  name: string;
  status: string;
  role: string;
  brands: string[];
}
export interface Me {
  user: { id: string; email: string | null; display_name?: string | null };
  staff_roles: string[];
  maker_orgs: MakerOrg[];
}

type State = 'loading' | 'signed_out' | 'forgot' | 'two_step' | 'mfa' | 'ready' | 'no_access';

const PROVIDERS: Record<Provider, string> = { google: 'Google', microsoft: 'Microsoft' };

/**
 * The console's one sign-in page, for MERA staff and for manufacturers. What each person sees
 * after it depends on who they are: staff roles open the admin menus, manufacturer membership opens
 * the manufacturer portal. Staff pass a second step (authenticator code) when
 * admin.require_mfa is on.
 */
export function AuthGate({ children }: { children: (me: Me) => ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [cfg, setCfg] = useState<AuthConfig | null>(null);
  const [state, setState] = useState<State>('loading');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<ReactNode>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(false);
  const [code, setCode] = useState('');
  const [step, setStep] = useState<TwoStep | null>(null);
  const [chooser, setChooser] = useState<Provider | null>(null);
  const [chooserEmail, setChooserEmail] = useState('');
  const [chooserName, setChooserName] = useState('');
  const [devOpen, setDevOpen] = useState(false);
  const [devToken, setDevTokenInput] = useState('');
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    setError(null);
    if (!(await getAccessToken())) return setState('signed_out');
    const sb = supabase();
    if (sb) {
      const { data } = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
      if (data && data.nextLevel === 'aal2' && data.currentLevel !== 'aal2') return setState('mfa');
    }
    try {
      const [m, orgs] = await Promise.all([
        api<Omit<Me, 'maker_orgs'>>('GET', '/v1/me'),
        api<{ data: MakerOrg[] }>('GET', '/v1/maker/orgs'),
      ]);
      const full = { ...m, maker_orgs: orgs.data };
      setMe(full);
      setState(full.staff_roles.length || full.maker_orgs.length ? 'ready' : 'no_access');
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) await signOut();
      setError(e instanceof ApiError ? e.message : String(e));
      setState('signed_out');
    }
  }, []);

  useEffect(() => {
    authConfig()
      .then(setCfg)
      .catch(() => setError('Cannot reach the MERA API. Is it running?'));
    void refresh();
  }, [refresh]);

  const run = async (fn: () => Promise<void>) => {
    setError(null);
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };
  const afterSignIn = async (r: true | TwoStep) => {
    if (r === true) return refresh();
    setStep(r);
    setCode('');
    setState('two_step');
  };

  const doSignIn = () => run(async () => afterSignIn(await signIn(email.trim(), password, remember)));
  const doSocial = (p: Provider) =>
    cfg?.mode === 'local' ? setChooser(p) : run(() => socialSignIn(p, remember));
  const doTwoStep = () =>
    run(async () => {
      await finishTwoStep(step!, code.trim());
      await refresh();
    });
  const verifyMfa = () =>
    run(async () => {
      const sb = supabase()!;
      const { data: factors } = await sb.auth.mfa.listFactors();
      const totp = factors?.totp[0];
      if (!totp) throw new Error('No authenticator app is set up for this account. Ask a super admin.');
      const { error: err } = await sb.auth.mfa.challengeAndVerify({ factorId: totp.id, code });
      if (err) throw err;
      await refresh();
    });
  const doForgot = () =>
    run(async () => {
      await forgotPassword(email.trim());
      const local = cfg?.mode === 'local' ? await latestLocalEmail(email) : null;
      setNotice(
        <>
          <p>If {email.trim()} has a MERA account, a link to choose a new password is on its way.</p>
          {cfg?.mode === 'local' && (
            <div className="test-box">
              <span className="badge-test">Test sign-in on this PC</span>
              {local?.link ? (
                <p>
                  No email is sent on this PC. <a href={local.link}>Open the reset link</a> (it is also under
                  Test tools → Sign-in emails).
                </p>
              ) : (
                <p>No email was sent: there is no account with this email on this PC.</p>
              )}
            </div>
          )}
        </>,
      );
    });

  if (state === 'ready' && me) return <>{children(me)}</>;

  const local = cfg?.mode === 'local';
  return (
    <main className="auth">
      <div className="card auth-card">
        <div className="auth-brand">
          <span className="auth-logo" aria-hidden>
            ✓
          </span>
          <div>
            <h2 style={{ margin: 0 }}>MERA console</h2>
            <p className="muted" style={{ margin: 0 }}>
              For MERA staff and manufacturers
            </p>
          </div>
        </div>
        {local && <span className="badge-test">Test sign-in on this PC</span>}

        {state === 'loading' && <p className="muted">Checking your sign-in…</p>}

        {state === 'no_access' && me && (
          <>
            <p className="error">
              {me.user.email} has no access to the console. MERA staff get access from a super admin;
              manufacturers from MERA (Manufacturers → Organisations → People). Shoppers use the MERA app.
            </p>
            <button
              onClick={async () => {
                await signOut();
                setMe(null);
                setState('signed_out');
              }}
            >
              Sign in as someone else
            </button>
          </>
        )}

        {state === 'two_step' && step && (
          <>
            <h3>Two-step sign-in</h3>
            <p>Enter the 6-digit code from your authenticator app.</p>
            {step.test_code && (
              <div className="test-box">
                <span className="badge-test">Test code</span>
                <p>
                  This PC has no authenticator app. Your code is{' '}
                  <strong className="code">{step.test_code}</strong>. On live servers the code comes from the
                  staff member’s authenticator app.
                </p>
              </div>
            )}
            <label>
              Code
              <input
                className="auth-input"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && code.trim().length === 6 && void doTwoStep()}
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                autoFocus
              />
            </label>
            <button className="primary wide" disabled={busy || code.trim().length !== 6} onClick={doTwoStep}>
              Verify
            </button>
            <button className="link" onClick={() => setState('signed_out')}>
              ← Back
            </button>
          </>
        )}

        {state === 'mfa' && (
          <>
            <h3>Two-step sign-in</h3>
            <p>Enter the 6-digit code from your authenticator app.</p>
            <input
              className="auth-input"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              inputMode="numeric"
              autoComplete="one-time-code"
              aria-label="Two-step code"
            />
            <button className="primary wide" disabled={busy} onClick={verifyMfa}>
              Verify
            </button>
          </>
        )}

        {state === 'forgot' && (
          <>
            <h3>Reset your password</h3>
            {notice ?? (
              <>
                <p className="muted">We will email you a link to choose a new password.</p>
                <label>
                  Email
                  <input
                    className="auth-input"
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </label>
                <button className="primary wide" disabled={busy || !email.includes('@')} onClick={doForgot}>
                  Email me a link
                </button>
              </>
            )}
            <button
              className="link"
              onClick={() => {
                setNotice(null);
                setState('signed_out');
              }}
            >
              ← Back to sign in
            </button>
          </>
        )}

        {state === 'signed_out' && (cfg || supabase()) && (
          <>
            <div className="providers">
              {(cfg?.providers ?? ['google', 'microsoft']).map((p) => (
                <button key={p} className="provider" disabled={busy} onClick={() => doSocial(p)}>
                  <ProviderLogo provider={p} /> Continue with {PROVIDERS[p]}
                </button>
              ))}
            </div>
            <div className="or">
              <span>or</span>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void doSignIn();
              }}
            >
              <label>
                Email
                <input
                  className="auth-input"
                  type="email"
                  autoComplete="username"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </label>
              <label>
                Password
                <input
                  className="auth-input"
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </label>
              <div className="row" style={{ justifyContent: 'space-between', margin: '6px 0 12px' }}>
                <label className="check">
                  <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />{' '}
                  Remember me
                </label>
                <button type="button" className="link" onClick={() => setState('forgot')}>
                  Forgot password?
                </button>
              </div>
              <button
                className="primary wide"
                type="submit"
                disabled={busy || !email.includes('@') || !password}
              >
                Sign in
              </button>
            </form>
            <p className="muted small">
              Leave “Remember me” off on a shared computer: you are then signed out when the browser closes.
              New manufacturer? Ask your MERA contact to add your email, then use “Forgot password?” or Google
              / Microsoft with that email.
            </p>
          </>
        )}

        {state === 'signed_out' && !cfg && !supabase() && !ALLOW_DEV_TOKEN && (
          <p className="error">Sign-in is not configured for this console.</p>
        )}

        {error && <p className="error">{error}</p>}

        {(state === 'signed_out' || state === 'no_access') && ALLOW_DEV_TOKEN && (
          <div className="dev">
            <button className="link" onClick={() => setDevOpen(!devOpen)}>
              {devOpen ? '▾' : '▸'} Developer
            </button>
            {devOpen && (
              <>
                <p className="muted">
                  Paste a token from{' '}
                  <code>pnpm --filter @mera/api dev-token &lt;id&gt; &lt;email&gt; --aal2</code>
                </p>
                <textarea
                  style={{ minHeight: 80 }}
                  value={devToken}
                  onChange={(e) => setDevTokenInput(e.target.value)}
                  aria-label="Development token"
                />
                <button
                  onClick={() => {
                    setToken(devToken, true);
                    void refresh();
                  }}
                >
                  Use development token
                </button>
              </>
            )}
          </div>
        )}
      </div>

      {chooser && (
        <div
          className="modal"
          role="dialog"
          aria-modal="true"
          aria-label={`Choose a ${PROVIDERS[chooser]} account`}
        >
          <div className="card auth-card">
            <h3>
              <ProviderLogo provider={chooser} /> Choose a {PROVIDERS[chooser]} account
            </h3>
            <span className="badge-test">Test sign-in on this PC</span>
            <p className="muted">
              Test only: no real {PROVIDERS[chooser]} account is used on this PC. Type any email to sign in as
              that person.
            </p>
            <label>
              Email
              <input
                className="auth-input"
                type="email"
                value={chooserEmail}
                onChange={(e) => setChooserEmail(e.target.value)}
                autoFocus
              />
            </label>
            <label>
              Name
              <input
                className="auth-input"
                value={chooserName}
                onChange={(e) => setChooserName(e.target.value)}
              />
            </label>
            <div className="row" style={{ marginTop: 8 }}>
              <button
                className="primary"
                disabled={!/^\S+@\S+\.\S+$/.test(chooserEmail.trim())}
                onClick={() => {
                  const p = chooser;
                  setChooser(null);
                  void run(async () =>
                    afterSignIn(await localSocial(p, chooserEmail.trim(), chooserName.trim(), remember)),
                  );
                }}
              >
                Continue
              </button>
              <button onClick={() => setChooser(null)}>Cancel</button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}

function ProviderLogo({ provider }: { provider: Provider }) {
  if (provider === 'microsoft')
    return (
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden>
        <rect width="7.5" height="7.5" fill="#f25022" />
        <rect x="8.5" width="7.5" height="7.5" fill="#7fba00" />
        <rect y="8.5" width="7.5" height="7.5" fill="#00a4ef" />
        <rect x="8.5" y="8.5" width="7.5" height="7.5" fill="#ffb900" />
      </svg>
    );
  return (
    <svg width="16" height="16" viewBox="0 0 48 48" aria-hidden>
      <path
        fill="#FFC107"
        d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"
      />
      <path
        fill="#FF3D00"
        d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"
      />
      <path
        fill="#4CAF50"
        d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"
      />
      <path
        fill="#1976D2"
        d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"
      />
    </svg>
  );
}
