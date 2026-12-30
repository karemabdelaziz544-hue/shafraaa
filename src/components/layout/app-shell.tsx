'use client';

import React, { useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { AlertTriangle, RefreshCw, Unlock, X } from 'lucide-react';
import { useShop } from '@/lib/store/shop-store';
import { canAccessRoute } from '@/lib/rbac';
import { DesktopSidebar } from '@/components/layout/desktop-sidebar';
import { MobileBottomNav } from '@/components/layout/mobile-bottom-nav';
import { Header } from '@/components/layout/header';
import { ShopFavicon } from '@/components/layout/shop-favicon';
import { TopProgressBar } from '@/components/motion/top-progress-bar';
import { RouteTransition } from '@/components/motion/route-transition';
import { DashboardSkeleton } from '@/components/ui/skeleton';
import { PREFETCH_ROUTES } from '@/lib/motion';
import { ICON_TOKENS } from '@/lib/design-tokens';
import { getArabicValidationMessage } from '@/lib/validation';

export const NEUTRAL_DASHBOARD_TITLE = 'لوحة إدارة المحل';

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const {
    shopId,
    shopName,
    isAuthChecking,
    isAuthenticated,
    isSupabaseConfigured,
    permissions,
    cloudError,
    syncError,
    clearSyncError,
    closedTodayPrompt,
    dismissClosedTodayPrompt,
    reopenClosedDay,
    can,
    userRole,
    isPlatformAdmin = false,
    refreshFromCloud,
  } = useShop();

  const isShopIdentityResolved = Boolean(shopId && (shopName || '').trim());

  const [reopenTodayReason, setReopenTodayReason] = useState('استكمال عمليات اليوم بعد الإقفال اليومي');
  const [isReopeningToday, setIsReopeningToday] = useState(false);
  const canReopenToday = userRole === 'admin' || can('closing.manage');

  const isPlatformRoute = pathname === '/platform' || pathname.startsWith('/platform/');
  const routeAllowed = isPlatformRoute
    ? Boolean(isPlatformAdmin)
    : canAccessRoute(pathname, permissions);

  const isAuthStandaloneRoute =
    pathname === '/login' ||
    pathname === '/forgot-password' ||
    pathname === '/reset-password' ||
    pathname === '/auth/callback';

  // تحديث عنوان المتصفح تلقائياً على كل مسار مصدّق وعند تغيير اسم المحل، وبعنوان محايد قبل حسم الهوية
  useEffect(() => {
    if (typeof document === 'undefined' || isAuthStandaloneRoute) return;

    const trimmedShopName = (shopName || '').trim();
    const desiredTitle =
      (!isSupabaseConfigured || isShopIdentityResolved) && trimmedShopName
        ? `${trimmedShopName} | ${NEUTRAL_DASHBOARD_TITLE}`
        : NEUTRAL_DASHBOARD_TITLE;

    if (document.title !== desiredTitle) {
      document.title = desiredTitle;
    }

    if (typeof MutationObserver === 'function' && document.head) {
      const observer = new MutationObserver(() => {
        if (document.title !== desiredTitle) {
          document.title = desiredTitle;
        }
      });
      observer.observe(document.head, {
        childList: true,
        subtree: true,
        characterData: true,
      });
      return () => {
        observer.disconnect();
      };
    }
  }, [pathname, isAuthStandaloneRoute, isSupabaseConfigured, isShopIdentityResolved, shopName]);

  // تعريب جميع رسائل التحقق الافتراضية للمتصفح (HTML5 constraint validation) في كل النماذج
  useEffect(() => {
    if (typeof document === 'undefined') return;

    const handleInvalid = (event: Event) => {
      const target = event.target;
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLSelectElement ||
        target instanceof HTMLTextAreaElement
      ) {
        const msg = getArabicValidationMessage(target);
        target.setCustomValidity(msg);
      }
    };

    const handleClearValidity = (event: Event) => {
      const target = event.target;
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLSelectElement ||
        target instanceof HTMLTextAreaElement
      ) {
        if (target.validationMessage) {
          target.setCustomValidity('');
        }
      }
    };

    document.addEventListener('invalid', handleInvalid, true);
    document.addEventListener('input', handleClearValidity, true);
    document.addEventListener('change', handleClearValidity, true);
    return () => {
      document.removeEventListener('invalid', handleInvalid, true);
      document.removeEventListener('input', handleClearValidity, true);
      document.removeEventListener('change', handleClearValidity, true);
    };
  }, []);

  // التحقق الفوري على مستوى الواجهة وإعادة التوجيه عند محاولة فتح مسار غير مصرح به
  useEffect(() => {
    if (isSupabaseConfigured && !isAuthChecking && isAuthenticated && !routeAllowed) {
      router.replace('/no-permission');
    }
  }, [isAuthChecking, isAuthenticated, isSupabaseConfigured, routeAllowed, router]);

  // تحميل استباقي خفيف للمسارات المصرح للمستخدم بفتحها فقط
  useEffect(() => {
    if (!isAuthenticated || isAuthStandaloneRoute) return;
    const runPrefetch = () => {
      PREFETCH_ROUTES.forEach((route) => {
        if (route !== pathname && canAccessRoute(route, permissions)) {
          router.prefetch(route);
        }
      });
    };

    const w = window as unknown as {
      requestIdleCallback?: (cb: () => void) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof w.requestIdleCallback === 'function') {
      const id = w.requestIdleCallback(runPrefetch);
      return () => w.cancelIdleCallback?.(id);
    }
    const timer = setTimeout(runPrefetch, 450);
    return () => clearTimeout(timer);
  }, [isAuthenticated, isAuthStandaloneRoute, pathname, permissions, router]);

  if (isAuthStandaloneRoute) {
    return (
      <>
        <TopProgressBar />
        <main className="flex-1 min-h-screen flex items-center justify-center bg-canvas p-4 w-full">
          <RouteTransition>{children}</RouteTransition>
        </main>
      </>
    );
  }

  if (
    isSupabaseConfigured &&
    (isAuthChecking || !isAuthenticated || !routeAllowed || (!isShopIdentityResolved && !cloudError))
  ) {
    return (
      <>
        <TopProgressBar />
        <div className="flex-1 min-h-screen p-4 sm:p-6 max-w-7xl w-full mx-auto">
          <DashboardSkeleton />
        </div>
      </>
    );
  }

  if (isSupabaseConfigured && !isShopIdentityResolved && cloudError) {
    return (
      <>
        <TopProgressBar />
        <div className="flex-1 min-h-screen p-4 sm:p-6 max-w-2xl w-full mx-auto flex items-center justify-center">
          <div className="w-full p-5 rounded-2xl bg-danger-bg border border-danger-border text-danger-text space-y-3">
            <div className="flex items-start gap-2.5">
              <AlertTriangle strokeWidth={ICON_TOKENS.strokeWidth} className="w-5 h-5 text-danger shrink-0 mt-0.5" />
              <div>
                <p className="font-bold text-sm">تعذر تحميل بيانات المحل</p>
                <p className="text-xs mt-1">{cloudError}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void refreshFromCloud()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-surface border border-line text-ink-strong text-xs font-bold hover:bg-surface-alt"
            >
              <RefreshCw strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
              <span>إعادة المحاولة</span>
            </button>
          </div>
        </div>
      </>
    );
  }

  const activeError = syncError || cloudError;

  return (
    <>
      <ShopFavicon />
      <TopProgressBar />

      {/* الشريط الجانبي للشاشات الكبيرة */}
      <DesktopSidebar />

      {/* الحاوية الرئيسية للتطبيق */}
      <div className="flex-1 min-w-0 flex flex-col min-h-screen pb-20 lg:pb-6 overflow-x-hidden">
        <Header />
        <main className="flex-1 p-4 sm:p-6 max-w-7xl w-full mx-auto">
          {activeError && (
            <div className="mb-4 p-3.5 rounded-2xl bg-danger-bg border border-danger-border text-danger-text text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 no-print">
              <div className="flex items-start gap-2.5">
                <AlertTriangle strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-danger shrink-0 mt-0.5" />
                <div>
                  <p className="font-black text-danger-text">مشكلة في الاتصال أو الحفظ بقاعدة بيانات Supabase</p>
                  <p className="text-danger-text/90 mt-0.5 break-words">{activeError}</p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void refreshFromCloud()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-truffle text-truffle-ink font-bold hover:opacity-90 transition-opacity active:scale-95"
                >
                  <RefreshCw strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
                  <span>إعادة الفحص</span>
                </button>
                {syncError && (
                  <button
                    type="button"
                    onClick={clearSyncError}
                    className="p-1.5 rounded-lg text-danger-text hover:bg-danger/10"
                    title="إغلاق التنبيه"
                  >
                    <X strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          )}
          <RouteTransition>{children}</RouteTransition>
        </main>
      </div>

      {/* نافذة إعادة فتح يوم اليوم بضغطة واحدة مع تسجيل السبب (بدلاً من تجميد اليوم) */}
      {closedTodayPrompt && (
        <div className="fixed inset-0 z-50 bg-ink-strong/45 flex items-center justify-center p-4 no-print">
          <div className="bg-surface border border-line rounded-card max-w-md w-full p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-line pb-3">
              <h2 className="text-base font-black text-ink-strong flex items-center gap-2">
                <Unlock strokeWidth={ICON_TOKENS.strokeWidth} className="w-5 h-5 text-warning" />
                <span>اليوم ({closedTodayPrompt.closeDate}) مقفل مسبقاً</span>
              </h2>
              <button
                type="button"
                aria-label="إغلاق"
                onClick={dismissClosedTodayPrompt}
                className="text-ink-muted hover:text-ink-strong"
              >
                <X strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-ink leading-relaxed">{closedTodayPrompt.message}</p>

            {canReopenToday ? (
              <div className="space-y-3">
                <div>
                  <label className="text-xs font-bold text-ink block mb-1">
                    سبب إعادة فتح اليوم (يُسجَّل تلقائياً في سجل التدقيق)
                  </label>
                  <input
                    type="text"
                    value={reopenTodayReason}
                    onChange={(e) => setReopenTodayReason(e.target.value)}
                    placeholder="مثال: استكمال المبيعات والعمليات بعد الإقفال..."
                    className="w-full h-10 px-3 text-xs border border-line bg-surface text-ink-strong rounded-control focus:outline-none focus:border-primary"
                  />
                </div>
                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={dismissClosedTodayPrompt}
                    className="px-3.5 py-2 rounded-control border border-line text-xs font-bold text-ink hover:bg-surface-alt"
                  >
                    إلغاء
                  </button>
                  <button
                    type="button"
                    disabled={isReopeningToday || reopenTodayReason.trim().length < 3}
                    onClick={async () => {
                      setIsReopeningToday(true);
                      const res = await reopenClosedDay({
                        closeDate: closedTodayPrompt.closeDate,
                        reason: reopenTodayReason.trim(),
                      });
                      setIsReopeningToday(false);
                      if (res.ok) {
                        dismissClosedTodayPrompt();
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-control bg-primary text-primary-fg text-xs font-bold hover:opacity-90 disabled:opacity-50"
                  >
                    <Unlock strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
                    <span>{isReopeningToday ? 'جاري إعادة الفتح...' : 'إعادة فتح اليوم وإكمال العمل'}</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-end pt-1">
                <button
                  type="button"
                  onClick={dismissClosedTodayPrompt}
                  className="px-4 py-2 rounded-control bg-primary text-primary-fg text-xs font-bold"
                >
                  حسناً
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* شريط التنقل السفلي للهواتف الذكية */}
      <MobileBottomNav />
    </>
  );
}
