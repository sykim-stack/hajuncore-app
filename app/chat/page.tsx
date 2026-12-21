'use client';
import { useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import Sidebar from '@/components/Sidebar';
import { MSG_TYPE_LABEL } from '@/types/hajun';
import { CONTEXT_VIEW_DEFINITIONS, KNOWN_YARD_ROOMS, suggestRoomKeyForView, type ContextViewAnalysis, type ContextViewKey } from '@/lib/hajunContextViews';

type HermesInfo = {
  hasActionUnit: boolean;
  candidates: string[];
  primary?: string;
};

type HermesExec = {
  session_id: string;
  status: string;
  duration_ms?: number;
  tokens?: number;
};

type Message = {
  role: 'user' | 'assistant';
  content: string;
  observations?: string[];
  /** Phase 1: 제안만. 실행은 사람 승인 후 기존 경로. */
  hermes?: HermesInfo;
  /**
   * 메스(Hermes Agent)가 이 PC에서 실제로 실행한 결과.
   * 사람이 「메스에게 실행」을 누른 경우에만 붙는다. 자동 실행 없음.
   */
  exec?: HermesExec;
};

type ContextDraft = {
  last_task: string;
  summary: string;
  next_action: string;
  current_problems: string;
};

type YardOpt = { key: string; name?: string };
type RoomOpt = { key: string; name?: string; id?: string };
type RoomMessage = {
  id: string;
  content: string;
  author_name?: string;
  author_type?: string;
  msg_type?: string;
  created_at?: string;
};

const STORAGE_KEY = 'hajunai_chat_messages';
/** 메스(Hermes Agent) 실행 세션 — 이어서 시키기 위해 브라우저에만 보관한다. DB 저장 아님. */
const EXEC_SESSION_KEY = 'hajunai_hermes_session';
const YARD_ALLOW = new Set(['gwanje', 'gaebal', 'brainpool']);

const S: Record<string, CSSProperties> = {
  page:        { display: 'flex', minHeight: '100vh', background: 'var(--bg)' },
  main:        { flex: 1, display: 'flex', flexDirection: 'column', maxHeight: '100vh', overflow: 'hidden', minWidth: 0 },
  header:      { padding: '18px 28px 14px', borderBottom: '1px solid var(--border)', background: 'var(--bg2)', flexShrink: 0 },
  title:       { fontSize: 24, fontWeight: 700, marginBottom: 3 },
  sub:         { fontSize: 13, color: 'var(--text2)', lineHeight: 1.5 },
  body:        { flex: 1, display: 'flex', overflow: 'hidden' },
  messages:    { flex: 1, overflowY: 'auto', padding: '24px 28px', display: 'flex', flexDirection: 'column', gap: 18 },
  text:        { fontSize: 16, color: 'var(--text)', lineHeight: 1.75, whiteSpace: 'pre-wrap', wordBreak: 'break-word' },
  obsBox:      { marginTop: 12, padding: '10px 12px', background: 'rgba(63,185,80,0.07)', border: '1px solid rgba(63,185,80,0.2)', borderRadius: 6 },
  obsLabel:    { fontSize: 13, fontWeight: 700, letterSpacing: 0.3, color: 'var(--accent2)', marginBottom: 7 },
  obsItem:     { fontSize: 14, color: 'var(--text2)', lineHeight: 1.7, paddingLeft: 2 },
  hermesBox:   { marginTop: 12, padding: '12px 14px', background: 'rgba(88,166,255,0.07)', border: '1px solid rgba(88,166,255,0.25)', borderRadius: 6 },
  hermesLabel: { fontSize: 13, fontWeight: 700, letterSpacing: 0.3, color: 'var(--accent)', marginBottom: 7 },
  hermesMeta:  { fontSize: 14, color: 'var(--text2)', lineHeight: 1.65, marginBottom: 10 },
  hermesHint:  { fontSize: 13, color: 'var(--text2)', lineHeight: 1.6, marginBottom: 10 },
  hermesRow:   { display: 'flex', flexWrap: 'wrap', gap: 8 },
  hermesBtn:   { fontSize: 14, minHeight: 40, padding: '8px 12px', background: 'var(--bg3)', border: '1px solid var(--border)', borderRadius: 6, color: 'var(--text)', cursor: 'pointer', fontFamily: 'Noto Sans KR, sans-serif' },
  inputArea:   { padding: '14px 24px 18px', borderTop: '1px solid var(--border)', background: 'var(--bg2)', flexShrink: 0 },
  inputRow:    { display: 'flex', gap: 10, alignItems: 'flex-end' },
  textarea:    { flex: 1, background: 'var(--bg3)', border: '1px solid var(--border)', borderRadius: 8, color: 'var(--text)', padding: '12px 14px', fontSize: 16, outline: 'none', resize: 'none', fontFamily: 'Noto Sans KR, sans-serif', lineHeight: 1.6, minHeight: 52, maxHeight: 160 },
  sendBtn:     { padding: '12px 20px', background: 'var(--accent)', color: '#0D1117', border: 'none', borderRadius: 8, fontWeight: 700, fontSize: 15, cursor: 'pointer', fontFamily: 'Noto Sans KR, sans-serif', flexShrink: 0, minHeight: 52 },
  sendBtnOff:  { background: 'var(--bg3)', color: 'var(--text3)', cursor: 'not-allowed' },
  hint:        { fontSize: 13, color: 'var(--text2)', marginTop: 8 },
  panel:       { width: 340, borderLeft: '1px solid var(--border)', background: 'var(--bg2)', display: 'flex', flexDirection: 'column', flexShrink: 0, overflowY: 'auto' },
  panelHeader: { padding: '16px 20px 12px', borderBottom: '1px solid var(--border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' },
  panelTitle:  { fontSize: 15, fontWeight: 700, color: 'var(--text)', fontFamily: 'Noto Sans KR, sans-serif' },
  panelBody:   { padding: '18px 20px', display: 'flex', flexDirection: 'column', gap: 14, flex: 1 },
  fieldLabel:  { fontSize: 14, fontWeight: 700, letterSpacing: 0.1, color: 'var(--text2)', marginBottom: 5 },
  fieldInput:  { width: '100%', minHeight: 44, background: 'var(--bg3)', border: '1px solid var(--border)', borderRadius: 6, color: 'var(--text)', padding: '9px 12px', fontSize: 15, outline: 'none', fontFamily: 'Noto Sans KR, sans-serif', boxSizing: 'border-box' },
  fieldTA:     { width: '100%', background: 'var(--bg3)', border: '1px solid var(--border)', borderRadius: 6, color: 'var(--text)', padding: '10px 12px', fontSize: 15, outline: 'none', resize: 'vertical', fontFamily: 'Noto Sans KR, sans-serif', lineHeight: 1.65, boxSizing: 'border-box' },
  analyzeBtn:  { width: '100%', minHeight: 44, padding: '10px', background: 'var(--bg3)', border: '1px solid var(--border)', borderRadius: 7, color: 'var(--text)', fontSize: 14, fontWeight: 700, cursor: 'pointer', fontFamily: 'Noto Sans KR, sans-serif' },
  saveBtn:     { width: '100%', minHeight: 48, padding: '11px', background: 'var(--accent2)', border: 'none', borderRadius: 7, color: '#0D1117', fontSize: 15, fontWeight: 700, cursor: 'pointer', fontFamily: 'Noto Sans KR, sans-serif' },
  saveBtnOff:  { background: 'var(--bg3)', color: 'var(--text3)', cursor: 'not-allowed' },
  statusMsg:   { fontSize: 14, lineHeight: 1.55, textAlign: 'center', padding: '6px 0', fontFamily: 'Noto Sans KR, sans-serif' },
  clearBtn:    { background: 'none', border: '1px solid var(--border)', color: 'var(--text2)', borderRadius: 6, padding: '8px 12px', fontSize: 14, cursor: 'pointer', fontFamily: 'Noto Sans KR, sans-serif' },
  section:     { borderTop: '1px solid var(--border)', paddingTop: 14, marginTop: 4 },
  smallBtn:    { fontSize: 14, minHeight: 40, padding: '8px 10px', background: 'var(--bg3)', border: '1px solid var(--border)', borderRadius: 4, color: 'var(--text)', cursor: 'pointer', fontFamily: 'Noto Sans KR, sans-serif' },
  thinking:    { alignSelf: 'flex-start', fontSize: 15, color: 'var(--text2)', fontStyle: 'italic', padding: '6px 0' },
};

function bubbleStyle(role: 'user' | 'assistant'): CSSProperties {
  return {
    maxWidth: '80%',
    alignSelf: role === 'user' ? 'flex-end' : 'flex-start',
    background: role === 'user' ? 'rgba(88,166,255,0.12)' : 'var(--bg2)',
    border: role === 'user' ? '1px solid rgba(88,166,255,0.3)' : '1px solid var(--border)',
    borderRadius: role === 'user' ? '12px 12px 2px 12px' : '12px 12px 12px 2px',
    padding: '10px 14px',
  };
}

function roleLabelStyle(role: 'user' | 'assistant'): CSSProperties {
  return {
    fontSize: 13, fontWeight: 700, letterSpacing: 0.2, textTransform: 'uppercase',
    color: role === 'user' ? 'var(--accent)' : 'var(--accent2)',
    fontFamily: 'Noto Sans KR, sans-serif', marginBottom: 6,
  };
}

const INIT_MESSAGE: Message = {
  role: 'assistant',
  content:
    '안녕하세요. 마당 원본을 이해하고 대화하는 HajunAI입니다.\n' +
    '창에만 적은 말은 세션 한도이고, 남길 내용은 오른쪽 「마당에 남기기」로 원본이 됩니다.',
};

const EMPTY_DRAFT: ContextDraft = { last_task: '', summary: '', next_action: '', current_problems: '' };

const MSG_TYPES = [
  { value: 'understanding', label: '이해/정리' },
  { value: 'decision', label: '결정·방향' },
  { value: 'issue', label: '문제·이슈' },
  { value: 'doc_injection', label: '문서·자료' },
  { value: 'work_result', label: '작업 결과' },
];

function loadMessages(): Message[] {
  if (typeof window === 'undefined') return [INIT_MESSAGE];
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [INIT_MESSAGE];
    const parsed = JSON.parse(raw) as Message[];
    return parsed.length > 0 ? parsed : [INIT_MESSAGE];
  } catch { return [INIT_MESSAGE]; }
}

function saveMessages(msgs: Message[]) {
  if (typeof window === 'undefined') return;
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(msgs)); } catch { /* 무시 */ }
}

function previewMessage(content: string) {
  const text = content.replace(/\s+/g, ' ').trim();
  return text.length > 150 ? `${text.slice(0, 150)}…` : text || '(빈 메시지)';
}

function formatReferenceTime(value?: string) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('ko-KR', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

export default function ChatPage() {
  const [messages, setMessages]   = useState<Message[]>([INIT_MESSAGE]);
  const [hydrated, setHydrated]   = useState(false);
  const [input, setInput]         = useState('');
  const [loading, setLoading]     = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [saving, setSaving]       = useState(false);
  const [draft, setDraft]         = useState<ContextDraft>(EMPTY_DRAFT);
  const [hasDraft, setHasDraft]   = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [panelOpen, setPanelOpen] = useState(false);
  // owner: 사람 단위 Platform Identity (SHARED-OWNER-001, corenull_owner_key).
  // device: 이 기기 식별자. 둘은 분리한다 — device_id를 owner로 쓰지 않는다.
  const [ownerKey, setOwnerKey]   = useState('');
  const [deviceId, setDeviceId]   = useState('');

  const [yards, setYards]           = useState<YardOpt[]>([]);
  const [rooms, setRooms]           = useState<RoomOpt[]>([]);
  const [yardKey, setYardKey]       = useState('gaebal');
  const [roomKey, setRoomKey]       = useState('');
  const [msgType, setMsgType]       = useState('understanding');
  const [yardContent, setYardContent] = useState('');
  const [yardSaving, setYardSaving] = useState(false);
  const [yardStatus, setYardStatus] = useState('');
  const [lastSavedSourceId, setLastSavedSourceId] = useState('');
  const [viewAnalysis, setViewAnalysis] = useState<ContextViewAnalysis | null>(null);
  const [viewAnalysisStatus, setViewAnalysisStatus] = useState('');
  const [viewAnalysisLoading, setViewAnalysisLoading] = useState(false);
  const [viewConfirmMap, setViewConfirmMap] = useState<Record<string, { selected: boolean; room_key: string }>>({});
  const [viewConfirmSaving, setViewConfirmSaving] = useState(false);
  const [viewConfirmStatus, setViewConfirmStatus] = useState('');
  const [synthAfter, setSynthAfter] = useState(true);
  const [roomMessages, setRoomMessages] = useState<RoomMessage[]>([]);
  const [roomMessagesLoading, setRoomMessagesLoading] = useState(false);
  const [roomMessagesError, setRoomMessagesError] = useState('');
  const [selectedRefIds, setSelectedRefIds] = useState<string[]>([]);
  const [showRefPicker, setShowRefPicker] = useState(false);

  // Phase 1: 이해갱신 승인 (Option A)
  const [showUnderstandingConfirm, setShowUnderstandingConfirm] = useState(false);
  const [currentUnderstanding, setCurrentUnderstanding] = useState<string | null>(null);
  const [understandingLoading, setUnderstandingLoading] = useState(false);
  const [resynthLoading, setResynthLoading] = useState(false);

  // Phase 1: connect proposal (hint only, no write)
  const [showConnectHint, setShowConnectHint] = useState(false);
  const [connectUnderstanding, setConnectUnderstanding] = useState<string | null>(null);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [connectLoading, setConnectLoading] = useState(false);

  // 메스(실행) — 제안과 분리된 상태. 사람이 버튼을 눌러야만 채워진다.
  const [runLoading, setRunLoading]       = useState(false);
  const [execSessionId, setExecSessionId] = useState('');
  /** 이 PC에서 메스가 실제로 닿는가. 닿지 않으면 실행 버튼을 렌더하지 않는다. */
  const [hermesReachable, setHermesReachable] = useState(false);

  const bottomRef    = useRef<HTMLDivElement>(null);
  const textareaRef  = useRef<HTMLTextAreaElement>(null);

  /**
   * 메스가 닿는지 먼저 확인한다. 배포본(Vercel)에는 127.0.0.1:9119 가 없으므로
   * 거기서는 눌러도 실패하는 버튼을 아예 보여주지 않는다. 로컬 dev 에서만 나타난다.
   */
  useEffect(() => {
    let alive = true;
    fetch('/api/hermes')
      .then((r) => r.json())
      .then((j) => { if (alive) setHermesReachable(j?.payload?.reachable === true); })
      .catch(() => { if (alive) setHermesReachable(false); });
    return () => { alive = false; };
  }, []);
  const selectedRoomId = rooms.find((room) => room.key === roomKey)?.id || '';
  const selectableRoomMessages = roomMessages.slice(-80).reverse();
  const selectedRoomMessages = selectedRefIds
    .map((id) => roomMessages.find((message) => message.id === id))
    .filter((message): message is RoomMessage => Boolean(message));

  useEffect(() => {
    setMessages(loadMessages());
    setHydrated(true);
    let storedDeviceId = localStorage.getItem('device_id');
    if (!storedDeviceId) {
      storedDeviceId = 'device_' + crypto.randomUUID();
      localStorage.setItem('device_id', storedDeviceId);
    }
    setDeviceId(storedDeviceId);
    // owner_key는 CoreNull과 같은 키에서만 읽는다. 없으면 owner 미연결 상태로 두고
    // device_id로 폴백하지 않는다 (같은 사람이 앱마다 다른 owner가 되는 문제 방지).
    // 채팅은 device 식별만으로 계속 동작하고, CoreHub opportunities 조회는
    // owner_key가 있을 때만 서버에서 수행된다.
    setOwnerKey(localStorage.getItem('corenull_owner_key')?.trim() || '');
  }, []);

  useEffect(() => { if (hydrated) saveMessages(messages); }, [messages, hydrated]);
  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [messages, loading]);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch('/api/hajun?action=yard_list');
        const json = await res.json();
        const list = (json.payload || []) as Array<{ key?: string; name?: string }>;
        const filtered = list
          .filter((y) => y.key && YARD_ALLOW.has(y.key))
          .map((y) => ({ key: y.key as string, name: y.name }));
        setYards(filtered.length ? filtered : [
          { key: 'gwanje', name: '관제' },
          { key: 'gaebal', name: '개발' },
          { key: 'brainpool', name: '브라이언풀' },
        ]);
      } catch {
        setYards([
          { key: 'gwanje', name: '관제' },
          { key: 'gaebal', name: '개발' },
          { key: 'brainpool', name: '브라이언풀' },
        ]);
      }
    })();
  }, []);

  useEffect(() => {
    if (!yardKey) return;
    (async () => {
      setRooms([]);
      setRoomKey('');
      try {
        const res = await fetch(`/api/hajun?action=room_list&yard=${encodeURIComponent(yardKey)}`);
        const json = await res.json();
        const list = (json.payload?.rooms || []) as Array<{ key?: string; name?: string; id?: string }>;
        const opts = list.filter((r) => r.key).map((r) => ({ key: r.key as string, name: r.name, id: r.id }));
        setRooms(opts);
        if (opts[0]) setRoomKey(opts[0].key);
      } catch { /* ignore */ }
    })();
  }, [yardKey]);

  useEffect(() => {
    setRoomMessages([]);
    setSelectedRefIds([]);
    setRoomMessagesError('');
    setShowRefPicker(false);
    if (!selectedRoomId) {
      setRoomMessagesLoading(false);
      return;
    }

    const controller = new AbortController();
    setRoomMessagesLoading(true);
    (async () => {
      try {
        const res = await fetch(`/api/hajun?action=view_room&room_id=${encodeURIComponent(selectedRoomId)}`, {
          signal: controller.signal,
        });
        const json = await res.json();
        if (!res.ok || json?._error) throw new Error(json?._error || `HTTP ${res.status}`);
        const fetched = Array.isArray(json?.payload?.messages) ? json.payload.messages as RoomMessage[] : [];
        setRoomMessages(fetched.filter((message) =>
          message && typeof message.id === 'string' && typeof message.content === 'string'
        ));
      } catch (e) {
        if (!controller.signal.aborted) {
          setRoomMessagesError(`기존 메시지를 불러오지 못했습니다: ${e instanceof Error ? e.message : String(e)}`);
        }
      } finally {
        if (!controller.signal.aborted) setRoomMessagesLoading(false);
      }
    })();
    return () => controller.abort();
  }, [selectedRoomId]);

  const handleInput = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setInput(e.target.value);
    const ta = e.target;
    ta.style.height = 'auto';
    ta.style.height = Math.min(ta.scrollHeight, 140) + 'px';
  };

  const send = async () => {
    const msg = input.trim();
    if (!msg || loading) return;
    /*
     * 「메스:」 로 시작하면 Groq 이 아니라 이 PC의 메스에게 실행시킨다.
     * Groq 은 파일 시스템에 접근할 수 없다 — 이 PC의 일은 메스만 할 수 있다.
     */
    const hermesMatch = msg.match(/^메스\s*[:：]\s*([\s\S]*)$/);
    if (hermesMatch) {
      const task = hermesMatch[1].trim();
      setInput('');
      if (!task) {
        setMessages(prev => [...prev, {
          role: 'assistant',
          content: '「메스:」 뒤에 시킬 일을 적어주세요.\n예) 메스: G:/brainpool-os/doc/status 폴더에 뭐가 있는지 알려줘',
        }]);
        return;
      }
      await runOnHermes(task);
      return;
    }
    const userMsg: Message = { role: 'user', content: msg };
    const nextMessages = [...messages, userMsg];
    setMessages(nextMessages);
    setInput('');
    if (textareaRef.current) textareaRef.current.style.height = '44px';
    setLoading(true);
    const history = nextMessages.slice(1).slice(-10).map((m) => ({ role: m.role, content: m.content }));
    try {
      const res  = await fetch('/api/hajun?action=chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: msg, history, owner_key: ownerKey, device_id: deviceId }),
      });
      const json = await res.json();
      if (json._error) {
        setMessages(prev => [...prev, { role: 'assistant', content: json._error === 'hajunai_private' ? (json.message || '로그인이 만료됐어요. 아래 안내에서 다시 로그인해 주세요.') : `오류: ${json._error}` }]);
      } else {
        const hermesRaw = json.hermes;
        const hermes: HermesInfo | undefined =
          hermesRaw && typeof hermesRaw === 'object'
            ? {
                hasActionUnit: !!hermesRaw.hasActionUnit,
                candidates: Array.isArray(hermesRaw.candidates)
                  ? hermesRaw.candidates.map(String)
                  : [],
                primary: hermesRaw.primary ? String(hermesRaw.primary) : undefined,
              }
            : undefined;
        setMessages(prev => [...prev, {
          role: 'assistant',
          content: json.reply || '(응답 없음)',
          observations: Array.isArray(json.observations) && json.observations.length > 0
            ? json.observations : undefined,
          hermes,
        }]);
      }
    } catch (e) {
      setMessages(prev => [...prev, { role: 'assistant', content: `네트워크 오류: ${e instanceof Error ? e.message : String(e)}` }]);
    } finally { setLoading(false); }
  };

  /**
   * 사람이 버튼을 누를 때만 실행된다. 제안이 아니라 실행이다.
   * 답을 만드는 주체가 Groq 이 아니라 이 PC의 메스(Hermes Agent)라는 점이 send() 와 다르다.
   * session_id 를 브라우저에 남겨 다음 실행이 같은 대화를 이어간다.
   */
  const runOnHermes = async (override?: string) => {
    const msg = (override ?? input).trim();
    if (!msg || runLoading) return;
    const sessionId = execSessionId || localStorage.getItem(EXEC_SESSION_KEY) || '';
    setMessages(prev => [...prev, { role: 'user', content: msg }]);
    setInput('');
    if (textareaRef.current) textareaRef.current.style.height = '44px';
    setRunLoading(true);
    try {
      const res = await fetch('/api/hermes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: msg, session_id: sessionId || undefined }),
      });
      const json = await res.json();
      if (json._error) {
        setMessages(prev => [...prev, {
          role: 'assistant',
          content: json._error === 'hajunai_private' ? (json.message || '로그인이 만료됐어요. 아래 안내에서 다시 로그인해 주세요.') : `메스 실행 오류: ${json._error}\n(메스가 설치된 PC에서 연 화면에서만 동작합니다. 배포본에는 메스가 없습니다.)`,
        }]);
        return;
      }
      const p = json.payload || {};
      // 이어가기에는 소켓 종료 후에도 유효한 저장 세션 ID만 사용한다.
      const handle = p.stored_session_id;
      if (typeof handle === 'string' && handle.trim()) {
        setExecSessionId(handle);
        localStorage.setItem(EXEC_SESSION_KEY, handle);
      }
      setMessages(prev => [...prev, {
        role: 'assistant',
        content: p.text || '(응답 없음)',
        exec: {
          session_id: String(p.session_id || ''),
          status: String(p.status || ''),
          duration_ms: typeof p.duration_ms === 'number' ? p.duration_ms : undefined,
          tokens: typeof p.usage?.total === 'number' ? p.usage.total : undefined,
        },
      }]);
    } catch (e) {
      setMessages(prev => [...prev, { role: 'assistant', content: `메스 실행 네트워크 오류: ${e instanceof Error ? e.message : String(e)}` }]);
    } finally { setRunLoading(false); }
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
  };

  const clearChat = () => { setMessages([INIT_MESSAGE]); localStorage.removeItem(STORAGE_KEY); };

  const fillFromLastUser = () => {
    const last = [...messages].reverse().find((m) => m.role === 'user');
    if (last) setYardContent(last.content);
    else setYardStatus('최근 내 말이 없습니다');
  };

  const fillFromLastAssistant = () => {
    const last = [...messages].reverse().find((m) => m.role === 'assistant' && m !== messages[0]);
    if (last) setYardContent(last.content);
    else setYardStatus('최근 HajunAI 답이 없습니다');
  };

  const toggleReference = (id: string) => {
    setSelectedRefIds((current) =>
      current.includes(id) ? current.filter((refId) => refId !== id) : [...current, id]
    );
  };

  const analyzeSavedSource = async (sourceMessageId: string) => {
    if (!sourceMessageId || viewAnalysisLoading) return;
    setViewAnalysisLoading(true);
    setViewAnalysis(null);
    setViewAnalysisStatus('Hermes가 저장된 원본을 읽고 세 마당 View를 분석하고 있습니다.');
    try {
      const res = await fetch('/api/hajun?action=analyze_context_views', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source_message_id: sourceMessageId }),
      });
      const json = await res.json();
      if (!res.ok || json?._error) throw new Error(json?._error || `HTTP ${res.status}`);
      const analysis = json?.payload?.analysis as ContextViewAnalysis | undefined;
      if (!analysis || analysis.source_message_id !== sourceMessageId || !Array.isArray(analysis.assignments)) {
        throw new Error('Hermes 분석 결과의 형식이 올바르지 않습니다. 원본은 이미 저장되어 있습니다.');
      }
      setViewAnalysis(analysis);
      const initMap: Record<string, { selected: boolean; room_key: string }> = {};
      for (const a of analysis.assignments) {
        const suggested = suggestRoomKeyForView(a.view as ContextViewKey, analysis.related_project_refs || []) || '';
        initMap[a.view] = { selected: true, room_key: suggested };
      }
      setViewConfirmMap(initMap);
      setViewConfirmStatus('');
      setViewAnalysisStatus('분석 제안 도착 · 아직 원본이나 DB 연결을 변경하지 않았습니다.');
    } catch (e) {
      setViewAnalysisStatus(`원본은 저장됨 · View 분석 실패: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setViewAnalysisLoading(false);
    }
  };

  const confirmSelectedViews = async () => {
    if (!viewAnalysis || viewConfirmSaving) return;
    const confirmed = viewAnalysis.assignments
      .filter((a) => viewConfirmMap[a.view]?.selected)
      .map((a) => ({
        view: a.view,
        room_key: (viewConfirmMap[a.view]?.room_key || '').trim(),
        reason: a.reason,
        evidence: a.evidence || [],
        confidence: a.confidence,
      }));
    if (confirmed.length === 0) {
      setViewConfirmStatus('승인할 View를 하나 이상 선택하세요. (제외는 저장하지 않습니다)');
      return;
    }
    for (const c of confirmed) {
      if (!c.room_key) {
        setViewConfirmStatus(`${CONTEXT_VIEW_DEFINITIONS[c.view as ContextViewKey]?.label || c.view}: 방을 선택해야 합니다`);
        return;
      }
    }
    setViewConfirmSaving(true);
    setViewConfirmStatus('선택한 View를 원본 참조로 연결하는 중…');
    try {
      const res = await fetch('/api/hajun?action=confirm_context_views', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          source_message_id: viewAnalysis.source_message_id,
          confirmed,
        }),
      });
      const json = await res.json();
      if (!res.ok || json?._error) throw new Error(json?._error || `HTTP ${res.status}`);
      const count = json?.payload?.created_count ?? 0;
      const errs = Array.isArray(json?.payload?.errors) ? json.payload.errors as string[] : [];
      setViewConfirmStatus(
        errs.length
          ? `✅ ${count}건 연결 · 일부 실패: ${errs.join(' | ')}`
          : `✅ ${count}건 View 연결 완료 · 원본은 변경하지 않았습니다`
      );
    } catch (e) {
      setViewConfirmStatus(`연결 실패: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setViewConfirmSaving(false);
    }
  };

  const saveToYard = async () => {
    const content = yardContent.trim();
    if (!content || !yardKey || !roomKey || yardSaving) return;
    setYardSaving(true);
    setYardStatus('');
    try {
      const res = await fetch('/api/hajun?action=post_message', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          yard_key: yardKey,
          room_key: roomKey,
          author_type: 'human',
          author_name: 'user',
          msg_type: msgType,
          content,
          ref_ids: selectedRefIds,
        }),
      });
      const json = await res.json();
      if (json._error) {
        setYardStatus(`❌ ${json._error}`);
      } else {
        const savedRefIds = Array.isArray(json.payload?.ref_ids) ? json.payload.ref_ids as string[] : [];
        const refsConfirmed = selectedRefIds.length === savedRefIds.length &&
          selectedRefIds.every((id) => savedRefIds.includes(id));
        const saveStatus = selectedRefIds.length === 0
          ? `✅ ${yardKey}/${roomKey}에 원본 저장 · 참조 없음`
          : refsConfirmed
            ? `✅ ${yardKey}/${roomKey}에 원본 저장 · 참조 ${selectedRefIds.length}건 확인`
            : `⚠ 원본은 저장됐지만 선택한 참조를 응답에서 확인하지 못했습니다. 중복 저장하지 말고 확인해 주세요.`;
        setYardStatus(saveStatus);
        const savedSourceId = typeof json.payload?.id === 'string' ? json.payload.id : '';
        setLastSavedSourceId(savedSourceId);
        setViewAnalysis(null);
        setViewAnalysisStatus('');
        if (savedSourceId) {
          // 저장은 한 번만 수행한다. Hermes는 저장된 원본을 읽고 제안만 반환한다.
          void analyzeSavedSource(savedSourceId);
        } else {
          setViewAnalysisStatus('원본 저장 응답에서 메시지 ID를 확인하지 못했습니다. 중복 저장하지 말고 저장 상태를 확인하세요.');
        }
        if (synthAfter) {
          try {
            await fetch('/api/hajun?action=synthesize_context', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: '{}',
            });
            setYardStatus(`${saveStatus} · 이해 종합 실행`);
          } catch {
            setYardStatus(`${saveStatus} (종합 호출 실패 — 나중에 synthesize 가능)`);
          }
        }
      }
    } catch (e) {
      setYardStatus(`❌ ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setYardSaving(false);
    }
  };

  const analyzeContext = async () => {
    setAnalyzing(true); setStatusMsg('');
    try {
      const res  = await fetch('/api/hajun?action=summarize_context', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({}),
      });
      const json = await res.json();
      if (json._error) { setStatusMsg(`❌ ${json._error}`); }
      else { setDraft(json.summary); setHasDraft(true); setStatusMsg('✅ 분석 완료 — 내용 확인 후 저장하세요'); }
    } catch (e) { setStatusMsg(`❌ ${e instanceof Error ? e.message : String(e)}`); }
    finally { setAnalyzing(false); }
  };

  const saveContext = async () => {
    setSaving(true); setStatusMsg('');
    try {
      const ctxRes  = await fetch('/api/hajun?action=dev_contexts');
      const ctxJson = await ctxRes.json();
      const id = ctxJson.payload?.id;
      if (!id) { setStatusMsg('❌ dev_contexts ID 없음'); setSaving(false); return; }
      const res  = await fetch('/api/hajun?action=update_dev_context', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, ...draft }),
      });
      const json = await res.json();
      if (json._error) { setStatusMsg(`❌ ${json._error}`); }
      else { setStatusMsg('✅ dev_contexts 저장 완료'); setHasDraft(false); }
    } catch (e) { setStatusMsg(`❌ ${e instanceof Error ? e.message : String(e)}`); }
    finally { setSaving(false); }
  };

  /** Phase 1: 남김 제안 승인 → 기존 마당 패널만 채움. Hermes는 write 하지 않음. */
  const acceptLeave = (m: Message) => {
    const lastUser = [...messages].reverse().find((x) => x.role === 'user');
    const seed = (lastUser?.content || m.content || '').trim();
    if (seed) setYardContent(seed);
    setMsgType('understanding');
    setPanelOpen(true);
    setYardStatus('Hermes 제안: 남김 — 내용 확인 후 「마당에 남기기」로 승인');
  };

  /** Phase 1: 확인질문 제안 → 입력창 초안만. 전송은 사람. */
  const acceptConfirmQuestion = () => {
    const draftQ = '이 부분에서 확인하고 싶은 점이 있어요. 어떤 의미로 말씀하신 건가요?';
    setInput(draftQ);
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      textareaRef.current.style.height = Math.min(textareaRef.current.scrollHeight, 140) + 'px';
      textareaRef.current.focus();
    }
  };

  /** Phase 1: 연결 제안 - 현재 이해만 보여줌. 자동 링크/write 없음. */
  const acceptConnect = async () => {
    setConnectLoading(true);
    setConnectUnderstanding(null);
    setConnectError(null);
    setShowConnectHint(true);
    try {
      const res = await fetch('/api/hajun?action=contexts');
      const json = await res.json();
      if (!res.ok || json?._error) {
        throw new Error(json?._error || `HTTP ${res.status}`);
      }
      const text = String(json?.payload?.understanding || '').trim();
      setConnectUnderstanding(text || null);
    } catch (e) {
      setConnectError(`이해를 불러오지 못했습니다: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setConnectLoading(false);
    }
  };

  /** Phase 1: 이해갱신 1차 — 현재 이해만 보여줌. synthesize 호출 없음. */
  const acceptUnderstandingUpdate = async () => {
    setUnderstandingLoading(true);
    setCurrentUnderstanding(null);
    setShowUnderstandingConfirm(true);
    try {
      const res = await fetch('/api/hajun?action=contexts');
      const json = await res.json();
      const text =
        (json?.payload?.understanding && String(json.payload.understanding).trim()) ||
        '(아직 저장된 이해가 없습니다)';
      setCurrentUnderstanding(text);
    } catch (e) {
      setCurrentUnderstanding(
        `이해를 불러오지 못했습니다: ${e instanceof Error ? e.message : String(e)}`
      );
    } finally {
      setUnderstandingLoading(false);
    }
  };

  /** Phase 1: 이해갱신 2차 — 사람 확인 후에만 기존 synthesize_context 호출. */
  const confirmResynthesize = async () => {
    if (resynthLoading) return;
    setResynthLoading(true);
    try {
      const res = await fetch('/api/hajun?action=synthesize_context', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      const json = await res.json();
      if (json._error) {
        setMessages((prev) => [
          ...prev,
          { role: 'assistant', content: `이해 갱신 실패: ${json._error}` },
        ]);
      } else {
        setMessages((prev) => [
          ...prev,
          { role: 'assistant', content: '이해를 다시 만들었습니다.' },
        ]);
      }
      setShowUnderstandingConfirm(false);
      setCurrentUnderstanding(null);
    } catch (e) {
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: `이해 갱신 네트워크 오류: ${e instanceof Error ? e.message : String(e)}`,
        },
      ]);
    } finally {
      setResynthLoading(false);
    }
  };

  const PanelContent = () => (
    <div style={S.panelBody}>
      <div>
        <div style={{ ...S.fieldLabel, color: 'var(--accent2)' }}>마당에 남기기</div>
        <div style={{ fontSize: 14, color: 'var(--text2)', lineHeight: 1.65, marginBottom: 10 }}>
          결정·이슈·문서 등 남길 내용만 적으세요. 초안은 직접 확인한 뒤 저장해야 마당 원본이 됩니다.
        </div>
        <div style={S.fieldLabel}>마당</div>
        <select
          style={S.fieldInput}
          value={yardKey}
          onChange={(e) => {
            setSelectedRefIds([]);
            setShowRefPicker(false);
            setYardKey(e.target.value);
          }}
        >
          {(yards.length ? yards : [
            { key: 'gwanje', name: '관제' },
            { key: 'gaebal', name: '개발' },
            { key: 'brainpool', name: '브라이언풀' },
          ]).map((y) => (
            <option key={y.key} value={y.key}>{y.name || y.key} ({y.key})</option>
          ))}
        </select>
        <div style={{ ...S.fieldLabel, marginTop: 8 }}>방</div>
        <select
          style={S.fieldInput}
          value={roomKey}
          onChange={(e) => {
            setSelectedRefIds([]);
            setShowRefPicker(false);
            setRoomKey(e.target.value);
          }}
          disabled={!rooms.length}
        >
          {!rooms.length && <option value="">방 목록 없음</option>}
          {rooms.map((r) => (
            <option key={r.key} value={r.key}>{r.name || r.key}</option>
          ))}
        </select>
        <div style={{ ...S.fieldLabel, marginTop: 8 }}>종류</div>
        <select style={S.fieldInput} value={msgType} onChange={(e) => setMsgType(e.target.value)}>
          {MSG_TYPES.map((t) => (
            <option key={t.value} value={t.value}>{t.label}</option>
          ))}
        </select>
        <div style={{ display: 'flex', gap: 6, marginTop: 8, marginBottom: 6 }}>
          <button type="button" style={S.smallBtn} onClick={fillFromLastUser}>최근 내 말</button>
          <button type="button" style={S.smallBtn} onClick={fillFromLastAssistant}>최근 답</button>
        </div>
        <textarea
          style={{ ...S.fieldTA, minHeight: 88 }}
          placeholder="초안을 편집하세요. 아직 마당에 저장되지 않았습니다."
          value={yardContent}
          onChange={(e) => setYardContent(e.target.value)}
        />
        <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid var(--border)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <div style={S.fieldLabel}>이 방에서 참조할 메시지 (선택)</div>
            <button
              type="button"
              style={{ ...S.smallBtn, flexShrink: 0 }}
              onClick={() => setShowRefPicker((open) => !open)}
              disabled={!selectedRoomId || roomMessagesLoading || !!roomMessagesError}
            >
              {showRefPicker ? '목록 닫기' : `원본 선택 (${selectedRefIds.length})`}
            </button>
          </div>
          <div style={{ fontSize: 13, color: 'var(--text2)', lineHeight: 1.55, marginBottom: 8 }}>
            선택한 메시지와의 참조가 새 원본에 함께 기록됩니다. 기존 메시지는 바뀌지 않습니다.
          </div>
          {selectedRoomMessages.length > 0 ? (
            <div style={{ padding: 10, border: '1px solid var(--accent)', borderRadius: 6, background: 'rgba(88,166,255,0.08)' }}>
              <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--text)', marginBottom: 8 }}>
                저장 전 미리보기 · {selectedRoomMessages.length}건
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {selectedRoomMessages.map((message) => (
                  <div key={message.id} style={{ fontSize: 13, color: 'var(--text2)', lineHeight: 1.5 }}>
                    <div style={{ color: 'var(--text)', fontWeight: 600 }}>
                      {message.author_name || message.author_type || '메시지'}
                      {message.msg_type ? ` · ${MSG_TYPE_LABEL[message.msg_type as keyof typeof MSG_TYPE_LABEL] || message.msg_type}` : ''}
                      {formatReferenceTime(message.created_at) ? ` · ${formatReferenceTime(message.created_at)}` : ''}
                    </div>
                    <div>{previewMessage(message.content)}</div>
                  </div>
                ))}
              </div>
              <button type="button" style={{ ...S.smallBtn, marginTop: 8 }} onClick={() => setSelectedRefIds([])}>
                참조 전체 해제
              </button>
            </div>
          ) : (
            <div style={{ fontSize: 13, color: 'var(--text2)', marginBottom: 8 }}>선택한 참조가 없습니다. 참조 없이 저장됩니다.</div>
          )}
          {roomMessagesLoading && <div style={{ fontSize: 13, color: 'var(--text2)' }}>선택한 방의 기존 메시지를 불러오는 중…</div>}
          {roomMessagesError && <div style={{ fontSize: 13, color: 'var(--warn)', lineHeight: 1.5 }}>{roomMessagesError}</div>}
          {showRefPicker && !roomMessagesLoading && !roomMessagesError && (
            <div style={{ marginTop: 8, maxHeight: 260, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ fontSize: 13, color: 'var(--text2)' }}>이 방의 최근 80개 메시지에서 참조할 원본을 선택하세요.</div>
              {selectableRoomMessages.length === 0 ? (
                <div style={{ fontSize: 14, color: 'var(--text2)', padding: '12px 0' }}>이 방에는 선택할 기존 메시지가 없습니다.</div>
              ) : selectableRoomMessages.map((message) => {
                const checked = selectedRefIds.includes(message.id);
                return (
                  <label
                    key={message.id}
                    style={{
                      display: 'flex', alignItems: 'flex-start', gap: 10, padding: 10,
                      border: `1px solid ${checked ? 'var(--accent)' : 'var(--border)'}`,
                      borderRadius: 6, background: checked ? 'rgba(88,166,255,0.1)' : 'var(--bg3)',
                      cursor: 'pointer',
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleReference(message.id)}
                      style={{ width: 18, height: 18, margin: '2px 0 0', flexShrink: 0 }}
                    />
                    <span style={{ minWidth: 0, fontSize: 14, color: 'var(--text)', lineHeight: 1.5 }}>
                      <span style={{ display: 'block', color: 'var(--text2)', fontSize: 13, fontWeight: 700 }}>
                        {message.author_name || message.author_type || '메시지'}
                        {message.msg_type ? ` · ${MSG_TYPE_LABEL[message.msg_type as keyof typeof MSG_TYPE_LABEL] || message.msg_type}` : ''}
                        {formatReferenceTime(message.created_at) ? ` · ${formatReferenceTime(message.created_at)}` : ''}
                      </span>
                      <span style={{ display: 'block' }}>{previewMessage(message.content)}</span>
                    </span>
                  </label>
                );
              })}
            </div>
          )}
        </div>
        <label style={{ display: 'flex', alignItems: 'flex-start', gap: 10, fontSize: 14, color: 'var(--text2)', lineHeight: 1.6, marginTop: 10 }}>
          <input type="checkbox" checked={synthAfter} onChange={(e) => setSynthAfter(e.target.checked)} />
          원본 저장 뒤 HajunAI의 현재 이해도 다시 종합
        </label>
        <button
          style={{ ...S.saveBtn, marginTop: 8, ...(yardSaving || !yardContent.trim() || !roomKey ? S.saveBtnOff : {}) }}
          onClick={saveToYard}
          disabled={yardSaving || !yardContent.trim() || !roomKey}
        >
          {yardSaving ? '⏳ 저장 중...' : '📌 마당에 남기기'}
        </button>
        {yardStatus && (
          <div style={{ ...S.statusMsg, color: yardStatus.startsWith('✅') ? 'var(--accent2)' : 'var(--warn)' }}>
            {yardStatus}
          </div>
        )}
        {viewAnalysisStatus && (
          <div style={{ ...S.statusMsg, color: viewAnalysisStatus.includes('실패') ? 'var(--warn)' : 'var(--text2)' }}>
            {viewAnalysisStatus}
          </div>
        )}
        {lastSavedSourceId && !viewAnalysisLoading && !viewAnalysis && (
          <button type="button" style={{ ...S.smallBtn, width: '100%', marginTop: 8 }} onClick={() => analyzeSavedSource(lastSavedSourceId)}>
            저장 원본 다시 분석
          </button>
        )}
        {viewAnalysisLoading && <div style={{ ...S.statusMsg, color: 'var(--text2)' }}>Hermes 분석 중…</div>}
        {viewAnalysis && (
          <div style={{ marginTop: 12, padding: 12, border: '1px solid var(--accent)', borderRadius: 7, background: 'var(--bg3)' }}>
            <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 6 }}>Hermes · 세 마당 View 제안</div>
            <div style={{ fontSize: 12, color: 'var(--text3)', marginBottom: 8 }}>원본 ID: {viewAnalysis.source_message_id} · 사람 승인 후 연결</div>
            {viewAnalysis.assignments.length === 0 ? (
              <div style={{ fontSize: 13, color: 'var(--text2)' }}>{viewAnalysis.unclassified_reason || '분류 근거가 충분하지 않습니다.'}</div>
            ) : viewAnalysis.assignments.map((item, index) => {
              const rooms = KNOWN_YARD_ROOMS[item.view as ContextViewKey] || [];
              const sel = viewConfirmMap[item.view] || { selected: false, room_key: '' };
              return (
                <div key={`${item.view}-${index}`} style={{ borderTop: '1px solid var(--border)', padding: '9px 0' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, fontWeight: 700, marginBottom: 4 }}>
                    <input
                      type="checkbox"
                      checked={!!sel.selected}
                      onChange={(e) =>
                        setViewConfirmMap((m) => ({
                          ...m,
                          [item.view]: { selected: e.target.checked, room_key: m[item.view]?.room_key || '' },
                        }))
                      }
                    />
                    {CONTEXT_VIEW_DEFINITIONS[item.view as ContextViewKey]?.label || item.view}
                    <span style={{ color: 'var(--text3)', fontWeight: 400 }}> · 확신도 {item.confidence}</span>
                  </label>
                  <div style={{ fontSize: 13, lineHeight: 1.55 }}>{item.reason}</div>
                  {item.evidence?.length > 0 && (
                    <ul style={{ margin: '5px 0 0', paddingLeft: 18, fontSize: 12, color: 'var(--text2)' }}>
                      {item.evidence.map((evidence, i) => <li key={i}>{evidence}</li>)}
                    </ul>
                  )}
                  {sel.selected && (
                    <div style={{ marginTop: 8 }}>
                      <div style={{ fontSize: 12, color: 'var(--text2)', marginBottom: 4 }}>연결할 방 (기존 방만)</div>
                      <select
                        value={sel.room_key}
                        onChange={(e) =>
                          setViewConfirmMap((m) => ({
                            ...m,
                            [item.view]: { selected: true, room_key: e.target.value },
                          }))
                        }
                        style={{ width: '100%', padding: '6px 8px', borderRadius: 6, border: '1px solid var(--border)', background: 'var(--bg)', color: 'var(--text)', fontSize: 13 }}
                      >
                        <option value="">방 선택…</option>
                        {rooms.map((rk) => (
                          <option key={rk} value={rk}>{rk}</option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
              );
            })}
            {viewAnalysis.related_project_refs.length > 0 && <div style={{ fontSize: 12, marginTop: 6 }}>관련 프로젝트 후보: {viewAnalysis.related_project_refs.join(' · ')}</div>}
            {viewAnalysis.open_questions.length > 0 && <div style={{ fontSize: 12, color: 'var(--text2)', marginTop: 6 }}>확인 질문: {viewAnalysis.open_questions.join(' / ')}</div>}
            {viewAnalysis.assignments.length > 0 && (
              <button
                type="button"
                style={{ ...S.smallBtn, width: '100%', marginTop: 10, opacity: viewConfirmSaving ? 0.6 : 1 }}
                disabled={viewConfirmSaving}
                onClick={confirmSelectedViews}
              >
                {viewConfirmSaving ? '연결 중…' : '선택한 View 연결 (원본 유지)'}
              </button>
            )}
            {viewConfirmStatus && (
              <div style={{ fontSize: 12, marginTop: 8, color: viewConfirmStatus.includes('실패') ? 'var(--warn)' : 'var(--text2)' }}>
                {viewConfirmStatus}
              </div>
            )}
            <div style={{ fontSize: 11, color: 'var(--text3)', marginTop: 8 }}>체크 해제 = 제외(저장 안 함). 새 방·원본 수정 없음.</div>
          </div>
        )}
      </div>

      <div style={S.section}>
        <div style={S.fieldLabel}>dev_contexts (개발 핸드오프)</div>
        <div style={{ fontSize: 13, color: 'var(--text2)', lineHeight: 1.65, marginBottom: 10 }}>
          요약 API는 축소됨. synthesize_context 권장.
        </div>
        <button style={{ ...S.analyzeBtn, ...(analyzing ? S.saveBtnOff : {}) }}
          onClick={analyzeContext} disabled={analyzing}>
          {analyzing ? '⏳ 분석 중...' : '🔍 맥락 요약 실행'}
        </button>
        {hasDraft && (
          <>
            <div>
              <div style={S.fieldLabel}>마지막 작업</div>
              <input style={S.fieldInput} value={draft.last_task}
                onChange={(e) => setDraft(d => ({ ...d, last_task: e.target.value }))} />
            </div>
            <div>
              <div style={S.fieldLabel}>요약</div>
              <textarea style={{ ...S.fieldTA, minHeight: 72 }} value={draft.summary}
                onChange={(e) => setDraft(d => ({ ...d, summary: e.target.value }))} />
            </div>
            <div>
              <div style={S.fieldLabel}>다음 액션</div>
              <textarea style={{ ...S.fieldTA, minHeight: 56 }} value={draft.next_action}
                onChange={(e) => setDraft(d => ({ ...d, next_action: e.target.value }))} />
            </div>
            <div>
              <div style={S.fieldLabel}>현재 문제</div>
              <textarea style={{ ...S.fieldTA, minHeight: 56 }} value={draft.current_problems}
                onChange={(e) => setDraft(d => ({ ...d, current_problems: e.target.value }))} />
            </div>
            <button style={{ ...S.saveBtn, ...(saving ? S.saveBtnOff : {}) }}
              onClick={saveContext} disabled={saving}>
              {saving ? '⏳ 저장 중...' : '💾 dev_contexts 저장'}
            </button>
          </>
        )}
        {statusMsg && (
          <div style={{ ...S.statusMsg, color: statusMsg.startsWith('✅') ? 'var(--accent2)' : 'var(--warn)' }}>
            {statusMsg}
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div style={S.page}>
      <Sidebar />
      <main style={S.main}>
        <div style={S.header}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <div>
              <div style={S.title}>HajunAI</div>
              <div style={S.sub}>대화 · 마당 원본과 분리 · Hermes 제안만</div>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button style={S.clearBtn} onClick={clearChat}>대화 비우기</button>
              <button style={{ ...S.clearBtn }} className="panel-toggle-btn" onClick={() => setPanelOpen(true)}>원본·맥락</button>
            </div>
          </div>
        </div>

        <div style={S.body}>
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0 }}>
            <div style={S.messages}>
              {messages.map((m, i) => (
                <div key={i} style={bubbleStyle(m.role)}>
                  <div style={roleLabelStyle(m.role)}>{m.role === 'user' ? '나' : 'HajunAI'}</div>
                  <div style={S.text}>{m.content}</div>
                  {m.exec && (
                    <div
                      style={{
                        marginTop: 10,
                        padding: '8px 10px',
                        border: '1px solid var(--border)',
                        borderRadius: 6,
                        background: 'var(--bg3)',
                      }}
                    >
                      <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--accent)', marginBottom: 4 }}>
                        메스 실행 결과 · 이 PC에서 실제로 돌았습니다
                      </div>
                      <div style={{ fontSize: 11, color: 'var(--text3)', lineHeight: 1.5 }}>
                        세션 {m.exec.session_id || '—'} · {m.exec.status || '—'}
                        {typeof m.exec.duration_ms === 'number' ? ` · ${(m.exec.duration_ms / 1000).toFixed(1)}초` : ''}
                        {typeof m.exec.tokens === 'number' ? ` · ${m.exec.tokens} 토큰` : ''}
                      </div>
                    </div>
                  )}
                  {m.observations && m.observations.length > 0 && (
                    <div style={S.obsBox}>
                      <div style={S.obsLabel}>관찰</div>
                      {m.observations.map((obs, j) => (
                        <div key={j} style={{ ...S.obsItem, marginBottom: j < (m.observations as string[]).length - 1 ? 4 : 0 }}>
                          · {obs}
                        </div>
                      ))}
                    </div>
                  )}
                  {m.role === 'assistant' && m.hermes?.hasActionUnit && (
                    <div style={S.hermesBox}>
                      <div style={S.hermesLabel}>Hermes 제안 · 실행 아님</div>
                      <div style={S.hermesMeta}>
                        후보: {(m.hermes.candidates || []).join(', ') || '—'}
                        {m.hermes.primary ? ` · 우선: ${m.hermes.primary}` : ''}
                      </div>
                      <div style={S.hermesHint}>
                        승인 후에만 반영됩니다. Hermes가 자동으로 남기거나 이해를 바꾸지 않습니다.
                      </div>
                      <div style={S.hermesRow}>
                        {(m.hermes.candidates || []).includes('남김') && (
                          <button type="button" style={S.hermesBtn} onClick={() => acceptLeave(m)}>
                            남김 제안 받기
                          </button>
                        )}
                        {(m.hermes.candidates || []).includes('확인질문') && (
                          <button type="button" style={S.hermesBtn} onClick={acceptConfirmQuestion}>
                            확인 질문 초안
                          </button>
                        )}
                        {(m.hermes.candidates || []).includes('이해갱신') && (
                          <button type="button" style={S.hermesBtn} onClick={acceptUnderstandingUpdate}>
                            이해갱신 제안 받기
                          </button>
                        )}
                        {(m.hermes.candidates || []).includes('연결') && (
                          <button type="button" style={S.hermesBtn} onClick={acceptConnect}>
                            연결 제안 보기
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              ))}
              {loading && <div style={S.thinking}>HajunAI가 생각 중...</div>}
              <div ref={bottomRef} />
            </div>

      {/* Phase 1: 이해갱신 2차 확인 패널 */}
      {showUnderstandingConfirm && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.45)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 50,
          }}
        >
          <div
            style={{
              width: 'min(480px, 92vw)',
              maxHeight: '80vh',
              overflowY: 'auto',
              background: 'var(--bg2)',
              border: '1px solid var(--border)',
              borderRadius: 10,
              padding: '16px 18px',
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
            }}
          >
            <div style={{ ...S.hermesLabel, marginBottom: 0 }}>현재 이해</div>
            <div
              style={{
                fontSize: 15,
                color: 'var(--text)',
                lineHeight: 1.7,
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-word',
                background: 'var(--bg3)',
                border: '1px solid var(--border)',
                borderRadius: 6,
                padding: '10px 12px',
                minHeight: 80,
              }}
            >
              {understandingLoading
                ? '불러오는 중…'
                : currentUnderstanding || '(없음)'}
            </div>
            <div style={{ fontSize: 14, color: 'var(--text2)', lineHeight: 1.6 }}>
              이 이해를 다시 만들까요? Hermes가 자동으로 실행하지 않습니다.
            </div>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button
                type="button"
                style={S.hermesBtn}
                onClick={() => {
                  setShowUnderstandingConfirm(false);
                  setCurrentUnderstanding(null);
                }}
                disabled={resynthLoading}
              >
                취소
              </button>
              <button
                type="button"
                style={{
                  ...S.hermesBtn,
                  background: 'var(--accent)',
                  color: '#0D1117',
                  border: 'none',
                  fontWeight: 700,
                }}
                onClick={confirmResynthesize}
                disabled={resynthLoading || understandingLoading}
              >
                {resynthLoading ? '실행 중…' : '이 이해를 다시 만들기'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Phase 1: 연결 제안 - 현재 이해 표시만. write/링크 없음 */}
      {showConnectHint && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.45)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 50,
          }}
        >
          <div
            style={{
              width: 'min(480px, 92vw)',
              maxHeight: '80vh',
              overflowY: 'auto',
              background: 'var(--bg2)',
              border: '1px solid var(--border)',
              borderRadius: 10,
              padding: '16px 18px',
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
            }}
          >
            <div style={{ ...S.hermesLabel, marginBottom: 0 }}>연결 제안 · 참고 확인</div>
            <div style={{ fontSize: 14, color: 'var(--text2)', lineHeight: 1.65 }}>
              현재 이해 최대 800자를 마당 패널 초안에 덧붙입니다. 아직 저장되거나 메시지끼리 연결되지는 않습니다.
            </div>
            <div
              style={{
                fontSize: 15,
                color: 'var(--text)',
                lineHeight: 1.7,
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-word',
                background: 'var(--bg3)',
                border: '1px solid var(--border)',
                borderRadius: 6,
                padding: '10px 12px',
                minHeight: 80,
              }}
            >
              {connectLoading
                ? '현재 이해를 불러오는 중…'
                : connectError || connectUnderstanding || '아직 저장된 이해가 없습니다.'}
            </div>
            {yardContent.trim() && !connectLoading && !connectError && connectUnderstanding && (
              <div style={{ fontSize: 13, color: 'var(--text2)', lineHeight: 1.6 }}>
                기존 초안은 유지하고, 참고 내용을 아래에 덧붙입니다.
              </div>
            )}
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button
                type="button"
                style={S.hermesBtn}
                onClick={() => {
                  setShowConnectHint(false);
                  setConnectUnderstanding(null);
                  setConnectError(null);
                }}
              >
                닫기
              </button>
              <button
                type="button"
                style={{ ...S.hermesBtn, ...(connectLoading || !!connectError || !connectUnderstanding ? S.saveBtnOff : {}) }}
                disabled={connectLoading || !!connectError || !connectUnderstanding}
                onClick={() => {
                  const seed = (connectUnderstanding || '').trim();
                  if (seed) {
                    const reference = `[연결 참고]\n${seed.slice(0, 800)}`;
                    if (yardContent.includes(reference)) {
                      setYardStatus('✅ 이 참고 내용은 이미 초안에 있습니다. 아직 마당 원본으로 저장되지는 않았습니다.');
                    } else {
                      setYardContent((prev) =>
                        prev.trim() ? `${prev.trim()}\n\n${reference}` : reference
                      );
                      setYardStatus('✅ 참고 내용을 초안에 덧붙였습니다. 아직 마당 원본으로 저장되지는 않았습니다.');
                    }
                    setPanelOpen(true);
                  }
                  setShowConnectHint(false);
                  setConnectUnderstanding(null);
                  setConnectError(null);
                }}
              >
                참고 내용을 초안으로 가져오기
              </button>
            </div>
          </div>
        </div>
      )}

            <div style={S.inputArea}>
              <div style={S.inputRow}>
                <textarea ref={textareaRef} style={S.textarea}
                  placeholder="질문… (Enter 전송 · 「메스:」로 시작하면 이 PC의 메스가 실행)"
                  value={input} onChange={handleInput} onKeyDown={onKeyDown}
                  rows={1} disabled={loading} />
                <button style={{ ...S.sendBtn, ...(loading || !input.trim() ? S.sendBtnOff : {}) }}
                  onClick={send} disabled={loading || !input.trim()}>
                  전송
                </button>
              </div>
              {hermesReachable && (
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 10, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    style={{
                      ...S.hermesBtn,
                      ...(runLoading || loading || !input.trim() ? S.sendBtnOff : {}),
                    }}
                    onClick={() => runOnHermes()}
                    disabled={runLoading || loading || !input.trim()}
                  >
                    {runLoading ? '메스 실행 중…' : '메스에게 실행 (이 PC)'}
                  </button>
                  <span style={{ ...S.hint, marginTop: 0 }}>
                    {execSessionId
                      ? `세션 ${execSessionId} 이어감 · 자동 실행 없음`
                      : '사람이 누를 때만 실행 · 자동 실행 없음'}
                  </span>
                </div>
              )}
              <div style={S.hint}>브라우저 대화 보관 · 영구 원본은 「마당에 남기기」</div>
            </div>
          </div>

          <div style={S.panel} className="desktop-panel">
            <div style={S.panelHeader}>
              <span style={S.panelTitle}>원본 · 맥락</span>
            </div>
            <PanelContent />
          </div>
        </div>

        {panelOpen && (
          <div className="mobile-panel">
            <div style={{ ...S.panelHeader, borderBottom: '1px solid var(--border)' }}>
              <span style={S.panelTitle}>원본 · 맥락</span>
              <button style={S.clearBtn} onClick={() => setPanelOpen(false)}>✕</button>
            </div>
            <div style={{ overflowY: 'auto', flex: 1 }}>
              <PanelContent />
            </div>
          </div>
        )}
      </main>

      <style>{`
        .desktop-panel { display: flex !important; }
        .mobile-panel  { display: none; }
        .panel-toggle-btn { display: none !important; }

        @media (max-width: 768px) {
          .desktop-panel { display: none !important; }
          .panel-toggle-btn { display: inline-block !important; }
          .mobile-panel {
            display: flex !important;
            flex-direction: column;
            position: fixed;
            inset: 0;
            z-index: 40;
            background: var(--bg2);
          }
        }
      `}</style>
    </div>
  );
}
