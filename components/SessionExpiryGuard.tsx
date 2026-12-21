'use client';

import { useEffect, useState } from 'react';

/**
 * 게이트 쿠키가 만료된 채 화면이 열려 있으면 API가 401 hajunai_private를 돌려준다.
 * 원문 오류를 그대로 보여주지 않고, 다시 로그인할 길을 안내한다.
 * 입력 중이던 내용을 잃지 않도록 자동 이동하지 않고 배너로만 알린다.
 */
export default function SessionExpiryGuard() {
  const [expired, setExpired] = useState(false);
  const [nextPath, setNextPath] = useState('/');

  useEffect(() => {
    const originalFetch = window.fetch;
    let patched = true;

    window.fetch = async (...args: Parameters<typeof fetch>) => {
      const response = await originalFetch(...args);
      if (patched && response.status === 401 && !window.location.pathname.startsWith('/login')) {
        try {
          const data = await response.clone().json();
          if (data?._error === 'hajunai_private') {
            setNextPath(`${window.location.pathname}${window.location.search}`);
            setExpired(true);
          }
        } catch {
          // JSON이 아닌 401은 기존 화면 처리에 맡긴다.
        }
      }
      return response;
    };

    return () => {
      patched = false;
      window.fetch = originalFetch;
    };
  }, []);

  if (!expired) return null;

  return (
    <div
      role="alert"
      style={{
        position: 'fixed',
        left: 16,
        right: 16,
        bottom: 16,
        zIndex: 9999,
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 12,
        padding: '14px 16px',
        borderRadius: 14,
        background: '#fff7e6',
        border: '1px solid #e5b85c',
        color: '#5c4300',
        boxShadow: '0 12px 32px rgba(0,0,0,0.18)',
        fontSize: 14,
        lineHeight: 1.5,
      }}
    >
      <span>로그인이 만료됐어요. 하준아이는 비공개 공간이라 다시 로그인해야 이어서 쓸 수 있어요.</span>
      <a
        href={`/login?next=${encodeURIComponent(nextPath)}`}
        style={{
          flexShrink: 0,
          padding: '8px 14px',
          borderRadius: 999,
          background: '#111629',
          color: '#fff',
          fontWeight: 700,
          textDecoration: 'none',
        }}
      >
        다시 로그인
      </a>
    </div>
  );
}
