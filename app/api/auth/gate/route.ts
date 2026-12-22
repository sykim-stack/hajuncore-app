// 게이트 쿠키 발급: Supabase 세션 토큰을 서버에서 검증하고,
// 허용 목록(HAJUNAI_ALLOWED_EMAILS)에 있는 계정에게만 쿠키를 심는다.
import { allowedEmails, GATE_COOKIE, gateCookieHeader } from '@/lib/hajunGate';
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';
import { claimOrCreateOwner } from '@/lib/identity/resolveCoreNullOwner';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  let body: { access_token?: unknown; owner_key?: unknown };
  try {
    body = await request.json();
  } catch {
    return Response.json({ _error: 'invalid_json' }, { status: 400 });
  }

  const token = typeof body?.access_token === 'string' ? body.access_token : '';
  if (!token) {
    return Response.json({ _error: 'auth_required' }, { status: 401 });
  }

  const supabaseUrl = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const apiKey =
    process.env.SUPABASE_SERVICE_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    '';
  if (!supabaseUrl || !apiKey) {
    return Response.json({ _error: 'auth_not_configured' }, { status: 503 });
  }

  let userResponse: Response;
  try {
    userResponse = await fetch(`${supabaseUrl.replace(/\/+$/, '')}/auth/v1/user`, {
      cache: 'no-store',
      headers: { apikey: apiKey, Authorization: `Bearer ${token}` },
    });
  } catch {
    return Response.json({ _error: 'auth_unavailable' }, { status: 503 });
  }

  if (!userResponse.ok) {
    return Response.json({ _error: 'invalid_session' }, { status: 401 });
  }

  const user = (await userResponse.json().catch(() => null)) as { email?: unknown; id?: unknown } | null;
  const email = typeof user?.email === 'string' ? user.email.toLowerCase() : '';
  if (!email || !allowedEmails().includes(email)) {
    return Response.json({ _error: 'not_allowed' }, { status: 403 });
  }

  const cookie = gateCookieHeader(email);
  if (!cookie) {
    return Response.json({ _error: 'gate_not_configured' }, { status: 503 });
  }

  // First-login claim (approved policy): existing device owner_key is
  // auto-linked; otherwise a new owner is issued. Allowlist already passed.
  let ownerKey = '';
  const authUserId = typeof user?.id === 'string' ? user.id : '';
  const admin = getSupabaseAdmin();
  if (authUserId && admin) {
    const claimed = await claimOrCreateOwner(admin, authUserId, body?.owner_key);
    if (claimed.ok) ownerKey = claimed.ownerKey;
  }

  const response = Response.json(
    { data: { email, owner_key: ownerKey } },
    { headers: { 'Cache-Control': 'no-store' } },
  );
  response.headers.append('Set-Cookie', cookie);
  return response;
}

export async function DELETE() {
  const response = Response.json({ data: { ok: true } }, { headers: { 'Cache-Control': 'no-store' } });
  response.headers.append(
    'Set-Cookie',
    `${GATE_COOKIE}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`,
  );
  return response;
}
