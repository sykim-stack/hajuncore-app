// lib/productWarehouse.ts
// 창고 흐름의 순수 판정 규칙. DB 조회와 분리해 테스트 가능하게 둔다.

export type WarehouseMessage = {
  id?: string;
  created_at?: string;
  metadata?: Record<string, unknown> | null;
  [key: string]: unknown;
};

export function normalizeInternalCode(raw: string, source = 'onchannel'): string {
  const value = raw.trim();
  if (!value) return '';
  if (/^[a-z][a-z0-9_-]*:/i.test(value)) return value;
  return `${source}:${value}`;
}

export function internalCodeOf(message: WarehouseMessage): string {
  const code = message.metadata?.internal_code;
  return typeof code === 'string' ? code : '';
}

/** internal_code별 가장 최근 검증 판정. 입력 순서와 무관하게 created_at으로 고른다. */
export function latestDecisionByCode(
  decisions: WarehouseMessage[],
): Map<string, { decision: string; decided_at: string }> {
  const latest = new Map<string, { decision: string; decided_at: string }>();
  for (const message of decisions) {
    const code = internalCodeOf(message);
    const decision = message.metadata?.decision;
    if (!code || typeof decision !== 'string') continue;
    const decidedAt =
      typeof message.metadata?.decided_at === 'string'
        ? message.metadata.decided_at
        : typeof message.created_at === 'string'
          ? message.created_at
          : '';
    const previous = latest.get(code);
    if (!previous || decidedAt >= previous.decided_at) {
      latest.set(code, { decision, decided_at: decidedAt });
    }
  }
  return latest;
}

/** 검증방에 남길 후보: 미판정과 hold만. pass/reject는 다음 단계로 넘어간 것이다. */
export function isValidationPending(decision: string | null | undefined): boolean {
  return !decision || decision === 'hold';
}

/**
 * 등록대기열: 게시 완료된 상품을 빼고, 같은 상품의 draft는 가장 최근 1개만 남긴다.
 * draft 행 자체는 이력이라 지우지 않는다. 대기열은 뷰다.
 */
export function filterOpenListingDrafts(
  drafts: WarehouseMessage[],
  published: WarehouseMessage[],
): WarehouseMessage[] {
  const publishedCodes = new Set(published.map(internalCodeOf).filter(Boolean));
  const byCode = new Map<string, WarehouseMessage>();
  for (const draft of drafts) {
    const code = internalCodeOf(draft);
    if (!code || publishedCodes.has(code)) continue;
    if (draft.metadata?.status === 'published') continue;
    const previous = byCode.get(code);
    const at = typeof draft.created_at === 'string' ? draft.created_at : '';
    const previousAt = typeof previous?.created_at === 'string' ? previous.created_at : '';
    if (!previous || at >= previousAt) byCode.set(code, draft);
  }
  return Array.from(byCode.values()).sort((a, b) =>
    String(b.created_at || '').localeCompare(String(a.created_at || '')),
  );
}
