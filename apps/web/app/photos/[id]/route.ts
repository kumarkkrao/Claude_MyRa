import { fetchPhoto } from '@/lib/api';

/** Review photos, served from the site's own address (cached; gone when the photo is removed). */
export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response('Not found', { status: 404 });
  const v = new URL(request.url).searchParams.get('v') === 'thumb' ? 'thumb' : 'full';
  const res = await fetchPhoto(id, v);
  if (!res?.ok) return new Response('Not found', { status: 404 });
  return new Response(await res.arrayBuffer(), {
    headers: { 'content-type': 'image/jpeg', 'cache-control': 'public, max-age=86400' },
  });
}
