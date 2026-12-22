'use client';

import { Suspense, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { getSupabaseBrowser } from '@/lib/supabaseBrowser';

// HajunAI 비공개 게이트 로그인 화면.
// Google 로그인 → 서버(/api/auth/gate)가 허용 목록을 확인 → 게이트 쿠키 발급 → 원래 자리로.
function LoginInner() {
  const searchParams = useSearchParams();
  const nextRaw = searchParams.get('next') || '/dashboard';
  const next = nextRaw.startsWith('/') && !nextRaw.startsWith('//') ? nextRaw : '/dashboard';
  const [message, setMessage] = useState('HajunAI는 비공개 공간입니다.');
  const [busy, setBusy] = useState(false);
  const [denied, setDenied] = useState(false);
  const checked = useRef(false);

  useEffect(() => {
    if (checked.current) return;
    checked.current = true;
    const supabase = getSupabaseBrowser();
    if (!supabase) {
      setMessage('인증 설정이 없습니다. (NEXT_PUBLIC_SUPABASE_URL / ANON_KEY)');
      return;
    }
    supabase.auth.getSession().then(async ({ data }) => {
      const token = data.session?.access_token;
      if (!token) return;
      setBusy(true);
      setMessage('로그인을 확인하고 있어요…');
      try {
        const res = await fetch('/api/auth/gate', {
          method: 'POST',
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ access_token: token, owner_key: localStorage.getItem('corenull_owner_key') || undefined }),
        });
        if (res.ok) {
          const result = await res.json().catch(() => null);
          const ownerKey = result?.data?.owner_key;
          if (typeof ownerKey === 'string' && ownerKey) {
            localStorage.setItem('corenull_owner_key', ownerKey);
          }
          window.location.replace(next);
          return;
        }
        if (res.status === 403) {
          setDenied(true);
          setMessage('이 계정은 HajunAI에 들어올 수 없습니다.');
        } else {
          setMessage('로그인 확인에 실패했어요. 다시 시도해 주세요.');
        }
      } catch {
        setMessage('로그인 확인에 실패했어요. 다시 시도해 주세요.');
      } finally {
        setBusy(false);
      }
    });
  }, [next]);

  const signInGoogle = async () => {
    const supabase = getSupabaseBrowser();
    if (!supabase) {
      setMessage('인증 설정이 없습니다. (NEXT_PUBLIC_SUPABASE_URL / ANON_KEY)');
      return;
    }
    setBusy(true);
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: `${window.location.origin}/login?next=${encodeURIComponent(next)}` },
    });
    if (error) {
      setMessage('로그인에 실패했어요.');
      setBusy(false);
    }
  };

  const signOut = async () => {
    const supabase = getSupabaseBrowser();
    if (supabase) await supabase.auth.signOut();
    await fetch('/api/auth/gate', { method: 'DELETE' }).catch(() => null);
    setDenied(false);
    setMessage('HajunAI는 비공개 공간입니다.');
  };

  return (
    <main
      style={{
        minHeight: '100vh',
        display: 'grid',
        placeItems: 'center',
        background: '#F5F0E8',
        padding: 24,
      }}
    >
      <section
        style={{
          maxWidth: 420,
          width: '100%',
          borderRadius: 18,
          background: '#FEFCF8',
          padding: 32,
          color: '#2C1810',
          textAlign: 'center',
        }}
      >
        <div style={{ fontSize: 36, marginBottom: 8 }}>🏡</div>
        <h1 style={{ margin: '0 0 8px', fontSize: 22 }}>HajunAI</h1>
        <p role="status" style={{ lineHeight: 1.6, margin: '0 0 24px' }}>
          {message}
        </p>
        {denied ? (
          <button
            type="button"
            onClick={signOut}
            style={{
              width: '100%',
              padding: '12px 16px',
              borderRadius: 10,
              border: '1px solid #D8CBB8',
              background: 'transparent',
              cursor: 'pointer',
              fontSize: 15,
            }}
          >
            다른 계정으로 로그인
          </button>
        ) : (
          <button
            type="button"
            onClick={signInGoogle}
            disabled={busy}
            style={{
              width: '100%',
              padding: '12px 16px',
              borderRadius: 10,
              border: 'none',
              background: '#2C1810',
              color: '#FEFCF8',
              cursor: busy ? 'wait' : 'pointer',
              fontSize: 15,
              fontWeight: 600,
            }}
          >
            {busy ? '확인 중…' : 'Google로 로그인'}
          </button>
        )}
      </section>
    </main>
  );
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginInner />
    </Suspense>
  );
}
