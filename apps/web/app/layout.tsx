import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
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
        <header className="site">
          <div className="wrap">
            <a className="brand" href="/">
              {SITE_NAME}
            </a>
            <span className="muted small tagline">{TAGLINE}</span>
          </div>
        </header>
        <main className="wrap">{children}</main>
        <footer className="site">
          <div className="wrap" style={{ padding: '20px' }}>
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
