import { getSite, listProducts } from '@/lib/api';
import { DESCRIPTION, FAQ, HOW_IT_WORKS, SITE_NAME, TAGLINE } from '@/lib/content';

export const dynamic = 'force-dynamic';

/** A plain-text summary of the site for AI tools (the llms.txt convention). */
export async function GET() {
  const site = await getSite();
  const products = (await listProducts(1))?.data.slice(0, 200) ?? [];
  const lines = [
    `# ${SITE_NAME}`,
    '',
    `> ${TAGLINE}. ${DESCRIPTION}`,
    '',
    '## How it works',
    ...HOW_IT_WORKS.map((s) => `- ${s.title}: ${s.text}`),
    '',
    '## Questions and answers',
    ...FAQ.flatMap((f) => [`### ${f.q}`, f.a, '']),
    '## Pages',
    `- [Home](${site.base_url}/): what ${SITE_NAME} is, how it works, questions and answers`,
    `- Product pages (${site.base_url}/products/...): a product's rating and reviews by people who own it`,
    ...(products.length
      ? ['', '## Reviewed products', ...products.map((p) => `- ${site.base_url}${p.path}`)]
      : []),
    '',
  ];
  return new Response(lines.join('\n'), {
    headers: {
      'content-type': 'text/plain; charset=utf-8',
      ...(site.indexing ? {} : { 'x-robots-tag': 'noindex' }),
    },
  });
}
