/** Android app links (see apple-app-site-association). Empty until ANDROID_CERT_SHA256 is set. */
export function GET() {
  const prints = (process.env.ANDROID_CERT_SHA256 ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (!prints.length) return new Response('Not found', { status: 404 });
  return Response.json([
    {
      relation: ['delegate_permission/common.handle_all_urls'],
      target: {
        namespace: 'android_app',
        package_name: process.env.ANDROID_PACKAGE || 'app.mera.mobile',
        sha256_cert_fingerprints: prints,
      },
    },
  ]);
}
