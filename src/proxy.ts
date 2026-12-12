import { NextResponse, type NextRequest } from 'next/server';

export function proxy(request: NextRequest) {
  if (
    request.nextUrl.pathname === '/_next/image' ||
    request.nextUrl.pathname.startsWith('/_next/image/')
  )
    return new NextResponse(null, { status: 404 });
  const nonce = Buffer.from(crypto.randomUUID()).toString('base64');
  const csp =
    `default-src 'self'; script-src 'self' 'nonce-${nonce}' 'strict-dynamic'` +
    (process.env.NODE_ENV === 'development' ? " 'unsafe-eval'" : '') +
    "; worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'";

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('x-central-pathname', request.nextUrl.pathname);
  requestHeaders.set('Content-Security-Policy', csp);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set('Content-Security-Policy', csp);
  return response;
}

export const config = {
  matcher: [
    '/_next/image/:path*',
    {
      source:
        '/((?!_next/static|_next/image|icons/|favicon\\.ico$|sw\\.js$|manifest\\.webmanifest$).*)',
      missing: [
        { type: 'header', key: 'next-router-prefetch' },
        { type: 'header', key: 'purpose', value: 'prefetch' },
      ],
    },
  ],
};
