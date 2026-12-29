'use client';

import React, { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { LogIn, Lock, Mail, ShieldCheck, KeyRound, AlertTriangle, ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { createClient } from '@/lib/supabase/client';
import { useShop } from '@/lib/store/shop-store';
import { ICON_TOKENS } from '@/lib/design-tokens';

export const LOGIN_REQUEST_TIMEOUT_MS = 12_000;
export const LOGIN_REDIRECT_FALLBACK_MS = 1_500;
export const LOGIN_REDIRECT_ERROR_MS = 6_000;

export function resolveSafeRedirectTarget(redirectTo?: string | null, fallback = '/'): string {
  const candidate = typeof redirectTo === 'string' ? redirectTo.trim() : '';
  if (!candidate.startsWith('/') || candidate.startsWith('//')) {
    return fallback;
  }
  if (candidate === '/login' || candidate.startsWith('/login?')) {
    return fallback;
  }
  return candidate;
}

function resolveDefaultRouteFromPermissions(
  permissions?: Record<string, boolean> | null
): string {
  if (!permissions) return '/';
  const order: Array<{ href: string; key: string }> = [
    { href: '/', key: 'dashboard.view' },
    { href: '/sales/new', key: 'pos.view' },
    { href: '/reports', key: 'reports.view' },
    { href: '/expenses', key: 'expenses.view' },
    { href: '/sales', key: 'sales.view' },
    { href: '/customers', key: 'customers.view' },
    { href: '/suppliers', key: 'suppliers.view' },
    { href: '/inventory', key: 'inventory.view' },
    { href: '/drawer', key: 'drawer.view' },
    { href: '/products', key: 'products.view' },
    { href: '/delivery', key: 'delivery.view' },
  ];
  const found = order.find((item) => Boolean(permissions[item.key]));
  return found ? found.href : '/no-permission';
}

export interface LoginClientProps {
  initialShopName: string;
  redirectFallbackMs?: number;
  redirectErrorMs?: number;
  requestTimeoutMs?: number;
  hardNavigate?: (url: string) => void;
}

interface RedirectTracker {
  startedFor: string | null;
  fallbackTimer: ReturnType<typeof setTimeout> | null;
  errorTimer: ReturnType<typeof setTimeout> | null;
  mounted: boolean;
}

function clearRedirectTimers(tracker: RedirectTracker) {
  if (tracker.fallbackTimer !== null) {
    clearTimeout(tracker.fallbackTimer);
    tracker.fallbackTimer = null;
  }
  if (tracker.errorTimer !== null) {
    clearTimeout(tracker.errorTimer);
    tracker.errorTimer = null;
  }
}

function LoginFormContent({
  initialShopName,
  redirectFallbackMs = LOGIN_REDIRECT_FALLBACK_MS,
  redirectErrorMs = LOGIN_REDIRECT_ERROR_MS,
  requestTimeoutMs = LOGIN_REQUEST_TIMEOUT_MS,
  hardNavigate,
}: LoginClientProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const shopCtx = useShop();
  const {
    completeFastLogin,
    shopName: storeShopName,
    isAuthenticated = false,
    isAuthChecking = false,
    permissions,
  } = shopCtx;
  const displayShopName = storeShopName && storeShopName !== 'محل شفرة' ? storeShopName : initialShopName;

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [mode, setMode] = useState<'login' | 'reset'>('login');
  const [isLoading, setIsLoading] = useState(false);
  const [fallbackRedirectUrl, setFallbackRedirectUrl] = useState<string | null>(null);
  const [showRequestNewLink, setShowRequestNewLink] = useState(false);
  const [message, setMessage] = useState<{ type: 'info' | 'error'; text: string } | null>(null);
  const [tracker] = useState<RedirectTracker>(() => ({
    startedFor: null,
    fallbackTimer: null,
    errorTimer: null,
    mounted: true,
  }));

  const isStillOnLoginPath = () => {
    if (typeof window === 'undefined') return true;
    const path = window.location?.pathname;
    if (!path) return true;
    return path === '/login';
  };

  const navigateAfterLogin = (rawTarget?: string | null) => {
    const target = resolveSafeRedirectTarget(rawTarget);
    if (tracker.startedFor === target && tracker.errorTimer !== null) {
      return;
    }

    clearRedirectTimers(tracker);
    tracker.startedFor = target;
    setFallbackRedirectUrl(null);
    router.replace(target);

    tracker.fallbackTimer = setTimeout(() => {
      tracker.fallbackTimer = null;
      if (!tracker.mounted || !isStillOnLoginPath()) return;
      if (hardNavigate) {
        hardNavigate(target);
      } else if (typeof window !== 'undefined' && typeof window.location?.assign === 'function') {
        window.location.assign(target);
      }
    }, redirectFallbackMs);

    tracker.errorTimer = setTimeout(() => {
      tracker.errorTimer = null;
      if (!tracker.mounted || !isStillOnLoginPath()) return;
      tracker.startedFor = null;
      setIsLoading(false);
      setFallbackRedirectUrl(target);
      setMessage({
        type: 'error',
        text: 'تم تسجيل الدخول بنجاح، لكن تعذر الانتقال التلقائي. اضغط على «المتابعة إلى لوحة التحكم» أدناه أو أعد المحاولة.',
      });
    }, redirectErrorMs);
  };

  useEffect(() => {
    tracker.mounted = true;
    return () => {
      tracker.mounted = false;
      clearRedirectTimers(tracker);
    };
  }, [tracker]);

  useEffect(() => {
    const errorCode = searchParams.get('error');
    const errorMessage = searchParams.get('error_message');
    if (errorCode === 'auth_callback_failed') {
      setShowRequestNewLink(true);
      setMessage({
        type: 'error',
        text: errorMessage || 'تعذر التحقق من رابط الدخول أو انتهت صلاحيته. يرجى المحاولة مرة أخرى.',
      });
    } else if (errorMessage) {
      setShowRequestNewLink(false);
      setMessage({
        type: 'error',
        text: errorMessage,
      });
    } else if (searchParams.get('deactivated') === '1') {
      setShowRequestNewLink(false);
      setMessage({
        type: 'error',
        text: 'تم إيقاف هذا الحساب من قِبل مدير النظام ولا يمكنه الدخول.',
      });
    } else if (searchParams.get('timeout') === '1') {
      setShowRequestNewLink(false);
      setMessage({
        type: 'error',
        text: 'انتهت مهلة الجلسة بسبب عدم النشاط. يرجى تسجيل الدخول مرة أخرى.',
      });
    } else if (searchParams.get('error') === 'signup_disabled') {
      setShowRequestNewLink(false);
      setMessage({
        type: 'error',
        text: 'التسجيل العام معطّل. الحسابات يتم إنشاؤها من قِبل مدير النظام فقط.',
      });
    }
  }, [searchParams]);

  // إذا كانت الجلسة موجودة بالفعل على صفحة الدخول، نوجّه المستخدم فوراً مع آلية بديلة ومهلة حماية
  useEffect(() => {
    if (isAuthChecking || !isAuthenticated) return;
    const target = resolveDefaultRouteFromPermissions(permissions);
    navigateAfterLogin(target);
  }, [isAuthChecking, isAuthenticated, permissions]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLoading) return;
    clearRedirectTimers(tracker);
    tracker.startedFor = null;
    setIsLoading(true);
    setFallbackRedirectUrl(null);
    setMessage(null);

    const supabase = createClient();
    if (!supabase) {
      setIsLoading(false);
      navigateAfterLogin('/');
      return;
    }

    try {
      if (mode === 'reset') {
        const res = await fetch('/api/auth/reset-password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: email.trim() }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok) {
          throw new Error(data.error || 'تعذر إرسال رابط استعادة كلمة المرور');
        }
        setMessage({ type: 'info', text: data.message });
        setMode('login');
        setIsLoading(false);
        return;
      }

      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const reqTimer = controller
        ? setTimeout(() => controller.abort(), requestTimeoutMs)
        : null;

      let res: Response;
      try {
        res = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: email.trim(),
            password,
          }),
          signal: controller?.signal,
        });
      } catch (fetchErr: any) {
        if (fetchErr?.name === 'AbortError') {
          throw new Error('انتهت مهلة الاتصال بالخادم أثناء تسجيل الدخول. يرجى التحقق من الاتصال والمحاولة مرة أخرى.');
        }
        throw fetchErr;
      } finally {
        if (reqTimer !== null) {
          clearTimeout(reqTimer);
        }
      }

      const data = await res.json().catch(() => null);
      if (!data) {
        throw new Error('استجابة غير متوقعة من الخادم أثناء تسجيل الدخول. يرجى المحاولة مرة أخرى.');
      }
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'بيانات الدخول غير صحيحة');
      }

      if (data.user && data.bootstrap) {
        try {
          await completeFastLogin({
            user: data.user,
            session: data.session || null,
            bootstrap: data.bootstrap,
          });
        } catch {
          // لا نمنع الانتقال إلى لوحة التحكم إذا نجح إنشاء الجلسة على الخادم
        }
      }

      const target =
        data.redirectTo ||
        (data.bootstrap?.permissions
          ? resolveDefaultRouteFromPermissions(data.bootstrap.permissions)
          : '/');
      navigateAfterLogin(target);
    } catch (err: any) {
      clearRedirectTimers(tracker);
      tracker.startedFor = null;
      setMessage({
        type: 'error',
        text: err.message || 'تعذر إتمام الطلب',
      });
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-[80vh] flex items-center justify-center p-4 w-full">
      <Card className="max-w-md w-full">
        <CardHeader className="text-center pb-4 flex-col items-center bg-surface border-b border-divider">
          <div className="w-12 h-12 rounded-control bg-primary text-primary-fg flex items-center justify-center mx-auto mb-3">
            {mode === 'reset' ? (
              <KeyRound strokeWidth={ICON_TOKENS.strokeWidth} className="w-6 h-6" />
            ) : (
              <ShieldCheck strokeWidth={ICON_TOKENS.strokeWidth} className="w-6 h-6" />
            )}
          </div>
          <CardTitle className="text-page-title font-bold text-ink-strong">
            {mode === 'reset' ? 'استعادة كلمة المرور عبر البريد' : `تسجيل دخول ${displayShopName}`}
          </CardTitle>
          <p className="text-label text-ink-muted mt-1">
            لوحة إدارة المحل للتجزئة - مصر (EGP)
          </p>
        </CardHeader>

        <CardContent className="p-5 sm:p-6">
          <form onSubmit={handleSubmit} className="space-y-4">
            {message && (
              <div
                role={message.type === 'error' ? 'alert' : 'status'}
                className={`p-3 rounded-xl text-xs font-semibold border flex flex-col gap-2 ${
                  message.type === 'error'
                    ? 'bg-danger-bg border-danger-border text-danger-text'
                    : 'bg-info-bg border-info-border text-ink-strong'
                }`}
              >
                <div className="flex items-start gap-2">
                  {message.type === 'error' && (
                    <AlertTriangle strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 shrink-0 mt-0.5" />
                  )}
                  <span>{message.text}</span>
                </div>
                {showRequestNewLink && message.type === 'error' && (
                  <Link
                    href="/forgot-password"
                    className="underline font-bold self-start"
                  >
                    طلب رابط جديد
                  </Link>
                )}
                {fallbackRedirectUrl && (
                  <a
                    href={fallbackRedirectUrl}
                    className="inline-flex items-center justify-center gap-1.5 self-start px-3 py-1.5 rounded-lg bg-primary text-primary-fg text-xs font-bold hover:opacity-90 transition-opacity"
                  >
                    <span>المتابعة إلى لوحة التحكم</span>
                    <ArrowLeft strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
                  </a>
                )}
              </div>
            )}

            <div>
              <label className="text-xs font-bold text-ink block mb-1">البريد الإلكتروني</label>
              <div className="relative">
                <Mail strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-ink-muted absolute right-3.5 top-3.5" />
                <input
                  type="email"
                  required
                  disabled={isLoading}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@example.com"
                  autoComplete="email"
                  className="w-full h-11 pr-10 pl-3 text-sm border border-line bg-surface text-ink-strong placeholder:text-ink-muted rounded-xl text-left focus:outline-none focus:border-flame focus:ring-2 focus:ring-flame/25 disabled:opacity-60"
                  dir="ltr"
                />
              </div>
            </div>

            {mode === 'login' && (
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-bold text-ink">كلمة المرور</label>
                  <Link
                    href="/forgot-password"
                    className="text-[11px] font-bold text-danger-text dark:text-flame hover:underline"
                  >
                    هل نسيت كلمة المرور؟
                  </Link>
                </div>
                <div className="relative">
                  <Lock strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-ink-muted absolute right-3.5 top-3.5" />
                  <input
                    type="password"
                    required
                    disabled={isLoading}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    autoComplete="current-password"
                    className="w-full h-11 pr-10 pl-3 text-sm border border-line bg-surface text-ink-strong placeholder:text-ink-muted rounded-xl text-left focus:outline-none focus:border-flame focus:ring-2 focus:ring-flame/25 disabled:opacity-60"
                    dir="ltr"
                  />
                </div>
              </div>
            )}

            <Button
              type="submit"
              size="xl"
              variant="primary"
              isLoading={isLoading}
              className="w-full font-bold shadow-accent"
            >
              <LogIn strokeWidth={ICON_TOKENS.strokeWidth} className="w-5 h-5 ml-2" />
              <span>
                {isLoading
                  ? mode === 'reset'
                    ? 'جاري إرسال الرابط...'
                    : 'جاري التحقق والدخول...'
                  : mode === 'reset'
                  ? 'إرسال رابط إعادة التعيين'
                  : 'دخول لوحة التحكم'}
              </span>
            </Button>

            {mode === 'reset' ? (
              <div className="text-center pt-2">
                <button
                  type="button"
                  disabled={isLoading}
                  onClick={() => {
                    setMode('login');
                    setMessage(null);
                  }}
                  className="text-xs text-danger-text dark:text-flame hover:underline font-bold"
                >
                  العودة إلى تسجيل الدخول
                </button>
              </div>
            ) : (
              <p className="text-center text-[11px] text-ink-muted pt-1">
                الحسابات يتم إنشاؤها من قِبل مدير النظام فقط من داخل لوحة التحكم.
              </p>
            )}
          </form>
        </CardContent>
      </Card>
    </div>
  );
}

export function LoginClient(props: LoginClientProps) {
  return (
    <Suspense fallback={null}>
      <LoginFormContent {...props} />
    </Suspense>
  );
}
