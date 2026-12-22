// Resolve existing Owner from Supabase Auth user id via the shared
// corenull_owner_identities mapping (CoreNull 패턴 복제).
// Policy: resolve reads existing link only; claimOrCreateOwner applies
// the approved first-login claim policy (2026-12-22).
import type { SupabaseClient } from '@supabase/supabase-js';

export type ResolveOwnerResult =
  | { ok: true; ownerKey: string }
  | { ok: false; error: string };

export async function resolveCoreNullOwnerByAuthUserId(
  supabase: SupabaseClient,
  authUserId: string,
): Promise<ResolveOwnerResult> {
  if (typeof authUserId !== 'string' || !authUserId.trim()) {
    return { ok: false, error: 'invalid_subject' };
  }

  try {
    // Primary: provider=supabase + provider_sub = auth user id
    const { data, error } = await supabase
      .from('corenull_owner_identities')
      .select('owner_key')
      .eq('provider', 'supabase')
      .eq('provider_sub', authUserId)
      .maybeSingle();

    if (error) {
      return { ok: false, error: 'owner_mapping_unavailable' };
    }

    if (data?.owner_key && typeof data.owner_key === 'string' && data.owner_key.trim()) {
      return { ok: true, ownerKey: data.owner_key };
    }

    // Fallback: some deployments may have used provider='auth'
    const { data: alt, error: altError } = await supabase
      .from('corenull_owner_identities')
      .select('owner_key')
      .eq('provider', 'auth')
      .eq('provider_sub', authUserId)
      .maybeSingle();

    if (altError) {
      return { ok: false, error: 'owner_mapping_unavailable' };
    }

    if (alt?.owner_key && typeof alt.owner_key === 'string' && alt.owner_key.trim()) {
      return { ok: true, ownerKey: alt.owner_key };
    }

    // No existing link → refuse (do not create / merge)
    return { ok: false, error: 'owner_link_required' };
  } catch {
    return { ok: false, error: 'owner_mapping_unavailable' };
  }
}

const OWNER_KEY_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Approved policy (2026-12-22): verified login + existing owner_key on this
 * device -> auto-link (claim); no existing owner_key -> issue a new owner.
 * Existing mapping always wins; a conflicting device owner_key is ignored,
 * never merged. Unique(provider, provider_sub) guards concurrent claims.
 */
export async function claimOrCreateOwner(
  supabase: SupabaseClient,
  authUserId: string,
  candidateOwnerKey?: unknown,
): Promise<ResolveOwnerResult & { created?: boolean }> {
  const existing = await resolveCoreNullOwnerByAuthUserId(supabase, authUserId);
  if (existing.ok) return existing;
  if (existing.error !== 'owner_link_required') return existing;

  const candidate =
    typeof candidateOwnerKey === 'string' && OWNER_KEY_PATTERN.test(candidateOwnerKey.trim())
      ? candidateOwnerKey.trim()
      : '';
  const ownerKey = candidate || crypto.randomUUID();

  const { error } = await supabase
    .from('corenull_owner_identities')
    .insert({ provider: 'supabase', provider_sub: authUserId, owner_key: ownerKey });
  if (!error) return { ok: true, ownerKey, created: !candidate };

  // Concurrent claim won the unique constraint: return the stored mapping.
  const retry = await resolveCoreNullOwnerByAuthUserId(supabase, authUserId);
  if (retry.ok) return retry;
  return { ok: false, error: 'owner_mapping_unavailable' };
}
