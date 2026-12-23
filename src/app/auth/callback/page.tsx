'use client';

import React, { useEffect, useRef } from 'react';
import { createClient } from '@/lib/supabase/client';
import { processAuthCallback, type AuthCallbackClient } from '@/lib/auth-callback';

interface CapturedLocation {
  search: string;
  hash: string;
  pathname: string;
}

export default function AuthCallbackPage() {
  const capturedRef = useRef<CapturedLocation | null>(null);
  if (capturedRef.current === null && typeof window !== 'undefined') {
    capturedRef.current = {
      search: window.location.search || '',
      hash: window.location.hash || '',
      pathname: window.location.pathname || '/auth/callback',
    };
  }

  const hasRunRef = useRef(false);

  useEffect(() => {
    if (hasRunRef.current) return;
    hasRunRef.current = true;

    const captured = capturedRef.current ?? {
      search: typeof window !== 'undefined' ? window.location.search || '' : '',
      hash: typeof window !== 'undefined' ? window.location.hash || '' : '',
      pathname: typeof window !== 'undefined' ? window.location.pathname || '/auth/callback' : '/auth/callback',
    };

    const clearFragment = () => {
      if (typeof window === 'undefined' || typeof window.history?.replaceState !== 'function') {
        return;
      }
      const nextUrl = `${window.location.pathname || captured.pathname}${window.location.search || ''}`;
      window.history.replaceState(null, '', nextUrl);
    };

    const supabase = createClient() as unknown as AuthCallbackClient | null;

    void processAuthCallback({
      supabase,
      search: captured.search,
      hash: captured.hash,
      getCurrentSearch: () => (typeof window !== 'undefined' ? window.location.search || '' : ''),
      clearFragment,
    }).then((result) => {
      if (typeof window !== 'undefined') {
        window.location.replace(result.destination);
      }
    });
  }, []);

  return (
    <div className="min-h-[80vh] flex items-center justify-center p-4 w-full">
      <p className="text-sm font-semibold text-ink-muted" role="status" aria-live="polite">
        جاري التحقق من رابط الدخول...
      </p>
    </div>
  );
}
