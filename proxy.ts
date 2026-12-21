// HajunAI 비공개 게이트 — 모든 페이지·API는 게이트 쿠키가 있어야 열린다.
// 예외: 로그인 화면, handoff 수신, 인증 API, GitHub webhook(자체 서명 검증).
import { NextResponse, type NextRequest } from 'next/server';
import { gateCookieFromHeader, verifyGateCookieValue } from '@/lib/hajunGate';

const PUBLIC_PATHS = ['/login', '/auth/handoff', '/api/auth/', '/api/webhook'];

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(p))) {
    return NextResponse.next();
  }

  const cookie = gateCookieFromHeader(request.headers.get('cookie'));
  if (verifyGateCookieValue(cookie)) {
    return NextResponse.next();
  }

  if (pathname.startsWith('/api/')) {
    return NextResponse.json(
      {
        _error: 'hajunai_private',
        message: '로그인이 만료됐어요. 하준아이는 비공개 공간이라 다시 로그인해야 이어서 쓸 수 있어요.',
        login_url: `/login?next=${encodeURIComponent(pathname)}`,
      },
      { status: 401, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const loginUrl = new URL('/login', request.url);
  loginUrl.searchParams.set('next', pathname);
  return NextResponse.redirect(loginUrl);
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)'],
};
