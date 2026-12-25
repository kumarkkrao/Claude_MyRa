'use client';
import { useEffect, useState } from 'react';
import { authConfig, message, resetPassword } from '@/lib/auth';

/** Opened from the password-reset email: `?token=` (this PC's sign-in) or `?code=` (Supabase). */
export default function ResetPasswordPage() {
  const [params, setParams] = useState<URLSearchParams | null>(null);
  const [min, setMin] = useState(8);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setParams(new URLSearchParams(window.location.search));
    authConfig().then(
      (c) => setMin(c.password_min_length),
      () => {},
    );
  }, []);
  const token = params?.get('token');
  const code = params?.get('code');
  const save = async () => {
    setError(null);
    setBusy(true);
    try {
      await resetPassword({ token, code, password });
      setDone(true);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <main className="auth">
      <div className="card auth-card">
        <h2>Choose a new password</h2>
        {done ? (
          <>
            <p className="ok">Your password is changed.</p>
            <a href="/">Go to sign in</a>
          </>
        ) : params && !token && !code ? (
          <p className="error">This link is not complete. Ask for a new one from the sign-in page.</p>
        ) : (
          <>
            <label>
              New password
              <input
                className="auth-input"
                type="password"
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
            <p className="muted small">At least {min} characters.</p>
            <label>
              Confirm new password
              <input
                className="auth-input"
                type="password"
                autoComplete="new-password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
              />
            </label>
            {confirm && confirm !== password && <p className="error">The passwords do not match.</p>}
            <button
              className="primary wide"
              disabled={busy || password.length < min || password !== confirm}
              onClick={save}
            >
              Save password
            </button>
          </>
        )}
        {error && <p className="error">{error}</p>}
      </div>
    </main>
  );
}
