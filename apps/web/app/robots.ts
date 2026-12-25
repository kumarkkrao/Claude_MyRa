import type { MetadataRoute } from 'next';
import { getSite } from '@/lib/api';

// Read on every request: turning on public_site.indexing at launch takes effect at once.
export const dynamic = 'force-dynamic';

/**
 * Before launch, every crawler is asked to stay away. After launch, search engines and AI answer
 * tools may read the site; the photo route (images are found from the pages), the private app and search results are left out.
 */
export default async function robots(): Promise<MetadataRoute.Robots> {
  const site = await getSite();
  if (!site.indexing) return { rules: { userAgent: '*', disallow: '/' } };
  return {
    rules: { userAgent: '*', allow: '/', disallow: ['/photos/', '/app', '/search'] },
    sitemap: `${site.base_url}/sitemap.xml`,
    host: site.base_url,
  };
}
