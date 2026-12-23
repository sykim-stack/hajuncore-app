// lib/hajunApiCore.ts
import { supabaseGet, supabasePatch } from '@/lib/supabase';
import { fetchUnderstanding, synthesizeUnderstandingFromKnowledge } from '@/lib/synthesizeUnderstanding';

export const SUPABASE_URL = process.env.SUPABASE_URL!;
export const SUPABASE_KEY = process.env.SUPABASE_SERVICE_KEY!;
export const GEMINI_KEY  = process.env.GEMINI_API_KEY!;
export const GROQ_KEY    = process.env.GROQ_API_KEY!;
/** 선택. 비어 있으면 Groq 후보 목록 시도 */
export const GROQ_MODEL  = process.env.GROQ_MODEL || '';
/** 관제·개발 마당과 동일 계열 — NVIDIA NIM (OpenAI 호환) */
export const NVIDIA_KEY   = process.env.NVIDIA_API_KEY || process.env.NIM_API_KEY || '';
export const NVIDIA_MODEL = process.env.NVIDIA_MODEL || 'meta/llama-3.3-70b-instruct';
export const NVIDIA_BASE  = process.env.NVIDIA_BASE_URL || 'https://integrate.api.nvidia.com/v1';
export const HOUSE_ID    = '6341b872-4555-4fdc-8f1d-8009b2b1764f';
export const COREHUB_URL = process.env.COREHUB_URL || 'https://brainpool-corehub.vercel.app';

const GROQ_MODEL_CANDIDATES = [
  GROQ_MODEL,
  'llama-3.1-8b-instant',
  'openai/gpt-oss-20b',
  'openai/gpt-oss-120b',
  'qwen/qwen3-32b',
  'llama-3.3-70b-versatile',
  'meta-llama/llama-4-scout-17b-16e-instruct',
].filter(Boolean);

/** 방/상품 추천 등 단일 프롬프트용 — 후보 모델 순차 시도 */
export async function callGroqPrompt(
  prompt: string,
  opts?: { temperature?: number; max_tokens?: number }
): Promise<{ text?: string; model?: string; _error?: string }> {
  if (!GROQ_KEY) return { _error: 'GROQ_API_KEY 미설정' };
  const errors: string[] = [];
  const tried = new Set<string>();
  for (const model of GROQ_MODEL_CANDIDATES) {
    if (tried.has(model)) continue;
    tried.add(model);
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${GROQ_KEY}`,
      },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: prompt }],
        temperature: opts?.temperature ?? 0.4,
        max_tokens: opts?.max_tokens ?? 700,
      }),
    });
    if (!res.ok) {
      const errText = await res.text();
      errors.push(`${model}: ${errText.slice(0, 200)}`);
      continue;
    }
    const data = await res.json();
    const text = (data.choices?.[0]?.message?.content || '').trim();
    if (text) return { text, model };
    errors.push(`${model}: empty`);
  }
  return { _error: `Groq 후보 전부 실패: ${errors.slice(0, 3).join(' | ')}` };
}

export function createTraceId() {
  return 'tr-' + Date.now() + '-' + Math.random().toString(36).substr(2, 9);
}

export async function getYardByKey(key: string) {
  const data = await supabaseGet(`hajun_yards?key=eq.${encodeURIComponent(key)}&limit=1`);
  return data?.[0] || null;
}

export async function getRoomsByYardId(yardId: string) {
  return supabaseGet(`hajun_rooms?yard_id=eq.${yardId}&order=created_at.asc`);
}

export async function getRoomByKeys(yardKey: string, roomKey: string) {
  const yard = await getYardByKey(yardKey);
  if (!yard) return { _error: `마당을 찾을 수 없습니다: ${yardKey}` };
  const rooms = await getRoomsByYardId(yard.id);
  const room = (rooms || []).find((item: { key?: string }) => item.key === roomKey);
  if (!room) return { _error: `방을 찾을 수 없습니다: ${yardKey}/${roomKey}` };
  return { yard, room };
}

export function isProductMetadata(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export async function getProductMessages(internalCode?: string) {
  let path = 'hajun_messages?metadata->>entity_type=eq.product_candidate&order=created_at.desc';
  if (internalCode) path += `&metadata->>internal_code=eq.${encodeURIComponent(internalCode)}`;
  return supabaseGet(path);
}

export async function getProductTimelineMessages(internalCode: string) {
  return supabaseGet(
    `hajun_messages?metadata->>internal_code=eq.${encodeURIComponent(internalCode)}&order=created_at.asc`
  );
}

export function groupProductCandidates(messages: Array<Record<string, unknown>>) {
  const grouped = new Map<string, Record<string, unknown>>();
  for (const message of messages) {
    const metadata = isProductMetadata(message.metadata) ? message.metadata : {};
    const code = typeof metadata.internal_code === 'string' ? message.metadata as any : {};
    const codeStr = typeof metadata.internal_code === 'string' ? metadata.internal_code : '';
    if (!codeStr || grouped.has(codeStr)) continue;
    grouped.set(codeStr, { ...message, metadata });
  }
  return Array.from(grouped.values());
}

export async function insertHajunMessage(body: Record<string, unknown>) {
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/hajun_messages`, {
      method: 'POST',
      headers: {
        apikey: SUPABASE_KEY,
        Authorization: `Bearer ${SUPABASE_KEY}`,
        'Content-Type': 'application/json',
        Prefer: 'return=representation',
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) return { _error: `메시지 저장 실패: ${await res.text()}` };
    return { data: await res.json() };
  } catch (e) {
    return { _error: e instanceof Error ? e.message : String(e) };
  }
}

export function buildSnapshotSummary(content: Record<string, unknown>): string {
  const house   = (content?.house   || {}) as Record<string, string>;
  const summary = (content?.summary || {}) as Record<string, number>;
  const rooms   = (content?.rooms   || []) as Array<Record<string, unknown>>;
  const parts: string[] = [];
  if (house.title) parts.push(`${house.title} (${house.primary_language || ''})`);
  if (summary.seed_rooms   > 0) parts.push(`씨앗방 ${summary.seed_rooms}개`);
  if (summary.bloomed_seeds > 0) parts.push(`꽃 ${summary.bloomed_seeds}개`);
  if (summary.total_fruits  > 0) parts.push(`열매 ${summary.total_fruits}개`);
  if (summary.total_harvested > 0) parts.push(`수확 ${summary.total_harvested}개`);
  parts.push(`메시지 ${summary.total_messages || 0}개`);
  const seedRooms = rooms.filter(r => r.seed_mode);
  if (seedRooms.length > 0)
    parts.push(`씨앗: ${seedRooms.map(r => r.room_name).join(', ')}`);
  return parts.join(' · ');
}

export function buildSnapshotKeywords(content: Record<string, unknown>): string[] {
  const house   = (content?.house   || {}) as Record<string, string>;
  const summary = (content?.summary || {}) as Record<string, number>;
  const rooms   = (content?.rooms   || []) as Array<Record<string, unknown>>;
  const kw: string[] = ['life', 'CoreNull'];
  if (house.primary_language) kw.push(`lang_${house.primary_language}`);
  if (summary.seed_rooms   > 0) kw.push('seed_active');
  if (summary.bloomed_seeds > 0) kw.push('bloomed');
  if (summary.total_fruits  > 0) kw.push('fruit');
  if (summary.total_harvested > 0) kw.push('harvested');
  if (rooms.some((r: Record<string, unknown>) => r.visibility === 'public'))  kw.push('public_space');
  if (rooms.some((r: Record<string, unknown>) => r.visibility === 'family'))  kw.push('family_space');
  if ((summary.total_messages || 0) > 10) kw.push('high_activity');
  else if ((summary.total_messages || 0) > 0) kw.push('low_activity');
  else kw.push('inactive');
  return kw;
}

export function calcSnapshotConfidence(snapshot: Record<string, unknown>): number {
  const summary = ((snapshot.content as Record<string, unknown>)?.summary || {}) as Record<string, number>;
  const ids = (snapshot.source_message_ids as string[]) || [];
  let conf = 0.55;
  if ((summary.total_messages || 0) > 5) conf += 0.10;
  if ((summary.seed_rooms     || 0) > 0) conf += 0.05;
  if ((summary.total_fruits   || 0) > 0) conf += 0.05;
  if (ids.length > 1)                    conf += 0.05;
  return Math.min(conf, 0.90);
}

export async function fetchMindWorldSummary(): Promise<string> {
  try {
    const res = await fetch(
      `${SUPABASE_URL}/rest/v1/corenull_rooms?house_id=eq.${HOUSE_ID}&order=updated_at.desc&limit=5`,
      { headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` }, cache: 'no-store' }
    );
    if (!res.ok) return '씨앗 데이터 없음';
    const rooms = await res.json();
    if (!rooms || rooms.length === 0) return '씨앗 데이터 없음';
    return rooms
      .map((r: { name?: string; fruit_state?: string; updated_at?: string }) =>
        `- ${r.name || '이름없음'} (${r.fruit_state || 'unknown'}) | ${r.updated_at?.slice(0, 10) || ''}`
      )
      .join('\n');
  } catch {
    return '씨앗 데이터 조회 실패';
  }
}


// 로그인 없는 owner_key 경로용 서버-서버 비밀 (CoreHub COREHUB_SERVER_SECRET과 동일 값).
// BRAINPOOL은 로그인 없이 시작하므로 발견 조회도 로그인 없이 동작해야 한다.
function corehubServerSecret(): string {
  return (process.env.COREHUB_SERVER_SECRET || process.env.COREHUB_FACTS_SECRET || '').trim();
}

function opportunityAuth(ownerKey: string, token: string):
  | { url: string; headers: Record<string, string>; ownerKey: string }
  | null {
  if (token) {
    return {
      url: `${COREHUB_URL}/api/corehub/opportunities`,
      headers: { Authorization: `Bearer ${token}` },
      ownerKey: '',
    };
  }
  const secret = corehubServerSecret();
  if (!ownerKey || !secret) return null;
  return {
    url: `${COREHUB_URL}/api/corehub/opportunities?owner_key=${encodeURIComponent(ownerKey)}`,
    headers: { 'x-corehub-secret': secret },
    ownerKey,
  };
}

export async function fetchOpportunities(
  ownerKey: string,
  token = ''
): Promise<{ text: string; ids: string[] }> {
  // 로그인 시 Bearer(매핑 owner 집합), 비로그인 시 owner_key+서버 비밀.
  const auth = opportunityAuth(ownerKey, token);
  if (!auth) return { text: '', ids: [] };
  try {
    const res = await fetch(auth.url, {
      headers: { Accept: 'application/json', ...auth.headers },
      cache: 'no-store',
    });
    if (!res.ok) return { text: '', ids: [] };
    const json = await res.json();
    const items = json.data || [];
    if (items.length === 0) return { text: '', ids: [] };
    const top = items.slice(0, 3);
    const ids = top.map((o: { id: string }) => o.id);
    const text = top
      .map((o: { payload?: { message?: string }; opportunity_type?: string }) =>
        `- ${o.payload?.message || '발견된 기회'} (${o.opportunity_type || 'opportunity'})`
      )
      .join('\n');
    return { text, ids };
  } catch {
    return { text: '', ids: [] };
  }
}

export async function consumeOpportunities(
  ids: string[],
  outcome = 'shown',
  token = '',
  ownerKey = ''
): Promise<void> {
  const auth = opportunityAuth(ownerKey, token);
  if (!ids.length || !auth) return;
  try {
    await Promise.all(ids.map(id =>
      fetch(`${COREHUB_URL}/api/corehub/opportunities`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...auth.headers,
        },
        body: JSON.stringify({
          opportunity_id: id,
          outcome,
          ...(auth.ownerKey ? { owner_key: auth.ownerKey } : {}),
        }),
      })
    ));
  } catch { /* ignore */ }
}

export async function fetchContextSummary(): Promise<string> {
  try {
    const data = await supabaseGet('dev_contexts?order=updated_at.desc&limit=1');
    if (!data || data.length === 0) return '개발 맥락 없음';
    const c = data[0];
    const parts: string[] = [];
    if (c.phase)          parts.push(`페이즈: ${c.phase}`);
    if (c.status)         parts.push(`상태: ${c.status}`);
    if (c.last_task)      parts.push(`마지막 작업: ${c.last_task}`);
    if (c.next_action)    parts.push(`다음 액션: ${c.next_action}`);
    if (c.current_problems && c.current_problems !== '없음')
                          parts.push(`현재 문제: ${c.current_problems}`);
    if (c.summary)        parts.push(`요약: ${c.summary}`);
    if (Array.isArray(c.next_tasks) && c.next_tasks.length > 0)
      parts.push(`다음 작업:\n${c.next_tasks.map((t: string) => `  - ${t}`).join('\n')}`);
    if (Array.isArray(c.completed_tasks) && c.completed_tasks.length > 0)
      parts.push(`완료된 작업:\n${c.completed_tasks.map((t: string) => `  - ${t}`).join('\n')}`);
    if (c.architecture)   parts.push(`아키텍처: ${c.architecture}`);
    if (c.risks)          parts.push(`리스크: ${c.risks}`);
    return parts.join('\n') || '맥락 데이터 파싱 실패';
  } catch {
    return '개발 맥락 조회 실패';
  }
}

export async function saveConversation(payload: {
  source_ai: string;
  original_message: string;
  summary: string;
  keywords: string[];
  meta?: Record<string, unknown>;
}) {
  try {
    await fetch(`${SUPABASE_URL}/rest/v1/hajunai_conversations`, {
      method: 'POST',
      headers: {
        apikey: SUPABASE_KEY,
        Authorization: `Bearer ${SUPABASE_KEY}`,
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
      },
      body: JSON.stringify({ ...payload, created_at: new Date().toISOString() }),
    });
  } catch { /* ignore */ }
}

async function callGeminiChat(
  systemPrompt: string,
  userMessage: string,
  history: Array<{ role: string; content: string }>,
  signal?: AbortSignal
): Promise<{ text?: string; _error?: string }> {
  if (!GEMINI_KEY) return { _error: 'GEMINI_API_KEY 미설정 (다른 제공자도 사용 불가)' };

  const contents: Array<{ role: string; parts: Array<{ text: string }> }> = [];
  for (const h of history) {
    contents.push({
      role: h.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: h.content }],
    });
  }
  contents.push({ role: 'user', parts: [{ text: userMessage }] });

  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${GEMINI_KEY}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents,
        generationConfig: { temperature: 0.4, maxOutputTokens: 2500 },
      }),
      signal,
    }
  );
  if (!res.ok) return { _error: `Gemini 오류: ${await res.text()}` };
  const data = await res.json();
  const parts = data.candidates?.[0]?.content?.parts || [];
  const text = parts
    .filter((p: { thought?: boolean; text?: string }) => !p.thought && typeof p.text === 'string')
    .map((p: { text: string }) => p.text)
    .join('')
    .trim();
  if (!text) return { _error: 'Gemini 빈 응답' };
  return { text };
}

async function callGroqOnce(
  model: string,
  messages: Array<{ role: string; content: string }>,
  signal?: AbortSignal
): Promise<{ text?: string; _error?: string }> {
  if (!GROQ_KEY) return { _error: 'GROQ_API_KEY 미설정' };
  const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${GROQ_KEY}`,
    },
    body: JSON.stringify({
      model,
      messages,
      temperature: 0.4,
      max_tokens: 2500,
    }),
    signal,
  });
  if (!res.ok) {
    const errText = await res.text();
    return { _error: `Groq(${model}): ${errText}` };
  }
  const data = await res.json();
  const text = data.choices?.[0]?.message?.content || '';
  return { text };
}

/**
 * 채팅 모델 호출 — 제공자 동시 경합 + 개별 타임아웃.
 * 기존 순차 방식은 NVIDIA(실측 145~285초)부터 기다려 Vercel 함수 한도 안에
 * 답이 돌아오지 못했다. 빠른 제공자가 먼저 답하면 그 답을 쓴다.
 */
export async function callGroq(
  systemPrompt: string,
  userMessage: string,
  history: Array<{ role: string; content: string }>
) {
  const messages = [
    { role: 'system', content: systemPrompt },
    ...history.map((h) => ({ role: h.role === 'user' ? 'user' : 'assistant', content: h.content })),
    { role: 'user', content: userMessage },
  ];

  const errors: string[] = [];
  const attempt = async (
    label: string,
    run: (signal: AbortSignal) => Promise<{ text?: string; _error?: string }>,
    timeoutMs = 45_000
  ): Promise<string> => {
    try {
      const r = await run(AbortSignal.timeout(timeoutMs));
      if (r.text && r.text.trim()) return r.text;
      throw new Error(r._error || `${label}: empty`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      errors.push(`${label}: ${msg.slice(0, 160)}`);
      throw e;
    }
  };

  const wave1: Array<Promise<string>> = [];
  if (GEMINI_KEY) {
    wave1.push(attempt('gemini', (signal) => callGeminiChat(systemPrompt, userMessage, history, signal)));
  }
  if (GROQ_KEY) {
    const firstGroq = GROQ_MODEL_CANDIDATES[0];
    if (firstGroq) wave1.push(attempt(`Groq(${firstGroq})`, (signal) => callGroqOnce(firstGroq, messages, signal)));
  }
  if (NVIDIA_KEY) {
    wave1.push(attempt(`NVIDIA(${NVIDIA_MODEL})`, async (signal) => {
      const res = await fetch(`${NVIDIA_BASE.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${NVIDIA_KEY}`,
        },
        body: JSON.stringify({
          model: NVIDIA_MODEL,
          messages,
          temperature: 0.4,
          max_tokens: 2500,
          stream: false,
        }),
        signal,
      });
      if (!res.ok) return { _error: (await res.text()).slice(0, 160) };
      const data = await res.json();
      return { text: (data.choices?.[0]?.message?.content || '').trim() };
    }));
  }

  if (wave1.length > 0) {
    try {
      return { text: await Promise.any(wave1) };
    } catch { /* 전부 실패 — 아래 후보로 한 번 더 */ }
  }

  // 2차: 남은 Groq 후보를 짧게 순차 시도
  if (GROQ_KEY) {
    for (const model of GROQ_MODEL_CANDIDATES.slice(1, 4)) {
      try {
        const text = await attempt(`Groq(${model})`, (signal) => callGroqOnce(model, messages, signal), 10_000);
        return { text };
      } catch { /* 다음 후보 */ }
    }
  }

  return {
    _error: `채팅 모델 전부 실패: ${errors.slice(0, 3).join(' | ')}`,
  };
}

export function parseReply(raw: string): { reply: string; observations: string[] } {
  const obsMarkers = ['관찰:', '관찰 :', 'Observations:', '관찰사항:'];
  let splitIdx = -1;
  let marker = '';
  for (const m of obsMarkers) {
    const idx = raw.indexOf(m);
    if (idx !== -1 && (splitIdx === -1 || idx < splitIdx)) {
      splitIdx = idx;
      marker = m;
    }
  }
  if (splitIdx === -1) return { reply: raw.trim(), observations: [] };
  const reply = raw.slice(0, splitIdx).trim();
  const obsPart = raw.slice(splitIdx + marker.length).trim();
  const observations = obsPart
    .split('\n')
    .map((l) => l.replace(/^[-–•*]\s*/, '').trim())
    .filter(Boolean);
  return { reply, observations };
}

export { fetchUnderstanding, synthesizeUnderstandingFromKnowledge } from '@/lib/synthesizeUnderstanding';
export { supabaseGet, supabasePatch } from '@/lib/supabase';
