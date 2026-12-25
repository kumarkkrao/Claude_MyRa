'use client';
import { useApi, when } from '@/lib/useApi';

interface Email {
  id: string;
  to_email: string;
  subject: string;
  body: string;
  link: string | null;
  created_at: string;
}

/** On a test PC no sign-in email is sent: the ones a real service would send are kept here. */
export default function SignInEmails() {
  const { data, error, reload } = useApi<{ data: Email[] }>('/v1/auth/local/emails', 10_000);
  return (
    <>
      <h2>Sign-in emails (test)</h2>
      <p className="muted">
        On this PC there is no email service for sign-in, so password-reset emails are kept here instead. Live
        servers send them by email (Supabase Auth). <button onClick={reload}>Refresh</button>
      </p>
      {error && (
        <p className="error">
          {error.includes('development PC') ? 'Only on a test PC (local sign-in).' : error}
        </p>
      )}
      <table>
        <thead>
          <tr>
            <th>Sent</th>
            <th>To</th>
            <th>Subject</th>
            <th>Link</th>
          </tr>
        </thead>
        <tbody>
          {data?.data.map((e) => (
            <tr key={e.id}>
              <td>{when(e.created_at)}</td>
              <td>{e.to_email}</td>
              <td title={e.body}>{e.subject}</td>
              <td>
                {e.link && (
                  <a href={e.link} target="_blank" rel="noreferrer">
                    Open link ↗
                  </a>
                )}
              </td>
            </tr>
          ))}
          {data?.data.length === 0 && (
            <tr>
              <td colSpan={4} className="muted">
                No emails yet. Use “Forgot password?” on a sign-in page.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </>
  );
}
