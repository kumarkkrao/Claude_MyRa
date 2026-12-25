'use client';

import { useEffect, useState } from 'react';
import { APP_PATH, SIGN_IN_PATH } from '@/lib/api';

/** "Sign in" and "Sign up free" for visitors; "My items" once signed in (the app's marker cookie). */
export function AccountButton() {
  const [signedIn, setSignedIn] = useState(false);
  useEffect(() => setSignedIn(/(?:^|;\s*)mera_signed_in=1/.test(document.cookie)), []);
  if (signedIn)
    return (
      <a className="button" href={APP_PATH}>
        My items
      </a>
    );
  return (
    <span className="row" style={{ gap: 14 }}>
      <a href={SIGN_IN_PATH}>Sign in</a>
      <a className="button" href={SIGN_IN_PATH}>
        Sign up free
      </a>
    </span>
  );
}
