import { NextRequest, NextResponse } from 'next/server';
import { ACCESS_TOKEN_HEADER, isAccessRequired, verifyAccessToken } from '@/lib/cf-access';

/**
 * Refuses every request that did not pass the Cloudflare Access login. Without
 * this check, a visitor can skip the login by connecting to Vercel directly.
 *
 * There is deliberately no `matcher`: pages, API routes and static files are all
 * private, and a new route is protected by default.
 *
 * Next.js finds this file by its name and location (`src/proxy.ts`) and by the
 * `proxy` export. If one of them is wrong, the build passes but nothing is
 * protected. After a change here or a Next.js upgrade, test a real server.
 */
export async function proxy(req: NextRequest) {
  if (!isAccessRequired(process.env.NODE_ENV, process.env.VERCEL_ENV)) {
    return NextResponse.next();
  }

  const token = req.headers.get(ACCESS_TOKEN_HEADER);
  if (token) {
    try {
      await verifyAccessToken(token);
      return NextResponse.next();
    } catch (err) {
      // The code only. Never log the token.
      console.error('[Access] Token refused:', (err as { code?: string }).code ?? 'unknown');
    }
  }

  return NextResponse.json(
    { error: 'Login required' },
    { status: 403, headers: { 'Cache-Control': 'no-store' } }
  );
}
