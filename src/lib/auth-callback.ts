import type { EmailOtpType } from '@supabase/supabase-js';

export const CALLBACK_EXPIRED_MESSAGE = 'رابط التأكيد منتهي الصلاحية، يرجى طلب رابط جديد.';
export const CALLBACK_INVALID_MESSAGE = 'رابط التأكيد غير صالح أو تم استخدامه مسبقًا.';
export const CALLBACK_MISSING_MESSAGE = 'رابط الدخول غير صالح أو منتهي الصلاحية، يرجى طلب رابط جديد.';

export interface AuthCallbackParams {
  code: string | null;
  tokenHash: string | null;
  queryType: string | null;
  next: string | null;
  accessToken: string | null;
  refreshToken: string | null;
  hashType: string | null;
  urlError: string | null;
  urlErrorCode: string | null;
  urlErrorDescription: string | null;
  hasHash: boolean;
}

export interface AuthCallbackClient {
  auth: {
    exchangeCodeForSession: (
      code: string
    ) => Promise<{
      data?: { user?: { id: string } | null; session?: { user?: { id: string } | null } | null } | null;
      error?: { message?: string } | null;
    }>;
    getSession: () => Promise<{
      data?: { session?: { user?: { id: string } | null } | null } | null;
      error?: { message?: string } | null;
    }>;
    verifyOtp: (params: {
      token_hash: string;
      type: EmailOtpType;
    }) => Promise<{ data?: unknown; error?: { message?: string } | null }>;
    setSession: (params: {
      access_token: string;
      refresh_token: string;
    }) => Promise<{ data?: unknown; error?: { message?: string } | null }>;
    signOut: () => Promise<unknown>;
  };
  from: (table: string) => {
    select: (columns: string) => {
      eq: (column: string, value: string) => {
        maybeSingle: () => Promise<{
          data?: { id?: string; is_active?: boolean } | null;
          error?: { message?: string } | null;
        }>;
      };
    };
  };
}

export type AuthCallbackFlow = 'code' | 'token_hash' | 'fragment' | 'error' | 'missing';

export interface AuthCallbackResult {
  ok: boolean;
  flow: AuthCallbackFlow;
  destination: string;
}

export interface ProcessAuthCallbackInput {
  supabase: AuthCallbackClient | null;
  search: string;
  hash: string;
  getCurrentSearch?: () => string;
  clearFragment?: () => void;
}

function getNonEmptyParam(params: URLSearchParams, key: string): string | null {
  const value = params.get(key);
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

export function parseAuthCallbackParams(search: string, hash: string): AuthCallbackParams {
  const cleanSearch = search.startsWith('?') ? search.slice(1) : search;
  const cleanHash = hash.startsWith('#') ? hash.slice(1) : hash;
  const queryParams = new URLSearchParams(cleanSearch);
  const hashParams = new URLSearchParams(cleanHash);

  return {
    code: getNonEmptyParam(queryParams, 'code'),
    tokenHash: getNonEmptyParam(queryParams, 'token_hash'),
    queryType: getNonEmptyParam(queryParams, 'type'),
    next: getNonEmptyParam(queryParams, 'next'),
    accessToken: getNonEmptyParam(hashParams, 'access_token'),
    refreshToken: getNonEmptyParam(hashParams, 'refresh_token'),
    hashType: getNonEmptyParam(hashParams, 'type'),
    urlError: getNonEmptyParam(hashParams, 'error') || getNonEmptyParam(queryParams, 'error'),
    urlErrorCode:
      getNonEmptyParam(hashParams, 'error_code') || getNonEmptyParam(queryParams, 'error_code'),
    urlErrorDescription:
      getNonEmptyParam(hashParams, 'error_description') ||
      getNonEmptyParam(queryParams, 'error_description'),
    hasHash: cleanHash.length > 0,
  };
}

function isSafeInternalPath(path: string | null | undefined): path is string {
  if (!path) return false;
  if (!path.startsWith('/') || path.startsWith('//')) return false;
  if (path === '/auth/callback' || path.startsWith('/auth/callback?')) return false;
  return true;
}

export function resolveCallbackDestination(
  type: string | null | undefined,
  next?: string | null
): string {
  const normalizedType = typeof type === 'string' ? type.trim().toLowerCase() : '';
  if (normalizedType === 'invite' || normalizedType === 'recovery') {
    return '/reset-password';
  }
  if (normalizedType) {
    return '/';
  }
  if (isSafeInternalPath(next)) {
    return next;
  }
  return '/';
}

export function buildCallbackErrorRedirect(
  rawErrorMessage?: string | null,
  opts?: { missing?: boolean }
): string {
  let message = CALLBACK_INVALID_MESSAGE;
  if (opts?.missing) {
    message = CALLBACK_MISSING_MESSAGE;
  } else if (/expir/i.test(rawErrorMessage || '')) {
    message = CALLBACK_EXPIRED_MESSAGE;
  }
  const params = new URLSearchParams();
  params.set('error', 'auth_callback_failed');
  params.set('error_message', message);
  return `/login?${params.toString()}`;
}

export async function processAuthCallback(
  input: ProcessAuthCallbackInput
): Promise<AuthCallbackResult> {
  const { supabase, search, hash, getCurrentSearch, clearFragment } = input;
  const params = parseAuthCallbackParams(search, hash);

  const safeClearFragment = () => {
    if (params.hasHash && clearFragment) {
      clearFragment();
    }
  };

  if (!supabase) {
    safeClearFragment();
    return {
      ok: false,
      flow: 'missing',
      destination: buildCallbackErrorRedirect(null, { missing: true }),
    };
  }

  // (a) PKCE flow: query param ?code=...
  if (params.code) {
    const { data, error } = await supabase.auth.exchangeCodeForSession(params.code);
    let user = !error ? data?.user ?? data?.session?.user ?? null : null;

    // Handling @supabase/ssr detectSessionInUrl: true race where GoTrueClient._initialize()
    // already exchanged the code and stripped ?code= from window.location.search.
    if (error && getCurrentSearch) {
      const currentSearch = getCurrentSearch();
      const cleanCurrentSearch = currentSearch.startsWith('?')
        ? currentSearch.slice(1)
        : currentSearch;
      const currentCode = new URLSearchParams(cleanCurrentSearch).get('code');
      if (currentCode === null) {
        const sessionRes = await supabase.auth.getSession();
        if (!sessionRes.error && sessionRes.data?.session?.user) {
          user = sessionRes.data.session.user;
        }
      }
    }

    if (!user) {
      safeClearFragment();
      return {
        ok: false,
        flow: 'code',
        destination: buildCallbackErrorRedirect(error?.message),
      };
    }

    const { data: profile } = await supabase
      .from('profiles')
      .select('id, is_active')
      .eq('id', user.id)
      .maybeSingle();

    if (!profile || !profile.is_active) {
      await supabase.auth.signOut();
      safeClearFragment();
      return {
        ok: false,
        flow: 'code',
        destination: '/login?error=signup_disabled',
      };
    }

    safeClearFragment();
    return {
      ok: true,
      flow: 'code',
      destination: resolveCallbackDestination(params.queryType, params.next),
    };
  }

  // (b) OTP / token_hash flow: query params ?token_hash=...&type=...
  if (params.tokenHash && params.queryType) {
    const { error } = await supabase.auth.verifyOtp({
      token_hash: params.tokenHash,
      type: params.queryType as EmailOtpType,
    });

    safeClearFragment();
    if (error) {
      return {
        ok: false,
        flow: 'token_hash',
        destination: buildCallbackErrorRedirect(error.message),
      };
    }

    return {
      ok: true,
      flow: 'token_hash',
      destination: resolveCallbackDestination(params.queryType, params.next),
    };
  }

  // (c) Implicit flow: URL fragment #access_token=...&refresh_token=...
  if (params.accessToken && params.refreshToken) {
    const { error } = await supabase.auth.setSession({
      access_token: params.accessToken,
      refresh_token: params.refreshToken,
    });

    if (clearFragment) {
      clearFragment();
    }

    if (error) {
      return {
        ok: false,
        flow: 'fragment',
        destination: buildCallbackErrorRedirect(error.message),
      };
    }

    return {
      ok: true,
      flow: 'fragment',
      destination: resolveCallbackDestination(params.hashType || params.queryType, params.next),
    };
  }

  // (d) Explicit error returned in query or fragment
  if (params.urlError || params.urlErrorCode || params.urlErrorDescription) {
    safeClearFragment();
    const combinedError = [params.urlErrorCode, params.urlErrorDescription, params.urlError]
      .filter(Boolean)
      .join(' ');
    return {
      ok: false,
      flow: 'error',
      destination: buildCallbackErrorRedirect(combinedError),
    };
  }

  // (e) None of the three arrival shapes present
  safeClearFragment();
  return {
    ok: false,
    flow: 'missing',
    destination: buildCallbackErrorRedirect(null, { missing: true }),
  };
}
