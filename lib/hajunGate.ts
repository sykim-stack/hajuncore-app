// HajunAI 비공개 게이트 (2026-12-20 여리 승인)
// 경계: HajunAI는 일반 사용자에게 보이면 안 된다. URL만 알아서는 들어올 수 없고,
// Google 로그인 후 허용 목록(HAJUNAI_ALLOWED_EMAILS)에 있는 계정만 게이트 쿠키를 받는다.
// 쿠키는 HMAC 서명 + 만료 + 이메일로 구성되며, 허용 목록에서 빠지면 즉시 무효가 된다.
import { createHmac, timingSafeEqual } from 'crypto';

export const GATE_COOKIE = 'hajunai_gate';
export const GATE_MAX_AGE = 60 * 60 * 24 * 30; // 30일

function parseList(raw: string | undefined): string[] {
  return (raw || '')
    .split(',')
    .map((v) => v.trim().toLowerCase())
    .filter(Boolean);
}

export function allowedEmails(): string[] {
  return parseList(process.env.HAJUNAI_ALLOWED_EMAILS);
}

export function allowedOwnerKeys(): string[] {
  return (process.env.HAJUNAI_OWNER_KEYS || '')
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);
}

function gateSecret(): string {
  return (
    process.env.HAJUNAI_GATE_SECRET ||
    process.env.SUPABASE_SERVICE_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    ''
  );
}

function sign(payload: string, secret: string): string {
  return createHmac('sha256', secret).update(payload).digest('hex');
}

// subject: 이메일 또는 `owner:<owner_key>`
export function createGateCookieValue(subject: string): string | null {
  const secret = gateSecret();
  if (!secret) return null;
  const exp = Math.floor(Date.now() / 1000) + GATE_MAX_AGE;
  const encoded = Buffer.from(subject.toLowerCase(), 'utf8').toString('base64url');
  const payload = `v1.${exp}.${encoded}`;
  return `${payload}.${sign(payload, secret)}`;
}

export function gateCookieHeader(subject: string): string | null {
  const value = createGateCookieValue(subject);
  if (!value) return null;
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return `${GATE_COOKIE}=${value}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${GATE_MAX_AGE}${secure}`;
}

export function verifyGateCookieValue(value: string | undefined | null): boolean {
  if (!value) return false;
  const secret = gateSecret();
  if (!secret) return false; // fail-closed

  const parts = value.split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') return false;
  const [, expRaw, encoded, signature] = parts;

  const exp = Number(expRaw);
  if (!Number.isFinite(exp) || exp <= Math.floor(Date.now() / 1000)) return false;

  const expected = sign(`v1.${expRaw}.${encoded}`, secret);
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(signature, 'utf8');
  if (a.length !== b.length || !timingSafeEqual(a, b)) return false;

  let subject = '';
  try {
    subject = Buffer.from(encoded, 'base64url').toString('utf8');
  } catch {
    return false;
  }

  if (subject.startsWith('owner:')) {
    return allowedOwnerKeys().includes(subject.slice('owner:'.length));
  }
  return allowedEmails().includes(subject);
}

export function gateCookieFromHeader(cookieHeader: string | null): string {
  const part = (cookieHeader || '')
    .split(';')
    .map((v) => v.trim())
    .find((v) => v.startsWith(`${GATE_COOKIE}=`));
  if (!part) return '';
  try {
    return decodeURIComponent(part.slice(GATE_COOKIE.length + 1));
  } catch {
    return '';
  }
}
