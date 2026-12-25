import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { AccountButton } from '@/components/AccountButton';
import { AppBanner } from '@/components/AppBanner';
import { JsonLd } from '@/components/JsonLd';
import { getSite } from '@/lib/api';
import { DESCRIPTION, SITE_NAME, TAGLINE } from '@/lib/content';
import './globals.css';

export async function generateMetadata(): Promise<Metadata> {
  const site = await getSite();
  return {
    metadataBase: new URL(site.base_url),
    title: { default: `${SITE_NAME}: ${TAGLINE}`, template: `%s | ${SITE_NAME}` },
    description: DESCRIPTION,
    applicationName: SITE_NAME,
    // Until launch (the public_site.indexing setting), every page asks search engines to stay away.
    robots: site.indexing ? { index: true, follow: true } : { index: false, follow: false },
    openGraph: { siteName: SITE_NAME, type: 'website', locale: 'en_US' },
    twitter: { card: 'summary' },
    // Safari's own "Open in the app" banner, once the app is in the App Store.
    ...(site.ios_app_id ? { itunes: { appId: site.ios_app_id } } : {}),
  };
}

export const viewport: Viewport = { themeColor: '#0e7064', width: 'device-width', initialScale: 1 };

export default async function RootLayout({ children }: { children: ReactNode }) {
  const site = await getSite();
  return (
    <html lang="en">
      <body>
        <JsonLd
          data={[
            {
              '@context': 'https://schema.org',
              '@type': 'Organization',
              '@id': `${site.base_url}/#organization`,
              name: SITE_NAME,
              url: site.base_url,
              description: DESCRIPTION,
            },
            {
              '@context': 'https://schema.org',
              '@type': 'WebSite',
              '@id': `${site.base_url}/#website`,
              name: SITE_NAME,
              url: site.base_url,
              publisher: { '@id': `${site.base_url}/#organization` },
            },
          ]}
        />
        <AppBanner
          appStore={site.app_store_url}
          playStore={site.play_store_url}
          appleBanner={!!site.ios_app_id}
        />
        <header className="site">
          <div className="wrap">
            <a className="brand" href="/">
              {SITE_NAME}
            </a>
            <nav className="row" style={{ gap: 14 }}>
              <a href="/categories">Browse</a>
              <AccountButton />
            </nav>
          </div>
        </header>
        <main className="wrap">{children}</main>
        <footer className="site">
          <div className="wrap" style={{ padding: '20px' }}>
            <p className="muted small">
              <a href="/about">About {SITE_NAME}</a> · <a href="/categories">Browse reviews</a> ·{' '}
              <a href="/app">Open the app</a>
            </p>
            <p className="muted small">
              © {new Date().getFullYear()} {SITE_NAME}. Reviews are written by MERA users who own the product
              and are their own opinions.
            </p>
          </div>
        </footer>
      </body>
    </html>
  );
}
