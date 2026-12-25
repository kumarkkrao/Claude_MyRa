'use client';

import { useEffect, useState } from 'react';

/**
 * On a phone, a slim bar offering the app (store links from the site settings). It never blocks
 * the page, and "×" hides it for a month. iPhone Safari shows Apple's own banner instead when the
 * App Store id is set, so this one stays away there.
 */
export function AppBanner({
  appStore,
  playStore,
  appleBanner,
}: {
  appStore: string | null;
  playStore: string | null;
  appleBanner: boolean;
}) {
  const [link, setLink] = useState<string | null>(null);
  useEffect(() => {
    if (/(?:^|;\s*)mera_banner=hidden/.test(document.cookie)) return;
    const ua = navigator.userAgent;
    const ios = /iPhone|iPad|iPod/.test(ua);
    const android = /Android/.test(ua);
    const safari = ios && /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS/.test(ua);
    if (ios && appStore && !(safari && appleBanner)) setLink(appStore);
    else if (android && playStore) setLink(playStore);
  }, [appStore, playStore, appleBanner]);
  if (!link) return null;
  return (
    <div className="appbar" role="region" aria-label="Get the app">
      <strong>MERA</strong>
      <span className="muted small" style={{ flex: 1 }}>
        Recall alerts on your phone
      </span>
      <a className="button small" href={link}>
        Get the app
      </a>
      <button
        type="button"
        aria-label="Hide"
        className="x"
        onClick={() => {
          document.cookie = 'mera_banner=hidden; Path=/; Max-Age=2592000; SameSite=Lax';
          setLink(null);
        }}
      >
        ×
      </button>
    </div>
  );
}
