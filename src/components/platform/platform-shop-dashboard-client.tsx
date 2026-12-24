'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  Building2,
  Package,
  Users,
  ShoppingCart,
  AlertTriangle,
  Power,
  Vault,
  CheckCircle2,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { FormReportSkeleton } from '@/components/ui/skeleton';
import { formatArabicDateTime, formatCurrency } from '@/lib/formatters';
import { ROLE_LABELS, normalizeRoleKey } from '@/lib/rbac';
import { ICON_TOKENS } from '@/lib/design-tokens';
import { localizeAuthAndValidationError } from '@/lib/error-messages';
import {
  PLATFORM_STORE_STATE_LABELS,
  STORE_NOT_READY_ACTIVATION_MESSAGE,
  getPlatformStoreBadgeVariant,
  resolvePlatformStoreState,
  type PlatformStoreState,
} from '@/lib/platform/store-readiness';

interface ShopDetailData {
  shop: {
    id: string;
    name: string;
    owner_name: string;
    phone: string | null;
    currency: string;
    timezone: string;
    created_at: string;
    isOpen: boolean;
    storeReady?: boolean;
    storeState?: PlatformStoreState;
    activeGovernoratesCount?: number;
    unconfiguredGovernoratesCount?: number;
    closedMessage: string;
  };
  summary: {
    productsCount: number;
    customersCount: number;
    salesCount: number;
    recentRevenue: number;
    usersCount: number;
    latestDrawer: {
      session_number: number;
      status: string;
      opening_cash: number;
      expected_cash: number;
      opened_at: string;
    } | null;
  };
  users: Array<{
    id: string;
    full_name: string;
    email: string;
    role: string;
    is_active: boolean;
    last_login_at: string | null;
  }>;
  products: Array<{
    id: string;
    name: string;
    category_name: string;
    sale_price: number;
    current_stock: number;
    unit: string;
  }>;
  sales: Array<{
    id: string;
    invoice_number: string;
    customer_name: string;
    total_amount: number;
    paid_amount: number;
    payment_method: string;
    status: string;
    created_at: string;
  }>;
}

export function PlatformShopDashboardClient({ shopId }: { shopId: string }) {
  const [data, setData] = useState<ShopDetailData | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isToggling, setIsToggling] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const loadShop = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await fetch(`/api/platform/shops/${shopId}`, { cache: 'no-store' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.ok) {
        setFeedback({
          ok: false,
          text: localizeAuthAndValidationError(json.error, 'تعذر تحميل بيانات الداشبورد.'),
        });
        return;
      }
      setData(json);
    } catch (err: any) {
      setFeedback({
        ok: false,
        text: localizeAuthAndValidationError(err?.message, 'تعذر الاتصال بالخادم.'),
      });
    } finally {
      setIsLoading(false);
    }
  }, [shopId]);

  useEffect(() => {
    void loadShop();
  }, [loadShop]);

  const handleToggle = async () => {
    if (!data) return;
    const nextOpen = !data.shop.isOpen;
    const currentState =
      data.shop.storeState ??
      resolvePlatformStoreState(data.shop.isOpen, data.shop.storeReady ?? true);
    if (nextOpen && currentState === 'not_ready') {
      setFeedback({ ok: false, text: STORE_NOT_READY_ACTIVATION_MESSAGE });
      return;
    }
    setIsToggling(true);
    setFeedback(null);
    try {
      const res = await fetch(`/api/platform/shops/${shopId}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isOpen: nextOpen }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.ok) {
        setFeedback({
          ok: false,
          text: localizeAuthAndValidationError(json.error, 'تعذر تغيير حالة الداشبورد.'),
        });
        return;
      }
      setData((prev) =>
        prev
          ? {
              ...prev,
              shop: {
                ...prev.shop,
                isOpen: nextOpen,
                storeState: resolvePlatformStoreState(nextOpen, prev.shop.storeReady ?? true),
              },
            }
          : prev
      );
      setFeedback({ ok: true, text: json.message || 'تم تحديث حالة الداشبورد.' });
    } catch (err: any) {
      setFeedback({
        ok: false,
        text: localizeAuthAndValidationError(err?.message, 'تعذر الاتصال بالخادم.'),
      });
    } finally {
      setIsToggling(false);
    }
  };

  if (isLoading) return <FormReportSkeleton />;

  if (!data) {
    return (
      <div className="space-y-4">
        <Link
          href="/platform/shops"
          className="inline-flex items-center gap-1.5 text-xs font-bold text-primary hover:underline"
        >
          <ArrowRight strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
          <span>العودة إلى قائمة الداشبوردات</span>
        </Link>
        <div
          role="alert"
          className="p-4 rounded-xl bg-danger-bg border border-danger-border text-danger-text text-sm font-bold flex items-center gap-2"
        >
          <AlertTriangle strokeWidth={ICON_TOKENS.strokeWidth} className="w-5 h-5 shrink-0" />
          <span>{feedback?.text || 'الداشبورد غير موجود.'}</span>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="p-3 rounded-xl bg-primary-tint border border-primary/25 text-xs font-bold text-primary flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <span className="flex items-center gap-2">
          <Building2 strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 shrink-0" />
          <span>عرض الداشبورد بصلاحية مدير المنصة (للمتابعة والإدارة دون تغيير الداشبورد الحالي)</span>
        </span>
        <Link href="/platform/shops" className="inline-flex items-center gap-1 underline underline-offset-2 shrink-0">
          <ArrowRight strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
          <span>العودة إلى الداشبوردات</span>
        </Link>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2 border-b border-line">
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-ink-strong flex items-center gap-2">
            <span>{data.shop.name}</span>
            {(() => {
              const storeState =
                data.shop.storeState ??
                resolvePlatformStoreState(data.shop.isOpen, data.shop.storeReady ?? true);
              return (
                <Badge variant={getPlatformStoreBadgeVariant(storeState)}>
                  {PLATFORM_STORE_STATE_LABELS[storeState]}
                </Badge>
              );
            })()}
          </h1>
          <p className="text-xs text-ink-muted">
            المالك: {data.shop.owner_name} • العملة: {data.shop.currency} • المنطقة الزمنية: {data.shop.timezone}
          </p>
        </div>

        <Button
          type="button"
          variant={data.shop.isOpen ? 'danger' : 'success'}
          size="md"
          isLoading={isToggling}
          onClick={() => void handleToggle()}
        >
          <Power strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
          <span>{data.shop.isOpen ? 'إيقاف الداشبورد' : 'تفعيل الداشبورد'}</span>
        </Button>
      </div>

      {feedback && (
        <div
          role={feedback.ok ? 'status' : 'alert'}
          className={`p-3 rounded-xl border text-xs font-bold flex items-center gap-2 ${
            feedback.ok
              ? 'bg-success-bg border-success-border text-success'
              : 'bg-danger-bg border-danger-border text-danger-text'
          }`}
        >
          {feedback.ok ? (
            <CheckCircle2 strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 shrink-0" />
          ) : (
            <AlertTriangle strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Card>
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs text-ink-muted font-semibold">المنتجات</p>
              <p className="text-2xl font-black text-ink-kpi mt-1">{data.summary.productsCount}</p>
            </div>
            <Package strokeWidth={ICON_TOKENS.strokeWidth} className="w-5 h-5 text-primary" />
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs text-ink-muted font-semibold">العملاء</p>
              <p className="text-2xl font-black text-ink-kpi mt-1">{data.summary.customersCount}</p>
            </div>
            <Users strokeWidth={ICON_TOKENS.strokeWidth} className="w-5 h-5 text-info" />
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs text-ink-muted font-semibold">أحدث الفواتير</p>
              <p className="text-2xl font-black text-ink-kpi mt-1">{data.summary.salesCount}</p>
              <p className="text-[11px] font-mono text-ink-muted">{formatCurrency(data.summary.recentRevenue)}</p>
            </div>
            <ShoppingCart strokeWidth={ICON_TOKENS.strokeWidth} className="w-5 h-5 text-success" />
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs text-ink-muted font-semibold">حالة الدرج</p>
              <p className="text-base font-black text-ink-strong mt-1">
                {data.summary.latestDrawer
                  ? data.summary.latestDrawer.status === 'open'
                    ? 'مفتوح'
                    : 'مغلق'
                  : 'لا توجد جلسات'}
              </p>
              {data.summary.latestDrawer && (
                <p className="text-[11px] font-mono text-ink-muted">
                  {formatCurrency(data.summary.latestDrawer.expected_cash)}
                </p>
              )}
            </div>
            <Vault strokeWidth={ICON_TOKENS.strokeWidth} className="w-5 h-5 text-warning" />
          </CardContent>
        </Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-bold">مستخدمو الداشبورد ({data.users.length})</CardTitle>
          </CardHeader>
          <CardContent className="p-0 overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead className="bg-surface-alt border-b border-line font-bold text-ink">
                <tr>
                  <th className="p-3">الاسم</th>
                  <th className="p-3">البريد</th>
                  <th className="p-3 text-center">الدور</th>
                  <th className="p-3 text-center">الحالة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-divider">
                {data.users.map((u) => (
                  <tr key={u.id}>
                    <td className="p-3 font-bold text-ink-strong">{u.full_name}</td>
                    <td className="p-3 font-mono text-ink-muted" dir="ltr">{u.email}</td>
                    <td className="p-3 text-center">
                      <Badge variant="default">{ROLE_LABELS[normalizeRoleKey(u.role)]}</Badge>
                    </td>
                    <td className="p-3 text-center">
                      <Badge variant={u.is_active ? 'success' : 'danger'}>
                        {u.is_active ? 'نشط' : 'موقوف'}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-bold">آخر الفواتير ({data.sales.length})</CardTitle>
          </CardHeader>
          <CardContent className="p-0 overflow-x-auto">
            {data.sales.length === 0 ? (
              <div className="p-6 text-center text-xs text-ink-muted">لا توجد فواتير مسجلة بهذا الداشبورد بعد.</div>
            ) : (
              <table className="w-full text-right text-xs">
                <thead className="bg-surface-alt border-b border-line font-bold text-ink">
                  <tr>
                    <th className="p-3">الرقم</th>
                    <th className="p-3">العميل</th>
                    <th className="p-3 text-center">الإجمالي</th>
                    <th className="p-3 text-center">التاريخ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-divider">
                  {data.sales.map((s) => (
                    <tr key={s.id}>
                      <td className="p-3 font-mono font-bold text-ink-strong">{s.invoice_number}</td>
                      <td className="p-3 text-ink">{s.customer_name}</td>
                      <td className="p-3 text-center font-mono font-bold text-ink-strong">
                        {formatCurrency(s.total_amount)}
                      </td>
                      <td className="p-3 text-center text-ink-muted">
                        {formatArabicDateTime(s.created_at)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
