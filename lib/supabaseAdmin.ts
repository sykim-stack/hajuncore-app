// lib/supabaseAdmin.ts
// 서버 전용 admin 클라이언트 — RLS 우회. owner 매핑 조회 전용.
// service-role 키가 없으면 null을 반환한다(anon fallback 금지).
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export function getSupabaseAdmin(): SupabaseClient | null {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY;
  if (!url || !key) return null;
  try {
    return createClient(url, key, {
      db: { schema: 'public' },
      auth: { persistSession: false, autoRefreshToken: false },
    });
  } catch {
    return null;
  }
}
