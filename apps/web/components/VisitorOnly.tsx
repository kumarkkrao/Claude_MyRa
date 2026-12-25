'use client';

import { useEffect, useState, type ReactNode } from 'react';

/** Shown to visitors (and in the page search engines read); hidden once the person is signed in. */
export function VisitorOnly({ children }: { children: ReactNode }) {
  const [signedIn, setSignedIn] = useState(false);
  useEffect(() => setSignedIn(/(?:^|;\s*)mera_signed_in=1/.test(document.cookie)), []);
  return signedIn ? null : <>{children}</>;
}
