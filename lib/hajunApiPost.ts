// lib/hajunApiPost.ts
import {
  createTraceId,
  getRoomByKeys,
  isProductMetadata,
  insertHajunMessage,
  fetchMindWorldSummary,
  fetchOpportunities,
  consumeOpportunities,
  fetchContextSummary,
  saveConversation,
  callGroq,
  parseReply,
  GROQ_KEY,
  GROQ_MODEL,
  GEMINI_KEY,
  SUPABASE_URL,
  SUPABASE_KEY,
  fetchUnderstanding,
  synthesizeUnderstandingFromKnowledge,
  supabaseGet,
  supabasePatch,
  getProductMessages,
} from '@/lib/hajunApiCore';
import { buildChatSystemPrompt } from '@/lib/buildChatSystemPrompt';
import { buildContextViewAnalysisPrompt, CONTEXT_VIEW_KEYS, isKnownRoomKey, type ContextViewAnalysis, type ContextViewKey } from '@/lib/hajunContextViews';
import { hermesRun } from '@/lib/hermesClient';

async function callGroqWithFallback(
  prompt: string,
  opts?: { temperature?: number; max_tokens?: number }
): Promise<{ text?: string; _error?: string }> {
  const candidates = [
    GROQ_MODEL,
    'llama-3.1-8b-instant',
    'openai/gpt-oss-20b',
    'openai/gpt-oss-120b',
    'qwen/qwen3-32b',
    'llama-3.3-70b-versatile',
  ].filter(Boolean) as string[];
  const errors: string[] = [];
  const tried = new Set<string>();
  // 보조 호출 전체 마감: 후보를 순차로 기다려도 함수 한도(60초) 안에 오류로 끝난다.
  const deadline = Date.now() + 50_000;
  const remainingMs = () => deadline - Date.now();
  if (GROQ_KEY) {
    for (const model of candidates) {
      if (remainingMs() <= 0) { errors.push('보조 모델 호출 시간 초과'); break; }
      if (tried.has(model)) continue;
      tried.add(model);
      try {
        const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${GROQ_KEY}` },
          body: JSON.stringify({
            model,
            messages: [{ role: 'user', content: prompt }],
            temperature: opts?.temperature ?? 0.4,
            max_tokens: opts?.max_tokens ?? 1200,
          }),
          signal: AbortSignal.timeout(Math.max(1_000, Math.min(10_000, remainingMs()))),
        });
        if (!res.ok) {
          errors.push(`${model}: ${(await res.text()).slice(0, 120)}`);
          continue;
        }
        const data = await res.json();
        const text = (data.choices?.[0]?.message?.content || '').trim();
        if (text) return { text };
        errors.push(`${model}: empty`);
      } catch (e) {
        errors.push(`${model}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  } else {
    errors.push('GROQ_API_KEY 미설정');
  }
  if (GEMINI_KEY && remainingMs() > 0) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${GEMINI_KEY}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: prompt }] }],
            generationConfig: {
              temperature: opts?.temperature ?? 0.4,
              maxOutputTokens: opts?.max_tokens ?? 1200,
            },
          }),
          signal: AbortSignal.timeout(Math.max(1_000, Math.min(15_000, remainingMs()))),
        }
      );
      if (res.ok) {
        const data = await res.json();
        const parts = data.candidates?.[0]?.content?.parts || [];
        const text = parts
          .filter((p: { thought?: boolean; text?: string }) => !p.thought && typeof p.text === 'string')
          .map((p: { text: string }) => p.text)
          .join('')
          .trim();
        if (text) return { text };
        errors.push('gemini: empty');
      } else {
        errors.push(`gemini: ${(await res.text()).slice(0, 120)}`);
      }
    } catch (e) {
      errors.push(`gemini: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return { _error: errors.slice(0, 3).join(' | ') || 'AI 호출 실패' };
}

// 인코딩 오염 감지 (모지바케)
// UTF-8 한국어가 CP949/EUC-KR/Latin-1로 오해석될 때 나타나는 패턴
const MOJIBAKE_PATTERNS = [
  /\uFFFD/,                    // U+FFFD replacement char (인코딩 불능 문자의 확실한 지표)
  /[罪死]/,                    // "죄송"→"죄·死" 전형 패턴 (실제 오염 데이터에서 확인됨)
];

function hasMojibake(text: string): boolean {
  return MOJIBAKE_PATTERNS.some((re) => re.test(text));
}

// AI 입력 경로 보호: 오염 메시지를 격리 표시하고 원본은 건드리지 않음
interface FilteredMessage extends Record<string, unknown> {
  _mojibake: boolean;
}

function filterMojibakeForAIInput(
  messages: Array<Record<string, unknown>>
): { messages: FilteredMessage[]; excludedCount: number } {
  let excludedCount = 0;
  const filtered: FilteredMessage[] = messages.map((m) => {
    const content = String(m.content || '');
    if (hasMojibake(content)) {
      excludedCount++;
      return { ...m, content: '[오염된 원본 - AI 입력에서 격리됨]', _mojibake: true } as FilteredMessage;
    }
    return { ...m, _mojibake: false } as FilteredMessage;
  });
  return { messages: filtered, excludedCount };
}

function extractNameFromProductMessage(content: string, metadata?: Record<string, unknown> | null): string {
  if (typeof metadata?.name === 'string' && metadata.name.trim()) return metadata.name.trim();
  if (typeof metadata?.title_draft === 'string' && metadata.title_draft.trim()) return metadata.title_draft.trim();
  if (typeof metadata?.product_name === 'string' && metadata.product_name.trim()) return metadata.product_name.trim();
  const fromContent =
    content.match(/제품명\s*\n([^\n]+)/)?.[1]?.trim() ||
    content.match(/상품명\s*[:：]?\s*([^\n]+)/)?.[1]?.trim() ||
    content.match(/제품명\s*[:：]?\s*([^\n]+)/)?.[1]?.trim() ||
    '';
  if (fromContent && !fromContent.startsWith('검증 통과') && !fromContent.startsWith('콘텐츠 작업')) {
    return fromContent.slice(0, 80);
  }
  return '';
}

async function ensureListingDraftFromPass(params: {
  decisionMessage: Record<string, unknown>;
  ref_ids: string[];
  safeMetadata: Record<string, unknown>;
}) {
  const { decisionMessage, ref_ids, safeMetadata } = params;
  const internalCode = typeof safeMetadata.internal_code === 'string' ? safeMetadata.internal_code : '';
  if (!internalCode) return null;
  const existing = await supabaseGet(
    `hajun_messages?metadata->>entity_type=eq.listing_draft` +
      `&metadata->>status=neq.published` +
      `&metadata->>internal_code=eq.${encodeURIComponent(internalCode)}` +
      `&order=created_at.desc&limit=1`
  );
  if (existing?._error) return null;
  const published = await supabaseGet(
    `hajun_messages?metadata->>entity_type=eq.listing_published` +
      `&metadata->>internal_code=eq.${encodeURIComponent(internalCode)}&limit=1`
  );
  if (Array.isArray(published) && published.length > 0) return null;
  if (Array.isArray(existing) && existing.length > 0) {
    await ensureApprovedArchive({ decisionMessage, ref_ids, internalCode });
    return existing[0];
  }
  const listingRoom = await getRoomByKeys('product_listing', 'listing_queue');
  if ('_error' in listingRoom) return null;
  const decisionId = typeof decisionMessage.id === 'string' ? decisionMessage.id : '';
  const draftRefs = Array.from(new Set([decisionId, ...(Array.isArray(ref_ids) ? ref_ids : [])].filter(Boolean)));
  let productName = '';
  try {
    const productMsgs = await getProductMessages(internalCode);
    if (Array.isArray(productMsgs)) {
      for (const m of productMsgs) {
        const nm = extractNameFromProductMessage(
          typeof m.content === 'string' ? m.content : '',
          (m.metadata as Record<string, unknown>) || null
        );
        if (nm) { productName = nm; break; }
      }
    }
  } catch { /* optional */ }
  const shortCode = internalCode.replace(/^onchannel:/, '') || internalCode;
  const contentLine = productName
    ? `검증 통과 → 등록대기 진입\n상품명: ${productName}\n코드: ${shortCode}`
    : `검증 통과 → 등록대기 진입\n코드: ${shortCode}`;
  const draftSaved = await insertHajunMessage({
    room_id: listingRoom.room.id,
    author_type: 'ai',
    author_name: 'HajunAI',
    msg_type: 'work_result',
    content: contentLine,
    ref_ids: draftRefs,
    metadata: {
      entity_type: 'listing_draft',
      internal_code: internalCode,
      status: 'draft',
      product_name: productName || null,
      title_draft: productName || null,
      thumbnail_status: 'pending',
      detail_status: 'pending',
      target_malls: [],
      source_decision_id: decisionId || null,
    },
  });
  if (draftSaved._error) return null;
  await ensureApprovedArchive({ decisionMessage, ref_ids, internalCode, productName });
  return draftSaved.data?.[0] || null;
}

async function ensureApprovedArchive(params: {
  decisionMessage: Record<string, unknown>;
  ref_ids: string[];
  internalCode: string;
  productName?: string;
}) {
  const { decisionMessage, ref_ids, internalCode } = params;
  const existing = await supabaseGet(
    `hajun_messages?metadata->>entity_type=eq.approved_product` +
      `&metadata->>internal_code=eq.${encodeURIComponent(internalCode)}&limit=1`
  );
  if (Array.isArray(existing) && existing.length > 0) return existing[0];
  const approvedRoom = await getRoomByKeys('product_validation', 'approved_products');
  if ('_error' in approvedRoom) return null;
  const decisionId = typeof decisionMessage.id === 'string' ? decisionMessage.id : '';
  const shortCode = internalCode.replace(/^onchannel:/, '') || internalCode;
  const saved = await insertHajunMessage({
    room_id: approvedRoom.room.id,
    author_type: 'ai',
    author_name: 'HajunAI',
    msg_type: 'work_result',
    content: params.productName
      ? `검증 통과 승인\n상품명: ${params.productName}\n코드: ${shortCode}`
      : `검증 통과 승인\n코드: ${shortCode}`,
    ref_ids: Array.from(new Set([decisionId, ...ref_ids].filter(Boolean))),
    metadata: {
      entity_type: 'approved_product',
      internal_code: internalCode,
      decision: 'pass',
      product_name: params.productName || null,
      source_decision_id: decisionId || null,
    },
  });
  return saved.data?.[0] || null;
}


function corehubTokenFromRequest(req: Request): string {
  const authorization = req.headers.get('authorization') || '';
  const match = authorization.match(/^Bearer\s+(\S+)$/i);
  if (match) return match[1];
  const cookie = (req.headers.get('cookie') || '')
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith('corehub_session='));
  if (!cookie) return '';
  try {
    return decodeURIComponent(cookie.slice('corehub_session='.length));
  } catch {
    return '';
  }
}

export async function POST(req: Request) {
  const { searchParams } = new URL(req.url);
  const action = searchParams.get('action');
  const traceId = createTraceId();
  try {
    const rawBody = await req.text();
    const body = JSON.parse(rawBody.replace(/^\uFEFF/, ''));

    if (action === 'analyze_context_views') {
      const sourceMessageId =
        typeof body.source_message_id === 'string' ? body.source_message_id.trim() : '';
      if (!sourceMessageId) {
        return Response.json({ _error: 'source_message_id가 필요합니다', traceId }, { status: 200 });
      }

      // 분석 대상은 이미 저장된 원본 메시지 한 건으로 한정한다.
      const sourceRows = await supabaseGet(
        `hajun_messages?id=eq.${encodeURIComponent(sourceMessageId)}&select=id,content,msg_type,created_at&limit=1`
      );
      const source = Array.isArray(sourceRows) ? sourceRows[0] : null;
      if (!source || typeof source.content !== 'string') {
        return Response.json({ _error: '분석할 원본 메시지를 찾을 수 없습니다', traceId }, { status: 200 });
      }

      const prompt = buildContextViewAnalysisPrompt({
        sourceMessageId: String(source.id),
        sourceContent: source.content,
        sourceType: typeof source.msg_type === 'string' ? source.msg_type : undefined,
        sourceCreatedAt: typeof source.created_at === 'string' ? source.created_at : undefined,
      });
      // 배포본에는 메스(PC 로컬)가 없다. 없으면 기다리지 않고 바로 안내한다.
      if (!process.env.HERMES_BASE_URL) {
        return Response.json({
          _error: '맥락 뷰 분석은 메스가 연결된 환경에서만 동작합니다. 배포본에서는 사용할 수 없어요.',
          traceId,
        }, { status: 200 });
      }
      const run = await hermesRun({
        prompt,
        source: 'hajun-context-view-analysis',
        timeout_ms: 45_000,
      });
      if (run._error || !run.text) {
        return Response.json({ _error: run._error || 'Hermes 분석 결과가 비어 있습니다', traceId }, { status: 200 });
      }

      // Hermes 응답은 JSON만 허용한다. 저장이나 연결 작업은 이 경로에서 수행하지 않는다.
      const jsonText = run.text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
      let parsed: unknown;
      try {
        parsed = JSON.parse(jsonText);
      } catch {
        return Response.json({
          _error: 'Hermes가 유효한 JSON 분석 결과를 반환하지 않았습니다',
          traceId,
          analysis_text: run.text.slice(0, 4000),
        }, { status: 200 });
      }

      const candidate = parsed as Partial<ContextViewAnalysis>;
      if (
        candidate.source_message_id !== sourceMessageId ||
        !Array.isArray(candidate.assignments) ||
        !Array.isArray(candidate.related_project_refs) ||
        !Array.isArray(candidate.open_questions)
      ) {
        return Response.json({ _error: '분석 결과의 필수 구조가 올바르지 않습니다', traceId }, { status: 200 });
      }

      const assignments = candidate.assignments.filter((item) =>
        !!item &&
        typeof item === 'object' &&
        CONTEXT_VIEW_KEYS.includes(item.view) &&
        typeof item.reason === 'string' &&
        Array.isArray(item.evidence) &&
        item.evidence.every((entry) => typeof entry === 'string') &&
        ['high', 'medium', 'low'].includes(item.confidence)
      );
      if (assignments.length !== candidate.assignments.length) {
        return Response.json({ _error: '분석 결과에 허용되지 않은 View 또는 필드가 있습니다', traceId }, { status: 200 });
      }

      const analysis: ContextViewAnalysis = {
        source_message_id: sourceMessageId,
        assignments,
        unclassified_reason: typeof candidate.unclassified_reason === 'string' ? candidate.unclassified_reason : '',
        related_project_refs: candidate.related_project_refs.filter((item): item is string => typeof item === 'string'),
        open_questions: candidate.open_questions.filter((item): item is string => typeof item === 'string'),
      };
      return Response.json({
        payload: { analysis, hermes_session_id: run.session_id, duration_ms: run.duration_ms },
        traceId,
      }, { status: 200 });
    }


    // Human-only: approve suggested context views as understanding messages that ref the source.
    // Never mutates the source row. Never creates rooms/tables. Skipped views are simply not stored.
    if (action === 'confirm_context_views') {
      const sourceMessageId =
        typeof body.source_message_id === 'string' ? body.source_message_id.trim() : '';
      if (!sourceMessageId) {
        return Response.json({ _error: 'source_message_id가 필요합니다', traceId }, { status: 200 });
      }

      const sourceRows = await supabaseGet(
        `hajun_messages?id=eq.${encodeURIComponent(sourceMessageId)}&select=id,content&limit=1`
      );
      const source = Array.isArray(sourceRows) ? sourceRows[0] : null;
      if (!source || typeof source.id !== 'string') {
        return Response.json({ _error: '원본 메시지를 찾을 수 없습니다', traceId }, { status: 200 });
      }

      const rawConfirmed = Array.isArray(body.confirmed) ? body.confirmed : null;
      if (!rawConfirmed || rawConfirmed.length === 0) {
        return Response.json({ _error: '승인할 View(confirmed)가 비어 있습니다', traceId }, { status: 200 });
      }

      type ConfirmItem = {
        view: ContextViewKey;
        room_key: string;
        reason: string;
        evidence: string[];
        confidence: 'high' | 'medium' | 'low';
      };
      const items: ConfirmItem[] = [];
      for (const row of rawConfirmed) {
        if (!row || typeof row !== 'object') {
          return Response.json({ _error: 'confirmed 항목 형식이 올바르지 않습니다', traceId }, { status: 200 });
        }
        const view = (row as { view?: string }).view;
        const roomKey = typeof (row as { room_key?: string }).room_key === 'string'
          ? (row as { room_key: string }).room_key.trim()
          : '';
        const reason = typeof (row as { reason?: string }).reason === 'string'
          ? (row as { reason: string }).reason.trim()
          : '';
        const evidence = Array.isArray((row as { evidence?: unknown }).evidence)
          ? (row as { evidence: unknown[] }).evidence.filter((e): e is string => typeof e === 'string')
          : [];
        const confidence = (row as { confidence?: string }).confidence;
        if (!view || !CONTEXT_VIEW_KEYS.includes(view as ContextViewKey)) {
          return Response.json({ _error: `허용되지 않은 view: ${String(view)}`, traceId }, { status: 200 });
        }
        if (!roomKey || !isKnownRoomKey(view as ContextViewKey, roomKey)) {
          return Response.json({
            _error: `마당 ${view}에 없는 방 키이거나 방이 지정되지 않았습니다: ${roomKey || '(empty)'}`,
            traceId,
          }, { status: 200 });
        }
        if (!reason) {
          return Response.json({ _error: 'reason이 필요합니다', traceId }, { status: 200 });
        }
        if (!confidence || !['high', 'medium', 'low'].includes(confidence)) {
          return Response.json({ _error: 'confidence가 올바르지 않습니다', traceId }, { status: 200 });
        }
        items.push({
          view: view as ContextViewKey,
          room_key: roomKey,
          reason,
          evidence,
          confidence: confidence as 'high' | 'medium' | 'low',
        });
      }

      const created: Array<Record<string, unknown>> = [];
      const errors: string[] = [];
      for (const item of items) {
        const resolved = await getRoomByKeys(item.view, item.room_key);
        if ('_error' in resolved) {
          errors.push(`${item.view}/${item.room_key}: ${resolved._error}`);
          continue;
        }
        const contentLines = [
          `[맥락 View 승인] ${item.view} / ${item.room_key}`,
          item.reason,
          item.evidence.length ? `근거: ${item.evidence.join(' · ')}` : '',
          `확신도: ${item.confidence}`,
          `원본: ${sourceMessageId}`,
        ].filter(Boolean);
        const saved = await insertHajunMessage({
          room_id: resolved.room.id,
          author_type: 'human',
          author_name: 'user',
          msg_type: 'understanding',
          content: contentLines.join('\n'),
          ref_ids: [sourceMessageId],
          metadata: {
            entity_type: 'context_view_link',
            view: item.view,
            room_key: item.room_key,
            source_message_id: sourceMessageId,
            reason: item.reason,
            evidence: item.evidence,
            confidence: item.confidence,
            confirmed_by_human: true,
            confirmed_at: new Date().toISOString(),
          },
        });
        if (saved._error) {
          errors.push(`${item.view}/${item.room_key}: ${saved._error}`);
          continue;
        }
        const row = (saved.data?.[0] || null) as Record<string, unknown> | null;
        if (row) created.push(row);
      }

      if (created.length === 0) {
        return Response.json({
          _error: errors.join(' | ') || '승인 View 저장에 실패했습니다',
          traceId,
        }, { status: 200 });
      }

      return Response.json({
        payload: {
          source_message_id: sourceMessageId,
          created,
          created_count: created.length,
          errors: errors.length ? errors : undefined,
        },
        traceId,
      }, { status: 200 });
    }

    if (action === 'post_message') {
      let { room_id, author_type, author_name, msg_type, content, ref_ids = [], metadata, yard_key, room_key } = body as {
        room_id?: string; yard_key?: string; room_key?: string; author_type?: string; author_name?: string;
        msg_type?: string; content?: string; ref_ids?: string[]; metadata?: Record<string, unknown>;
      };
      if (!room_id && yard_key && room_key) {
        const resolved = await getRoomByKeys(yard_key, room_key);
        if ('_error' in resolved) return Response.json({ _error: resolved._error, traceId }, { status: 200 });
        room_id = resolved.room.id;
      }
      const validAuthors = ['human', 'ai'];
      const validTypes = ['doc_injection', 'understanding', 'question', 'answer', 'decision', 'issue', 'work_result'];
      if (!room_id || !author_type || !validAuthors.includes(author_type) || !author_name || !msg_type || !validTypes.includes(msg_type) || !content?.trim()) {
        return Response.json({ _error: 'room_id, author_type, author_name, msg_type, content가 필요합니다', traceId }, { status: 200 });
      }
      if (!Array.isArray(ref_ids)) return Response.json({ _error: 'ref_ids는 배열이어야 합니다', traceId }, { status: 200 });
      const safeMetadata = isProductMetadata(metadata) ? metadata : undefined;
      const entityType = typeof safeMetadata?.entity_type === 'string' ? safeMetadata.entity_type : '';
      const internalCode = typeof safeMetadata?.internal_code === 'string' ? safeMetadata.internal_code : '';
      if (internalCode && (entityType === 'product_candidate' || entityType === 'listing_published')) {
        const existing = await supabaseGet(
          `hajun_messages?metadata->>entity_type=eq.${entityType}` +
            `&metadata->>internal_code=eq.${encodeURIComponent(internalCode)}` +
            `&order=created_at.desc&limit=1`
        );
        if (Array.isArray(existing) && existing.length > 0) {
          if (entityType === 'listing_published') {
            return Response.json(
              { _error: `이미 게시 완료된 상품입니다: ${internalCode}`, payload: existing[0], duplicate: true, traceId },
              { status: 200 }
            );
          }
          return Response.json(
            { payload: existing[0], duplicate: true, traceId },
            { status: 200 }
          );
        }
      }
      const saved = await insertHajunMessage({
        room_id, author_type, author_name, msg_type, content: content.trim(), ref_ids,
        ...(safeMetadata ? { metadata: safeMetadata } : {}),
      });
      if (saved._error) return Response.json({ _error: saved._error, traceId }, { status: 200 });
      const savedMessage = (saved.data?.[0] || null) as Record<string, unknown> | null;
      let listingDraft: Record<string, unknown> | null = null;
      if (
        savedMessage &&
        msg_type === 'decision' &&
        safeMetadata?.entity_type === 'product_validation_decision' &&
        safeMetadata?.decision === 'pass'
      ) {
        listingDraft = await ensureListingDraftFromPass({ decisionMessage: savedMessage, ref_ids, safeMetadata });
      }
      return Response.json({ payload: savedMessage, listing_draft: listingDraft, traceId }, { status: 200 });
    }

    if (action === 'ai_respond') {
      const { room_id, ref_ids = [] } = body as { room_id?: string; ref_ids?: string[] };
      if (!room_id) return Response.json({ _error: 'room_id 필요', traceId }, { status: 200 });
      if (!GROQ_KEY && !GEMINI_KEY) {
        return Response.json({ _error: 'GROQ_API_KEY 또는 GEMINI_API_KEY 필요', traceId }, { status: 200 });
      }
      const messages = await supabaseGet(`hajun_messages?room_id=eq.${room_id}&order=created_at.desc&limit=20`);
      const all = Array.isArray(messages) ? messages : [];
      const byId = new Map(all.map((m: { id: string }) => [m.id, m]));
      const refSet = new Set(Array.isArray(ref_ids) ? ref_ids.filter(Boolean) : []);
      const prioritized: typeof all = [];
      for (const id of refSet) {
        const hit = byId.get(id);
        if (hit) prioritized.push(hit);
      }
      for (const m of all) {
        if (!refSet.has((m as { id: string }).id)) prioritized.push(m);
      }
      const threadRaw = [...prioritized].slice(0, 16).reverse();
      const threadResult = filterMojibakeForAIInput(threadRaw);
      const thread: FilteredMessage[] = threadResult.messages;
      const prompt = [
        '당신은 하준아이 마당의 방에 참여한 AI(HajunAI)입니다.',
        '아래 방 기록과 참조 메시지만 근거로 한국어로 답하세요.',
        '문장이 중간에 끊기지 않게 끝까지 완성하세요. 필요하면 여러 문단으로 충분히 설명해도 됩니다.',
        '확인되지 않은 추측은 하지 마세요. 과도한 마크다운 목록은 피하세요.',
        refSet.size
          ? `우선 참조할 메시지 ID: ${[...refSet].join(', ')} — 이 글을 중심으로 답하세요.`
          : '특정 참조 없음 — 최근 방 기록 전체를 보고 답하세요.',
        threadResult.excludedCount > 0
          ? `[참고: 방 기록 중 ${threadResult.excludedCount}건이 인코딩 오염으로 AI 입력에서 격리되었습니다.]`
          : '',
        '=== 방 기록 ===',
        thread
          .map((m: FilteredMessage) => {
            const mark = (m.id as string | undefined) && refSet.has(m.id as string) ? '★참조 ' : '';
            return `${mark}[${m.author_name}/${m.msg_type}] ${m.content}`;
          })
          .join('\n'),
        '=== 답변 (완전한 문장으로 끝낼 것) ===',
      ].join('\n');
      const aiResult = await callGroqWithFallback(prompt, { temperature: 0.35, max_tokens: 2500 });
      if (aiResult._error || !aiResult.text) {
        return Response.json({ _error: `AI 호출 실패: ${aiResult._error || '빈 응답'}`, traceId }, { status: 200 });
      }
      const aiContent = aiResult.text.trim();
      const saved = await insertHajunMessage({
        room_id,
        author_type: 'ai',
        author_name: 'HajunAI',
        msg_type: 'answer',
        content: aiContent,
        ref_ids: Array.isArray(ref_ids) ? ref_ids : [],
      });
      if (saved._error) return Response.json({ _error: saved._error, traceId }, { status: 200 });
      return Response.json({ payload: saved.data?.[0] || null, traceId }, { status: 200 });
    }

    if (action === 'update_context') {
      const { id, ...fields } = body;
      if (!id) return Response.json({ _error: 'id 필요', traceId }, { status: 200 });
      const data = await supabasePatch('dev_contexts', id, { ...fields, updated_at: new Date().toISOString() });
      return Response.json({ payload: data[0] || null, traceId });
    }

    if (action === 'chat') {
      const { message, history = [], owner_key = '' } = body as {
        message: string; history: Array<{ role: string; content: string }>; owner_key?: string;
      };
      if (!message || typeof message !== 'string' || message.trim() === '') {
        return Response.json({ _error: '메시지가 비어있습니다', traceId }, { status: 200 });
      }
      if (hasMojibake(message.trim())) {
        return Response.json({ _error: '입력 메시지 인코딩 오염 감지 (모지바케). 원본 보존을 위해 처리 보류.', traceId }, { status: 200 });
      }
      if (!process.env.NVIDIA_API_KEY && !process.env.NIM_API_KEY && !GROQ_KEY && !GEMINI_KEY) {
        return Response.json({ _error: 'NVIDIA_API_KEY / GROQ_API_KEY / GEMINI_API_KEY 중 하나 필요', traceId }, { status: 200 });
      }
      const [contextSummary, mindWorldSummary, opportunities, understandingResult] = await Promise.all([
        fetchContextSummary(), fetchMindWorldSummary(), fetchOpportunities(owner_key, corehubTokenFromRequest(req)), fetchUnderstanding(),
      ]);
      const understandingText: string = understandingResult.understanding || '';
      const knowledge_unit_ids: string[] = understandingResult.knowledge_unit_ids || [];

      // 원본 메시지 기록 (최근 10건, 원본 ID 및 내용 일부 포함)
      const rawRecentMsgs = await supabaseGet(
        'hajun_messages?order=created_at.desc&limit=10&select=id,author_type,author_name,msg_type,content,created_at'
      );
      const recentMessagesRaw: Array<{ id: string; author_type: string; author_name: string; msg_type: string; content: string; created_at: string }> = Array.isArray(rawRecentMsgs)
        ? rawRecentMsgs.map((m: Record<string, unknown>) => ({
            id: String(m.id || ''),
            author_type: String(m.author_type || ''),
            author_name: String(m.author_name || ''),
            msg_type: String(m.msg_type || ''),
            content: String(m.content || ''),
            created_at: String(m.created_at || ''),
          }))
        : [];
      const recentMessagesResult = filterMojibakeForAIInput(recentMessagesRaw);
      const recentMessages: FilteredMessage[] = recentMessagesResult.messages;

      // 하준아이 순수 대화 — Hermes Phase 0 판단 개입 없음 (도구 사용 능력 없음)
      const systemPrompt = buildChatSystemPrompt({
        contextSummary,
        mindWorldSummary,
        understandingText: understandingText || null,
      });
      const groqResult = await callGroq(systemPrompt, message.trim(), history);
      if (groqResult._error) return Response.json({ _error: groqResult._error, traceId }, { status: 200 });
      const { reply, observations } = parseReply(groqResult.text || '');
      if (opportunities.ids.length > 0) consumeOpportunities(opportunities.ids, 'shown', corehubTokenFromRequest(req), owner_key);


      // 메스(Hermes) 보조 분석 — 하준아이의 이해를 보완함 (선택적, 실패해도 하준아이 응답 유지)
      let hermesInsight = '';
      // 배포본에는 메스(PC 로컬)가 없다. HERMES_BASE_URL이 있을 때만 보조 분석을 기다린다.
      if (process.env.HERMES_BASE_URL) try {
        const hermesResult = await hermesRun({
          prompt: `[HajunAI 대화 맥락]
사용자 메시지 (현재 입력): "${message.trim()}"
HajunAI 응답 (현재 응답): "${reply}"

[참조 맥락 정보 - HajunCore 시스템에서 생성]
- contextSummary (개발 진행 맥락): ${contextSummary || '없음'}
- understandingText (기존 이해 데이터): ${understandingText || '없음'}
- knowledge_unit_ids (지식 단위 ID 목록): ${knowledge_unit_ids.length > 0 ? knowledge_unit_ids.join(', ') : '없음'}
- recentMessages (원본 메시지 최근 10건): ${recentMessages.length > 0 ? recentMessages.map(m => `[${String(m.created_at).slice(0,16)}] ${String(m.author_type)}/${String(m.msg_type)} id=${String(m.id)} "${String(m.content).slice(0,200)}"`).join(' | ') : '없음'}
${recentMessagesResult.excludedCount > 0 ? `[참고: 원본 메시지 중 ${recentMessagesResult.excludedCount}건이 인코딩 오염으로 Hermes 입력에서 격리되었습니다.]` : ''}

[BRAINPOOL 정본 역할 기준 - HajunCore와 동일 참조]
정본 권위: BRAINPOOL FOUNDATION DIRECTIVE v1.0 (철학, 상위) > BRAINPOOL_MASTER_PROMPT v2.0 (구현, 하위)

역할 (정본 기준):
- CoreNull: 공간·View·스위치 (마당·거실·방·서재, Message CRUD)
- CoreChat: 맥락으로 해석 (대화 흐름·세션·참여 관계)
- CoreRing: 언어·의미 레이어 (번역·채팅=학습)
- CoreHub: 정본 미확정 (MASTER_PROMPT v2 §3 System Roles에 없음. 코드에서 "판단·공통 연결 허브"로 정의됨)
- HajunAI: 관제이자 핵심 두뇌, 도구 사용·실행 능력 없음, 대화와 맥락 관제만 담당
- CoreRing → Mind 연결: 의도적 보류 중 (CORENULL_STATUS.md line 62 "CoreChat·CoreRing 연동 고도화" 미완료, line 76 우선순위 3위. 장애 아님)
- 흐름: CoreRing 점수 → CoreHub 이벤트 생성 → HajunAI 재활용·재생산

정본에 없는 내용은 추측으로 확정하지 않음.

[메스에게]
HajunCore의 답변을 검증하는 데 그치지 마라.
동일한 정본과 원본을 독립적으로 탐색하고 이해하라.
HajunCore의 해석이 틀렸다면 지적하고, 메스 자신의 해석이 틀렸다면 그것도 수정하라.
두 이해가 다르면 차이를 보존하고 근거를 제시하라.
최종 판단은 사용자에게 맡긴다.

위 내용은 HajunCore가 현재 참조하는 맥락 정보입니다.
사용자 메시지와 HajunAI 응답, 그리고 위의 맥락 정보를 바탕으로 BRAINPOOL 세계에서 추가로 확인해야 할 사항이나 문제점을 분석해 주세요.
참조 맥락 정보가 비어 있다면, 사용자 메시지와 HajunAI 응답만으로 분석해 주세요.`,
          source: 'hajun-chat-consultation',
          timeout_ms: 15_000,
        });
        if (!hermesResult._error && hermesResult.text) {
          hermesInsight = hermesResult.text.trim();
        }
      } catch {
        // Hermes 호출 실패 시 하준아이 응답만 유지
      }

      const finalReply = hermesInsight
        ? `${reply}\n\n[메스 보조 분석]\n${hermesInsight}`
        : reply;

      saveConversation({
        source_ai: 'HajunAI',
        original_message: `[사용자] ${message}\\n[HajunAI] ${finalReply}`,
        summary: finalReply.slice(0, 100),
        keywords: ['chat', 'hajunai'],
      });
      return Response.json({
        reply: finalReply,
        observations,
        traceId,
      });
    }

    if (action === 'synthesize_context') {
      const result = await synthesizeUnderstandingFromKnowledge();
      if (result._error) return Response.json({ _error: result._error, traceId }, { status: 200 });
      return Response.json({ payload: result, traceId }, { status: 200 });
    }

    if (action === 'summarize_context') {
      return Response.json({ _error: 'synthesize_context를 사용하세요.', traceId }, { status: 200 });
    }

    if (action === 'suggest_listing_title') {
      const { internal_code, room_id } = body as { internal_code?: string; room_id?: string };
      if (!internal_code || typeof internal_code !== 'string') {
        return Response.json({ _error: 'internal_code 필요', traceId }, { status: 200 });
      }

      const productMsgs = await getProductMessages(internal_code);
      if (productMsgs?._error) {
        return Response.json({ _error: productMsgs._error, traceId }, { status: 200 });
      }
      const samples = (Array.isArray(productMsgs) ? productMsgs : []).slice(0, 5);

      const nameCandidates: string[] = [];
      for (const m of samples) {
        const meta = (m.metadata || {}) as Record<string, unknown>;
        for (const key of ['name', 'product_name', 'title_draft'] as const) {
          const v = meta[key];
          if (typeof v === 'string' && v.trim()) nameCandidates.push(v.trim());
        }
        const c = typeof m.content === 'string' ? m.content : '';
        const fromContent =
          c.match(/상품명\s*[:：]?\s*([^\n]+)/)?.[1]?.trim() ||
          c.match(/제품명\s*[:：]?\s*([^\n]+)/)?.[1]?.trim() ||
          c.match(/제품명\s*\n([^\n]+)/)?.[1]?.trim() ||
          '';
        if (fromContent) nameCandidates.push(fromContent);
      }

      const cleanBase = (s: string) =>
        s
          .replace(/온채널|onchannel/gi, '')
          .replace(/\bCH\d{5,}\b/gi, '')
          .replace(/[|｜]/g, ' ')
          .replace(/\s*[-–—·]+\s*$/g, '')
          .replace(/^\s*[-–—·]+\s*/g, '')
          .replace(/\s{2,}/g, ' ')
          .trim();

      const bases = nameCandidates
        .map(cleanBase)
        .filter((s) => s.length >= 6)
        .filter((s, i, arr) => arr.indexOf(s) === i);

      const primary = bases[0] || '';
      const productText = samples
        .map((m: { content?: string }) => (m.content || '').slice(0, 1200))
        .join('\n')
        .slice(0, 3000);

      const buildVariants = (src: string): string[] => {
        const out: string[] = [];
        const ph = src
          .split(/\s+/)
          .map((p) => p.replace(/[-\/·–—]+$/g, '').replace(/^[-/·–—]+/g, '').trim())
          .filter((p) => p.length >= 1 && !/^(온채널|onchannel)$/i.test(p));
        if (ph.length === 0) return out;

        const push = (arr: string[]) => {
          const s = arr.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
          if (s.length >= 14 && s.length <= 55 && !out.includes(s)) out.push(s);
        };

        push(ph);
        if (ph.length >= 4) push([...ph.slice(2), ...ph.slice(0, 2)]);
        const setIdx = ph.findIndex((p) => /세트|종|매입|개입|구성/.test(p));
        if (setIdx > 0) push([ph[setIdx], ...ph.filter((_, i) => i !== setIdx)]);
        const useIdx = ph.findIndex((p) => /(용|차량|남성|여성|유아|아동)/.test(p));
        if (useIdx > 0) push([ph[useIdx], ...ph.filter((_, i) => i !== useIdx)]);
        if (ph.length >= 6) {
          push([...ph.slice(0, 3), ...ph.slice(-3)]);
          push([...ph.slice(0, 4), ...ph.slice(-2)]);
        }
        if (ph.length >= 6) push(ph.slice(0, 6));
        if (ph.length >= 5) push(ph.slice(0, 5));
        return out;
      };

      let suggestions = buildVariants(primary);
      for (const b of bases.slice(1, 3)) {
        for (const v of buildVariants(b)) {
          if (suggestions.length >= 6) break;
          if (!suggestions.includes(v)) suggestions.push(v);
        }
      }

      try {
        if (primary && GROQ_KEY) {
          const prompt = [
            '쿠팡 상품명 카피라이터. 아래 원문 상품명을 바탕으로 서로 다른 판매 상품명 4개.',
            '규칙: 28~50자, 명사 나열, 끝말 완전, 원문 단어만 사용, 서로 다른 순서/강조.',
            '금지: 원문 앞부분만 자르기, 온채널, 코드, 잘린 단어.',
            '출력: 1. 2. 3. 4. 만.',
            `원문: ${primary}`,
            productText ? `부가: ${productText}` : '',
          ].filter(Boolean).join('\n');
          const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${GROQ_KEY}` },
            body: JSON.stringify({
              model: GROQ_MODEL || 'llama-3.1-8b-instant',
              messages: [{ role: 'user', content: prompt }],
              temperature: 0.7,
              max_tokens: 400,
            }),
            signal: AbortSignal.timeout(10_000),
          });
          if (res.ok) {
            const data = await res.json();
            const text = (data.choices?.[0]?.message?.content || '').trim();
            const isIncomplete = (s: string) => /[-–—·]$/.test(s.trim()) || /\s[가-힣a-zA-Z]{1}$/.test(s.trim());
            const aiOnes = text
              .split('\n')
              .map((line: string) =>
                line
                  .replace(/^\s*\d+[.)]\s*/, '')
                  .replace(/온채널|onchannel/gi, '')
                  .replace(/\s+/g, ' ')
                  .trim()
              )
              .filter((line: string) => line.length >= 20 && line.length <= 55)
              .filter((line: string) => !isIncomplete(line));

            for (const a of aiOnes) {
              if (suggestions.length >= 5) break;
              if (!suggestions.includes(a)) suggestions.push(a);
            }
          }
        }
      } catch { /* AI optional */ }

      const tooSimilar = (a: string, b: string) => {
        if (a === b) return true;
        const na = a.replace(/\s+/g, '');
        const nb = b.replace(/\s+/g, '');
        if (na.includes(nb) || nb.includes(na)) return na.length > 10 && nb.length > 10;
        const ta = new Set(na.split(''));
        const tb = new Set(nb.split(''));
        let inter = 0;
        for (const ch of ta) if (tb.has(ch)) inter++;
        return inter / (ta.size + tb.size - inter || 1) > 0.9;
      };

      const final: string[] = [];
      for (const s of suggestions) {
        let t = s.replace(/\s+/g, ' ').replace(/온채널|onchannel/gi, '').trim();
        t = t.replace(/\s*[-–—·]+\s*$/g, '').trim();
        if (t.length < 14 || t.length > 55) continue;
        if (/[-–—·]$/.test(t)) continue;
        if (final.some((f) => tooSimilar(f, t))) continue;
        final.push(t);
        if (final.length >= 5) break;
      }

      if (final.length === 0 && primary) final.push(primary.slice(0, 55));
      if (final.length === 0) {
        return Response.json({
          _error: '상품명 추천 실패: 원문 상품명을 찾지 못했습니다.',
          traceId,
        }, { status: 200 });
      }

      const shortCode = internal_code.replace(/^onchannel:/i, '');
      if (room_id) {
        await insertHajunMessage({
          room_id,
          author_type: 'ai',
          author_name: 'HajunAI',
          msg_type: 'answer',
          content: `상품명 추천 (${shortCode})\n${final.map((s, i) => `${i + 1}. ${s}`).join('\n')}`,
          ref_ids: [],
          metadata: {
            entity_type: 'listing_title_suggestion',
            internal_code,
            suggestions: final,
            decided_by: 'ai_suggest_only',
          },
        });
      }

      return Response.json({
        payload: { internal_code, suggestions: final },
        traceId,
      }, { status: 200 });
    }

    return Response.json({ _error: `Unknown POST action: ${action}`, traceId }, { status: 200 });
  } catch (e) {
    return Response.json({ _error: e instanceof Error ? e.message : String(e), traceId }, { status: 200 });
  }
}
