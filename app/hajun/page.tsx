'use client';
import { useEffect, useState, useCallback, useMemo } from 'react';
import Link from 'next/link';
import Sidebar from '@/components/Sidebar';
import {
  HajunYard, HajunRoomWithLatest, MSG_TYPE_LABEL, MSG_TYPE_COLOR, MsgType,
  YardTab, TAB_YARD_KEYS, TAB_LABEL, YARD_LABEL,
} from '@/types/hajun';
import {
  ContextViewAnalysis, ContextViewKey, CONTEXT_VIEW_DEFINITIONS, suggestRoomKeyForView, KNOWN_YARD_ROOMS,
} from '@/lib/hajunContextViews';

const S: Record<string, React.CSSProperties> = {
  page:   { display: 'flex', minHeight: '100vh', background: 'var(--bg)' },
  main:   { flex: 1, padding: 'var(--page-py) var(--page-px)', overflowY: 'auto', minWidth: 0 },
  title:  { fontSize: 22, fontWeight: 700, marginBottom: 4 },
  sub:    { fontSize: 12, color: 'var(--text2)', marginBottom: 16, fontFamily: 'JetBrains Mono, monospace' },
  tabs:   { display: 'flex', gap: 8, marginBottom: 24, flexWrap: 'wrap' as const },
  tab:    { padding: '8px 16px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg2)', color: 'var(--text2)', fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: 'Noto Sans KR, sans-serif' },
  tabOn:  { border: '1px solid var(--accent)', color: 'var(--accent)', background: 'rgba(88,166,255,0.1)' },
  hint:   { fontSize: 12, color: 'var(--text3)', marginBottom: 16, lineHeight: 1.5 },
  yardGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 20, alignItems: 'start' },
  yardCard: { background: 'var(--bg2)', border: '1px solid var(--border)', borderRadius: 'var(--radius)', overflow: 'hidden' },
  yardHead: { padding: '16px 18px', borderBottom: '1px solid var(--border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', textDecoration: 'none', color: 'var(--text)' },
  yardName: { fontSize: 16, fontWeight: 700 },
  yardArrow:{ fontSize: 13, color: 'var(--text3)', fontFamily: 'JetBrains Mono, monospace' },
  roomRow:  { display: 'block', padding: '12px 18px', borderBottom: '1px solid var(--border)', textDecoration: 'none', color: 'var(--text)' },
  roomTop:  { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 },
  roomName: { fontSize: 13, fontWeight: 600 },
  chip:     { fontSize: 10, padding: '2px 7px', borderRadius: 4, fontFamily: 'JetBrains Mono, monospace', fontWeight: 600 },
  snippet:  { fontSize: 12, color: 'var(--text2)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  empty:    { fontSize: 12, color: 'var(--text3)', fontStyle: 'italic' },
};

function chip(type: MsgType) {
  const color = MSG_TYPE_COLOR[type];
  return (
    <span style={{ ...S.chip, background: `${color}22`, color }}>
      {MSG_TYPE_LABEL[type]}
    </span>
  );
}

function YardCard({
  yard,
  rooms,
}: {
  yard: HajunYard;
  rooms: HajunRoomWithLatest[];
}) {
  return (
    <div style={S.yardCard}>
      <Link href={`/hajun/${yard.key}`} style={S.yardHead}>
        <span style={S.yardName}>{yard.name || YARD_LABEL[yard.key] || yard.key}</span>
        <span style={S.yardArrow}>거실 보기 →</span>
      </Link>
      {rooms.length === 0 && (
        <div style={{ padding: '12px 18px' }}>
          <div style={S.empty}>방 없음</div>
        </div>
      )}
      {rooms.map((room) => (
        <Link key={room.id} href={`/hajun/${yard.key}/${room.key}`} style={S.roomRow}>
          <div style={S.roomTop}>
            <span style={S.roomName}>{room.name}</span>
            {room.latest && chip(room.latest.msg_type)}
          </div>
          {room.latest
            ? <div style={S.snippet}>{room.latest.author_name} · {room.latest.content}</div>
            : <div style={S.empty}>아직 메시지 없음</div>}
        </Link>
      ))}
    </div>
  );
}

export default function HajunHome() {
  const [yards, setYards]     = useState<HajunYard[]>([]);
  const [byYard, setByYard]   = useState<Record<string, HajunRoomWithLatest[]>>({});
  const [loading, setLoading] = useState(true);
  const [tab, setTab]         = useState<YardTab>('original');

  // 원본 탭 상태
  const [inputText, setInputText] = useState('');
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analysisResult, setAnalysisResult] = useState<ContextViewAnalysis | null>(null);
  const [confirmingView, setConfirmingView] = useState<string | null>(null);
  const [confirmResult, setConfirmResult] = useState<{ ok: boolean; message: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const yardRes = await fetch('/api/hajun?action=yard_list');
    const yardJson = await yardRes.json();
    const yardList: HajunYard[] = yardJson.payload || [];
    setYards(yardList);

    const entries = await Promise.all(
      yardList.map(async (y) => {
        const res = await fetch(`/api/hajun?action=view_yard&yard=${y.key}`);
        const json = await res.json();
        return [y.key, json.payload?.rooms || []] as const;
      })
    );
    setByYard(Object.fromEntries(entries));
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  // 원본: 메스 분류 실행 (저장 → 분석 → 결과 표시)
  const runOriginalClassification = useCallback(async () => {
    if (!inputText.trim()) return;
    setIsAnalyzing(true);
    setConfirmResult(null);
    setAnalysisResult(null);

    try {
      // 1단계: 원본 메시지를 브라이언풀마당/브라이언풀 방에 저장 (순수 문서)
      const saveRes = await fetch('/api/hajun?action=post_message', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          yard_key: 'brainpool',
          room_key: 'brainpool',
          author_type: 'human',
          author_name: 'user',
          msg_type: 'doc_injection',
          content: inputText.trim(),
          ref_ids: [],
        }),
      });
      const saveJson = await saveRes.json();
      if (saveJson._error) throw new Error(saveJson._error);
      const sourceMessageId = saveJson.payload?.id;
      if (!sourceMessageId) throw new Error('원본 메시지 저장에 실패했습니다');

      // 2단계: Hermes로 맥락 View 분석 요청
      const analyzeRes = await fetch('/api/hajun?action=analyze_context_views', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source_message_id: sourceMessageId }),
      });
      const analyzeJson = await analyzeRes.json();
      if (analyzeJson._error) throw new Error(analyzeJson._error);
      const analysis = analyzeJson.payload?.analysis;
      if (!analysis) throw new Error('분석 결과를 받지 못했습니다');

      setAnalysisResult(analysis as ContextViewAnalysis);
    } catch (err) {
      setConfirmResult({ ok: false, message: err instanceof Error ? err.message : '알 수 없는 오류' });
    } finally {
      setIsAnalyzing(false);
    }
  }, [inputText]);

  // 원본: 분석 결과 확인 → 모든 뷰를 해당 방에 맥락 뷰로 저장 (한 번에 전체 저장)
  const confirmAllViews = useCallback(async () => {
    if (!analysisResult) return;
    setConfirmingView('all');

    try {
      const confirmed = analysisResult.assignments.map((a) => {
        const roomKey = suggestRoomKeyForView(a.view, analysisResult.related_project_refs)
          ?? (KNOWN_YARD_ROOMS[a.view] || [])[0];
        if (!roomKey) throw new Error(`${a.view} 뷰에 연결할 방이 없습니다.`);
        return {
          view: a.view,
          room_key: roomKey,
          reason: a.reason,
          evidence: a.evidence,
          confidence: a.confidence,
        };
      });

      const res = await fetch('/api/hajun?action=confirm_context_views', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          source_message_id: analysisResult.source_message_id,
          confirmed,
        }),
      });
      const json = await res.json();
      if (json._error) throw new Error(json._error);
      setConfirmResult({ ok: true, message: `${confirmed.length}개 뷰가 저장되었습니다` });
      setAnalysisResult(null);
    } catch (err) {
      setConfirmResult({ ok: false, message: err instanceof Error ? err.message : '저장 실패' });
    } finally {
      setConfirmingView(null);
    }
  }, [analysisResult]);

  const yardByKey = useMemo(() => {
    const m = new Map<string, HajunYard>();
    for (const y of yards) m.set(y.key, y);
    return m;
  }, [yards]);

  const visibleKeys = TAB_YARD_KEYS[tab];

  return (
    <div style={S.page}>
      <Sidebar />
      <main style={S.main}>
        <div className="mobile-header-space" />
        <div style={S.title}>🏠 하준아이</div>
        <div style={S.sub}>마당 · 거실 · 방 — 메시지는 오직 방에만 산다. 나머지는 전부 뷰다.</div>

        <div style={S.tabs}>
          {(['original', 'brainpool', 'warehouse'] as YardTab[]).map((t) => (
            <button
              key={t}
              type="button"
              style={{ ...S.tab, ...(tab === t ? S.tabOn : {}) }}
              onClick={() => setTab(t)}
            >
              {TAB_LABEL[t]}
            </button>
          ))}
        </div>

        {tab === 'brainpool' && (
          <div style={S.hint}>본류 · 결정 · 현재 흐름. 관제 · 개발 · 브라이언풀 마당입니다.</div>
        )}
        {tab === 'warehouse' && (
          <div style={S.hint}>상품 검증·등록 작업 공간. 두 마당은 특성이 달라 합치지 않고 따로 둡니다.</div>
        )}

        {loading && <div style={{ color: 'var(--text2)', fontSize: 13 }}>⏳ 로딩 중...</div>}

        {!loading && tab === 'brainpool' && (
          <div style={S.yardGrid} className="yard-grid">
            {visibleKeys.map((key) => {
              const yard = yardByKey.get(key);
              if (!yard) {
                return (
                  <div key={key} style={S.yardCard}>
                    <div style={{ ...S.yardHead, cursor: 'default' }}>
                      <span style={S.yardName}>{YARD_LABEL[key] || key}</span>
                    </div>
                    <div style={{ padding: '12px 18px' }}>
                      <div style={S.empty}>마당 데이터 없음</div>
                    </div>
                  </div>
                );
              }
              const rooms = byYard[key] || [];
              return <YardCard key={key} yard={yard} rooms={rooms} />;
            })}
          </div>
        )}

        {!loading && tab === 'warehouse' && (
          <div style={S.yardGrid} className="yard-grid">
            {visibleKeys.map((key) => {
              const yard = yardByKey.get(key);
              if (!yard) {
                return (
                  <div key={key} style={S.yardCard}>
                    <div style={{ ...S.yardHead, cursor: 'default' }}>
                      <span style={S.yardName}>{YARD_LABEL[key] || key}</span>
                    </div>
                    <div style={{ padding: '12px 18px' }}>
                      <div style={S.empty}>마당 데이터 없음</div>
                    </div>
                  </div>
                );
              }
              const rooms = byYard[key] || [];
              return <YardCard key={key} yard={yard} rooms={rooms} />;
            })}
          </div>
        )}

        {!loading && tab === 'original' && (
          <div style={{ ...S.yardGrid, marginTop: 24 }}>
            <div style={S.yardCard}>
              <div style={S.yardHead}>
                <span style={S.yardName}>원본 — 문서 등록 및 분류</span>
              </div>
              <div style={{ padding: '16px 18px', display: 'flex', flexDirection: 'column', gap: 12 }}>
                <textarea
                  value={inputText}
                  onChange={(e) => setInputText(e.target.value)}
                  placeholder="정리 작업 문서를 입력하세요. 메스가 브라이언풀 맥락에 맞게 각 방 뷰로 정리합니다."
                  style={{
                    width: '100%',
                    minHeight: 120,
                    fontFamily: 'Noto Sans KR, sans-serif',
                    fontSize: 13,
                    lineHeight: 1.6,
                    background: 'var(--bg2)',
                    border: '1px solid var(--border)',
                    borderRadius: 6,
                    padding: 10,
                    color: 'var(--text)',
                    resize: 'vertical',
                  }}
                />
                {confirmResult && (
                  <div style={{
                    padding: '8px 12px',
                    borderRadius: 6,
                    background: confirmResult.ok ? 'rgba(63, 185, 80, 0.1)' : 'rgba(247, 129, 102, 0.1)',
                    border: `1px solid ${confirmResult.ok ? '#3FB950' : '#F78166'}`,
                    color: confirmResult.ok ? '#3FB950' : '#F78166',
                    fontSize: 12,
                  }}>
                    {confirmResult.message}
                  </div>
                )}
                {!analysisResult && (
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                    <button
                      type="button"
                      disabled={isAnalyzing || !inputText.trim()}
                      onClick={runOriginalClassification}
                      style={{
                        padding: '8px 16px',
                        borderRadius: 6,
                        border: 'none',
                        background: (isAnalyzing || !inputText.trim()) ? 'var(--border)' : 'var(--accent)',
                        color: (isAnalyzing || !inputText.trim()) ? 'var(--text3)' : '#0D1117',
                        fontSize: 13,
                        fontWeight: 600,
                        cursor: (isAnalyzing || !inputText.trim()) ? 'not-allowed' : 'pointer',
                      }}
                    >
                      {isAnalyzing ? '분류 중...' : '메스 분류 실행'}
                    </button>
                  </div>
                )}
                {analysisResult && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <div style={{ fontSize: 12, color: 'var(--text3)', fontWeight: 600, marginBottom: 4 }}>
                      분류 제안 — 아래 뷰를 확인하면 해당 방에 맥락으로 저장됩니다
                    </div>
                    {analysisResult.assignments.map((a) => (
                      <div
                        key={a.view}
                        style={{
                          padding: '10px 12px',
                          border: '1px solid var(--border)',
                          borderRadius: 6,
                          background: 'var(--bg2)',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 6,
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <span style={{ fontSize: 12, fontWeight: 600, textTransform: 'uppercase' }}>
                            {CONTEXT_VIEW_DEFINITIONS[a.view].label}
                          </span>
                          <span style={{ fontSize: 10, padding: '2px 6px', borderRadius: 4, background: 'var(--border)', color: 'var(--text3)' }}>
                            확신도: {a.confidence}
                          </span>
                          {confirmingView === a.view && (
                            <span style={{ fontSize: 11, color: 'var(--accent)' }}>저장 중...</span>
                          )}
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--text2)' }}>{a.reason}</div>
                        {a.evidence.length > 0 && (
                          <div style={{ fontSize: 11, color: 'var(--text3)', marginTop: 4 }}>
                            근거: {a.evidence.join(' · ')}
                          </div>
                        )}
                        <button
                          type="button"
                          disabled={confirmingView === 'all'}
                          onClick={() => confirmAllViews()}
                          style={{
                            alignSelf: 'flex-start',
                            padding: '6px 12px',
                            borderRadius: 4,
                            border: 'none',
                            background: 'var(--accent)',
                            color: '#0D1117',
                            fontSize: 12,
                            fontWeight: 600,
                            cursor: confirmingView === 'all' ? 'not-allowed' : 'pointer',
                          }}
                        >
                          {confirmingView === 'all' ? '전체 저장 중...' : '전체 확인 · 저장'}
                        </button>
                      </div>
                    ))}
                    {analysisResult.unclassified_reason && (
                      <div style={{ fontSize: 12, color: 'var(--text3)', fontStyle: 'italic' }}>
                        미분류 사유: {analysisResult.unclassified_reason}
                      </div>
                    )}
                  </div>
                )}
                <div style={{ fontSize: 12, color: 'var(--text3)', fontStyle: 'italic' }}>
                  입력된 문서는 메스가 분류하여 각 방(거실·방·서재)의 맥락 뷰로 저장합니다. 방 선택은 자동으로 처리됩니다.
                </div>
              </div>
            </div>
          </div>
        )}
      </main>

      <style>{`
        .mobile-header-space { height: 0; }
        @media (max-width: 900px) {
          .yard-grid { grid-template-columns: 1fr !important; }
        }
        @media (max-width: 768px) {
          .mobile-header-space { height: 48px !important; }
        }
      `}</style>
    </div>
  );
}
