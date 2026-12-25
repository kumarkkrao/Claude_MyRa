import { NextResponse, type NextRequest } from 'next/server';

/** Set by the app in the browser while someone is signed in (apps/mobile/src/lib/session.tsx). */
export const SIGNED_IN_COOKIE = 'mera_signed_in';

/**
 * One address for everyone: a signed-in person who opens the home page goes straight to their
 * items, like any app they use daily. Everyone else (and every search engine) gets the public home
 * page. Product and category pages are the same for all; owners see their own part in the browser.
 */
export function proxy(request: NextRequest) {
  if (request.cookies.get(SIGNED_IN_COOKIE)?.value === '1')
    return NextResponse.redirect(new URL('/app', request.url), 307);
  return NextResponse.next();
}

export const config = { matcher: '/' };
