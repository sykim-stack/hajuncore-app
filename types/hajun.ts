// types/hajun.ts
// 하준아이 마당·거실·방 구조 타입
// Single Source of Truth: hajun_yards / hajun_rooms / hajun_messages
// (기존 types/hajunai.ts의 DevContext/KnowledgeUnit과는 별개 — 구 스키마 건드리지 않음)

export type AuthorType = 'human' | 'ai';

export type MsgType =
  | 'doc_injection'
  | 'understanding'
  | 'question'
  | 'answer'
  | 'decision'
  | 'issue'
  | 'work_result';

export type HajunYard = {
  id: string;
  key: string;
  name: string;
  created_at: string;
};

export type HajunRoom = {
  id: string;
  yard_id: string;
  key: string;
  name: string;
  created_at: string;
};

export type HajunMediaRef = {
  id: string;
  media_type?: string | null;
  file_url?: string | null;
  thumbnail_url?: string | null;
  youtube_id?: string | null;
  event_tag?: string | null;
  content?: string | null;
  event_date?: string | null;
  is_public?: boolean | null;
  video_url?: string | null;
  video_platform?: string | null;
  content_type?: string | null;
  created_at?: string | null;
};

export type HajunMessage = {
  id: string;
  room_id: string;
  author_type: AuthorType;
  author_name: string;
  msg_type: MsgType;
  content: string;
  ref_ids: string[];
  metadata?: Record<string, unknown> | null;
  created_at: string;
  /** View-only resolution of ref_ids when metadata.source === 'corenull.media'. */
  media_refs?: HajunMediaRef[];
};

export type HajunRoomWithMessages = HajunRoom & { messages: HajunMessage[] };
export type HajunRoomWithLatest    = HajunRoom & { latest: HajunMessage | null };

export const MSG_TYPE_LABEL: Record<MsgType, string> = {
  doc_injection: '문서주입',
  understanding: '이해/정리',
  question:      '질문',
  answer:        '답변',
  decision:      '결정',
  issue:         '이슈',
  work_result:   '작업결과',
};

export const MSG_TYPE_COLOR: Record<MsgType, string> = {
  question:      '#58A6FF',
  understanding: '#3FB950',
  answer:        '#F0883E',
  decision:      '#D2A8FF',
  issue:         '#F78166',
  doc_injection: '#8B949E',
  work_result:   '#39C5CF',
};

export const MSG_TYPE_ORDER: MsgType[] = [
  'question', 'understanding', 'answer', 'decision', 'issue', 'doc_injection', 'work_result',
];

export const YARD_LABEL: Record<string, string> = {
  gwanje: '관제마당',
  gaebal: '개발마당',
  brainpool: '브라이언풀마당',
  product_validation: '상품검증마당',
  product_listing: '상품등록마당',
};

/** UI 탭 그룹 — 원본(분류 저장) vs 브라이언풀(본류) vs 창고(상품 검증·등록) */
export type YardTab = 'brainpool' | 'warehouse' | 'original';

export const YARD_GROUP: Record<string, YardTab> = {
  gwanje: 'brainpool',
  gaebal: 'brainpool',
  brainpool: 'brainpool',
  product_validation: 'warehouse',
  product_listing: 'warehouse',
};

/** 탭별 표시 순서 */
export const TAB_YARD_KEYS: Record<YardTab, readonly string[]> = {
  brainpool: ['gwanje', 'gaebal', 'brainpool'],
  warehouse: ['product_validation', 'product_listing'],
  original: [],
};

export const TAB_LABEL: Record<YardTab, string> = {
  brainpool: '브라이언풀',
  warehouse: '창고',
  original: '원본',
};
