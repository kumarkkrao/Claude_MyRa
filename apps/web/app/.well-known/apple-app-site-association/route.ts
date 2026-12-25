/**
 * iPhone app links: with this file on the site (and the domain in the app's settings), a product
 * link opens the MERA app when it is installed. Empty until APPLE_APP_IDS is set at launch.
 */
export function GET() {
  const ids = (process.env.APPLE_APP_IDS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (!ids.length) return new Response('Not found', { status: 404 });
  return Response.json({
    applinks: { details: [{ appIDs: ids, components: [{ '/': '/products/*' }] }] },
  });
}
