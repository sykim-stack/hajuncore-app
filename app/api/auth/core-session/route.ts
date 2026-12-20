// CoreHub handoff ticket 교환 (CoreNull /api/auth/core-session 패턴 복제,
// audience=hajunai). ticket은 hash로만 전달되고 이 서버가 CoreHub exchange를
// 호출한다. auth_user_id를 corenull_owner_identities 매핑으로 owner_key로
// 해석하며, 매핑이 없으면 owner_link_required로 거부한다(자동 생성·병합 없음).
// 성공 시 httpOnly corehub_session 쿠키를 심고 owner_key를 반환한다.
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';
import { resolveCoreNullOwnerByAuthUserId } from '@/lib/identity/resolveCoreNullOwner';
import { allowedOwnerKeys, gateCookieHeader } from '@/lib/hajunGate';

export const dynamic = 'force-dynamic';

function coreHubBaseUrl(): string {
  const raw = process.env.COREHUB_API_URL || '';
  return raw
    .replace(/\/+$/, '')
    .replace(/\/api\/corehub\/facts$/, '')
    .replace(/\/api\/auth\/handoffs$/, '');
}
const COREHUB_API_URL = coreHubBaseUrl();

export async function POST(request: Request) {
  const traceId = crypto.randomUUID();
  let body: { ticket?: unknown };
  try {
    body = await request.json();
  } catch {
    return Response.json({ _error: 'invalid_json', traceId }, { status: 400 });
  }

  const ticket = typeof body?.ticket === 'string' ? body.ticket : '';
  if (!/^[A-Za-z0-9_-]{43}$/.test(ticket)) {
    return Response.json({ _error: 'invalid_ticket', traceId }, { status: 400 });
  }
  if (!COREHUB_API_URL) {
    return Response.json({ _error: 'corehub_url_not_configured', traceId }, { status: 503 });
  }

  let exchangeResponse: Response;
  try {
    exchangeResponse = await fetch(`${COREHUB_API_URL}/api/auth/handoffs/exchange`, {
      method: 'POST',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ ticket, audience: 'hajunai' }),
    });
  } catch {
    return Response.json({ _error: 'corehub_unavailable', traceId }, { status: 503 });
  }

  const exchange = await exchangeResponse.json().catch(() => null);
  const handoff = exchange?.data;
  if (
    !exchangeResponse.ok ||
    handoff?.audience !== 'hajunai' ||
    typeof handoff?.auth_user_id !== 'string' ||
    typeof handoff?.session_token !== 'string' ||
    typeof handoff?.expires_at !== 'string'
  ) {
    const status =
      exchangeResponse.status === 401 ? 401 : exchangeResponse.status === 400 ? 400 : 503;
    return Response.json({ _error: 'handoff_exchange_failed', traceId }, { status });
  }

  const expiry = Date.parse(handoff.expires_at);
  if (!Number.isFinite(expiry) || expiry <= Date.now()) {
    return Response.json({ _error: 'invalid_corehub_session', traceId }, { status: 503 });
  }

  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return Response.json({ _error: 'owner_mapping_unavailable', traceId }, { status: 503 });
  }

  const resolved = await resolveCoreNullOwnerByAuthUserId(supabase, handoff.auth_user_id);
  if (!resolved.ok) {
    const status = resolved.error === 'owner_link_required' ? 409 : 503;
    return Response.json({ _error: resolved.error, traceId }, { status });
  }

  const response = Response.json(
    { data: { owner_key: resolved.ownerKey }, traceId },
    {
      status: 200,
      headers: {
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
      },
    },
  );
  const maxAge = Math.floor((expiry - Date.now()) / 1000);
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  response.headers.append(
    'Set-Cookie',
    `corehub_session=${encodeURIComponent(handoff.session_token)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${maxAge}${secure}`,
  );
  // 비공개 게이트: 허용 목록(HAJUNAI_OWNER_KEYS)에 있는 owner만 게이트 쿠키도 받는다.
  if (allowedOwnerKeys().includes(resolved.ownerKey)) {
    const gate = gateCookieHeader(`owner:${resolved.ownerKey}`);
    if (gate) response.headers.append('Set-Cookie', gate);
  }
  return response;
}
