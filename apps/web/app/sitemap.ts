import type { MetadataRoute } from 'next';
import { getCategories, getSite, listProducts } from '@/lib/api';

export const dynamic = 'force-dynamic';

/** The home page, the categories and every product with a public page (up to 50,000, the sitemap limit). */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const site = await getSite();
  const out: MetadataRoute.Sitemap = [
    { url: site.base_url, changeFrequency: 'weekly', priority: 1 },
    { url: `${site.base_url}/categories`, changeFrequency: 'daily', priority: 0.8 },
  ];
  for (const c of await getCategories())
    out.push({ url: site.base_url + c.path, changeFrequency: 'daily', priority: 0.6 });
  for (let page = 1; page <= 10; page++) {
    const res = await listProducts(page);
    if (!res) break;
    for (const p of res.data)
      out.push({
        url: site.base_url + p.path,
        lastModified: p.updated_at,
        changeFrequency: 'weekly',
        priority: 0.7,
      });
    if (page >= res.pages) break;
  }
  return out;
}
