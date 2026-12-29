'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Building2,
  Plus,
  Search,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  ExternalLink,
  Power,
  RefreshCw,
  Mail,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { TableSkeletonRows } from '@/components/ui/skeleton';
import { useToast } from '@/components/motion/toast-provider';
import { formatArabicDate } from '@/lib/formatters';
import { ICON_TOKENS } from '@/lib/design-tokens';
import {
  PLATFORM_CREATE_SHOP_STEPS,
  type CreateShopStepState,
} from '@/lib/platform/constants';
import { localizeAuthAndValidationError } from '@/lib/error-messages';
import {
  PLATFORM_STORE_STATE_LABELS,
  STORE_NOT_READY_ACTIVATION_MESSAGE,
  getPlatformStoreBadgeVariant,
  resolvePlatformStoreState,
  type PlatformStoreState,
} from '@/lib/platform/store-readiness';
import {
  BUSINESS_TYPES,
  DEFAULT_BUSINESS_TYPE,
  getBusinessTypeLabel,
  type BusinessType,
} from '@/lib/business-types';

interface PlatformShopRow {
  id: string;
  name: string;
  ownerName: string;
  ownerEmail: string;
  phone: string | null;
  currency: string;
  timezone: string;
  businessType?: BusinessType;
  createdAt: string;
  isOpen: boolean;
  storeReady?: boolean;
  storeState?: PlatformStoreState;
  activeGovernoratesCount?: number;
  unconfiguredGovernoratesCount?: number;
  userCount: number;
}

function makeInitialSteps(): CreateShopStepState[] {
  return PLATFORM_CREATE_SHOP_STEPS.map((s) => ({ ...s, status: 'pending' }));
}

export function PlatformShopsClient() {
  const { successToast, errorToast } = useToast();

  const [shops, setShops] = useState<PlatformShopRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  // نافذة إنشاء داشبورد جديد
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [shopName, setShopName] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [ownerEmail, setOwnerEmail] = useState('');
  const [ownerPhone, setOwnerPhone] = useState('');
  const [businessType, setBusinessType] = useState<BusinessType>(DEFAULT_BUSINESS_TYPE);
  const [isCreating, setIsCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [steps, setSteps] = useState<CreateShopStepState[]>(makeInitialSteps);

  const loadShops = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await fetch('/api/platform/shops', { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        const msg = localizeAuthAndValidationError(data.error, 'تعذر تحميل قائمة الداشبوردات.');
        setFeedback({ ok: false, text: msg });
        return;
      }
      setShops(Array.isArray(data.shops) ? data.shops : []);
    } catch (err: any) {
      setFeedback({
        ok: false,
        text: localizeAuthAndValidationError(err?.message, 'تعذر الاتصال بالخادم لجلب الداشبوردات.'),
      });
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadShops();
  }, [loadShops]);

  const filteredShops = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return shops;
    return shops.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.ownerName.toLowerCase().includes(q) ||
        s.ownerEmail.toLowerCase().includes(q)
    );
  }, [shops, searchQuery]);

  const openCreateDialog = () => {
    setShopName('');
    setOwnerName('');
    setOwnerEmail('');
    setOwnerPhone('');
    setBusinessType(DEFAULT_BUSINESS_TYPE);
    setCreateError(null);
    setSteps(makeInitialSteps());
    setIsCreateOpen(true);
  };

  const handleToggleShopStatus = async (shop: PlatformShopRow) => {
    const nextOpen = !shop.isOpen;
    const currentState =
      shop.storeState ?? resolvePlatformStoreState(shop.isOpen, shop.storeReady ?? true);
    if (nextOpen && currentState === 'not_ready') {
      setFeedback({ ok: false, text: STORE_NOT_READY_ACTIVATION_MESSAGE });
      errorToast(STORE_NOT_READY_ACTIVATION_MESSAGE);
      return;
    }
    setTogglingId(shop.id);
    setFeedback(null);
    try {
      const res = await fetch(`/api/platform/shops/${shop.id}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isOpen: nextOpen }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        const msg = localizeAuthAndValidationError(data.error, 'تعذر تحديث حالة الداشبورد.');
        setFeedback({ ok: false, text: msg });
        errorToast(msg);
        return;
      }
      setShops((prev) =>
        prev.map((s) =>
          s.id === shop.id
            ? {
                ...s,
                isOpen: nextOpen,
                storeState: resolvePlatformStoreState(nextOpen, s.storeReady ?? true),
              }
            : s
        )
      );
      const okMsg =
        data.message ||
        (nextOpen
          ? `تم تفعيل الداشبورد "${shop.name}" بنجاح.`
          : `تم إيقاف الداشبورد "${shop.name}" بنجاح.`);
      setFeedback({ ok: true, text: okMsg });
      successToast(okMsg);
    } catch (err: any) {
      const msg = localizeAuthAndValidationError(err?.message, 'تعذر الاتصال لتحديث حالة الداشبورد.');
      setFeedback({ ok: false, text: msg });
      errorToast(msg);
    } finally {
      setTogglingId(null);
    }
  };

  const handleCreateShop = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isCreating) return;
    setCreateError(null);

    if (shopName.trim().length < 2) {
      setCreateError('يرجى إدخال اسم المحل (حرفان على الأقل).');
      return;
    }
    if (ownerName.trim().length < 2) {
      setCreateError('يرجى إدخال اسم المالك (حرفان على الأقل).');
      return;
    }
    if (!ownerEmail.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(ownerEmail.trim())) {
      setCreateError('يرجى إدخال بريد إلكتروني صحيح للمالك.');
      return;
    }

    setIsCreating(true);
    setSteps(
      PLATFORM_CREATE_SHOP_STEPS.map((s, idx) => ({
        ...s,
        status: idx === 0 ? 'running' : 'pending',
      }))
    );

    try {
      const res = await fetch('/api/platform/shops', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          shopName: shopName.trim(),
          ownerName: ownerName.trim(),
          ownerEmail: ownerEmail.trim(),
          ownerPhone: ownerPhone.trim() || null,
          businessType,
        }),
      });
      const data = await res.json().catch(() => null);

      if (Array.isArray(data?.steps) && data.steps.length > 0) {
        setSteps(data.steps);
      }

      if (!res.ok || !data?.ok) {
        const errMsg = data?.error
          ? String(data.error)
          : localizeAuthAndValidationError(null, 'تعذر إنشاء الداشبورد. تم التراجع عن التغييرات.');
        setCreateError(errMsg);
        errorToast(errMsg);
        return;
      }

      const okMsg = `تم إنشاء الداشبورد "${data.shopName}" وإرسال رابط تعيين كلمة المرور إلى ${data.ownerEmail} بنجاح.`;
      setFeedback({ ok: true, text: okMsg });
      successToast(okMsg);
      setBusinessType(DEFAULT_BUSINESS_TYPE);
      setIsCreateOpen(false);
      await loadShops();
    } catch (err: any) {
      const msg = localizeAuthAndValidationError(
        err?.message,
        'تعذر الاتصال بالخادم أثناء إنشاء الداشبورد.'
      );
      setCreateError(msg);
      errorToast(msg);
    } finally {
      setIsCreating(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2 border-b border-line">
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-ink-strong flex items-center gap-2">
            <Building2 strokeWidth={ICON_TOKENS.strokeWidth} className="w-6 h-6 text-primary" />
            <span>إدارة الداشبوردات</span>
          </h1>
          <p className="text-xs text-ink-muted">
            استعراض جميع الداشبوردات المسجلة، تفعيلها أو إيقافها، وإنشاء داشبورد جديد معزول بالكامل مع دعوة مالكه.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="md"
            onClick={() => void loadShops()}
            isLoading={isLoading}
          >
            <RefreshCw strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
            <span>تحديث</span>
          </Button>
          <Button type="button" variant="primary" size="md" onClick={openCreateDialog}>
            <Plus strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
            <span>داشبورد جديد</span>
          </Button>
        </div>
      </div>

      {feedback && (
        <div
          role={feedback.ok ? 'status' : 'alert'}
          className={`p-3 rounded-xl border text-xs font-bold flex items-center justify-between gap-2 ${
            feedback.ok
              ? 'bg-success-bg border-success-border text-success'
              : 'bg-danger-bg border-danger-border text-danger-text'
          }`}
        >
          <span className="flex items-center gap-2">
            {feedback.ok ? (
              <CheckCircle2 strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 shrink-0" />
            )}
            <span>{feedback.text}</span>
          </span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="underline underline-offset-2 shrink-0"
          >
            إخفاء
          </button>
        </div>
      )}

      <div className="relative max-w-md">
        <Search
          strokeWidth={ICON_TOKENS.strokeWidth}
          className="w-4 h-4 text-ink-muted absolute right-3.5 top-3.5 pointer-events-none"
        />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="ابحث باسم المحل أو اسم المالك أو بريده..."
          aria-label="بحث في الداشبوردات"
          className="shafra-input w-full pr-10 pl-3"
        />
      </div>

      <Card className="overflow-hidden">
        <CardContent className="p-0">
          {isLoading ? (
            <div className="p-4">
              <TableSkeletonRows rows={4} />
            </div>
          ) : filteredShops.length === 0 ? (
            <div className="p-10 text-center text-sm text-ink-muted">
              {searchQuery.trim()
                ? 'لا توجد داشبوردات مطابقة لعبارة البحث.'
                : 'لا توجد داشبوردات مسجلة حتى الآن.'}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-right text-xs sm:text-sm">
                <thead className="bg-surface-alt border-b border-line text-ink font-bold">
                  <tr>
                    <th className="p-3.5">اسم المحل</th>
                    <th className="p-3.5 text-center">النوع</th>
                    <th className="p-3.5">اسم المالك</th>
                    <th className="p-3.5">إيميل المالك</th>
                    <th className="p-3.5 text-center">تاريخ الإنشاء</th>
                    <th className="p-3.5 text-center">الحالة</th>
                    <th className="p-3.5 text-center">المستخدمون</th>
                    <th className="p-3.5 text-center">إجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-divider">
                  {filteredShops.map((shop) => (
                    <tr key={shop.id} className="hover:bg-surface-alt/40 transition-colors">
                      <td className="p-3.5 font-bold text-ink-strong whitespace-nowrap">
                        {shop.name}
                      </td>
                      <td className="p-3.5 text-center whitespace-nowrap">
                        <Badge variant="default">
                          {getBusinessTypeLabel(shop.businessType)}
                        </Badge>
                      </td>
                      <td className="p-3.5 text-ink whitespace-nowrap">{shop.ownerName}</td>
                      <td className="p-3.5 text-ink-muted font-mono text-xs whitespace-nowrap" dir="ltr">
                        {shop.ownerEmail}
                      </td>
                      <td className="p-3.5 text-center text-ink-muted whitespace-nowrap">
                        {formatArabicDate(shop.createdAt)}
                      </td>
                      <td className="p-3.5 text-center whitespace-nowrap">
                        {(() => {
                          const storeState =
                            shop.storeState ??
                            resolvePlatformStoreState(shop.isOpen, shop.storeReady ?? true);
                          return (
                            <Badge variant={getPlatformStoreBadgeVariant(storeState)}>
                              {PLATFORM_STORE_STATE_LABELS[storeState]}
                            </Badge>
                          );
                        })()}
                      </td>
                      <td className="p-3.5 text-center font-mono font-bold text-ink-strong">
                        {shop.userCount}
                      </td>
                      <td className="p-3.5 text-center whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <Button
                            type="button"
                            variant={shop.isOpen ? 'danger' : 'success'}
                            size="sm"
                            isLoading={togglingId === shop.id}
                            onClick={() => void handleToggleShopStatus(shop)}
                          >
                            <Power strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
                            <span>{shop.isOpen ? 'إيقاف' : 'تفعيل'}</span>
                          </Button>
                          <Link
                            href={`/platform/shops/${shop.id}`}
                            className="inline-flex items-center gap-1.5 h-9 px-3 rounded-control border border-line bg-surface hover:bg-surface-alt text-xs font-bold text-primary transition-colors"
                          >
                            <ExternalLink strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
                            <span>فتح الداشبورد</span>
                          </Link>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* نافذة إنشاء داشبورد جديد */}
      <Dialog
        isOpen={isCreateOpen}
        onClose={() => {
          if (!isCreating) setIsCreateOpen(false);
        }}
        title="إنشاء داشبورد جديد"
        description="إنشاء داشبورد معزول تماماً مع مالكه وصلاحياته وبيانات التأسيس الأساسية (عملة EGP، توقيت القاهرة)."
        maxWidth="lg"
        isDirty={Boolean(shopName || ownerName || ownerEmail || ownerPhone) && !isCreating}
      >
        <form onSubmit={handleCreateShop} noValidate className="space-y-4">
          {createError && (
            <div
              role="alert"
              className="p-3 rounded-xl bg-danger-bg border border-danger-border text-danger-text text-xs font-bold flex items-start gap-2"
            >
              <AlertTriangle strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{createError}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="اسم المحل *"
              placeholder="مثال: محل النور"
              value={shopName}
              disabled={isCreating}
              onChange={(e) => setShopName(e.target.value)}
              required
            />
            <Input
              label="اسم المالك *"
              placeholder="مثال: محمد أحمد"
              value={ownerName}
              disabled={isCreating}
              onChange={(e) => setOwnerName(e.target.value)}
              required
            />
            <Input
              label="إيميل المالك *"
              type="email"
              dir="ltr"
              placeholder="owner@example.com"
              value={ownerEmail}
              disabled={isCreating}
              onChange={(e) => setOwnerEmail(e.target.value)}
              required
            />
            <Input
              label="رقم المالك (اختياري)"
              type="tel"
              dir="ltr"
              placeholder="01000000000"
              value={ownerPhone}
              disabled={isCreating}
              onChange={(e) => setOwnerPhone(e.target.value)}
            />
            <div className="sm:col-span-2">
              <label className="text-xs font-bold text-ink block mb-1.5">
                نوع النشاط
              </label>
              <select
                value={businessType}
                disabled={isCreating}
                onChange={(e) => setBusinessType(e.target.value as BusinessType)}
                aria-label="نوع النشاط"
                className="w-full h-11 px-3.5 rounded-xl border border-line bg-surface text-ink-strong text-sm font-semibold focus:outline-none focus:border-flame focus:ring-2 focus:ring-flame/25 disabled:opacity-60"
              >
                {BUSINESS_TYPES.map((t) => (
                  <option key={t.key} value={t.key}>
                    {t.label} — {t.description}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="p-3 rounded-xl bg-info-bg border border-info-border text-ink-strong text-xs font-semibold flex items-start gap-2">
            <Mail strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 shrink-0 mt-0.5 text-info" />
            <span>
              سيتم إرسال رسالة بريد إلكتروني إلى المالك تحتوي على رابط آمن لتعيين كلمة المرور الخاصة بحسابه.
            </span>
          </div>

          {/* تقدم الخطوات (كل شيء أو لا شيء) */}
          <div className="border border-line rounded-xl p-3 bg-surface-alt/50 space-y-2">
            <p className="text-xs font-bold text-ink-strong">مراحل تأسيس الداشبورد:</p>
            <ol className="space-y-1.5 text-xs">
              {steps.map((step, idx) => (
                <li
                  key={step.key}
                  className={`flex items-start gap-2 rounded-lg px-2.5 py-1.5 border ${
                    step.status === 'done'
                      ? 'bg-success-bg/70 border-success-border text-success'
                      : step.status === 'running'
                      ? 'bg-primary-tint border-primary/30 text-primary'
                      : step.status === 'error'
                      ? 'bg-danger-bg border-danger-border text-danger-text'
                      : 'bg-surface border-line text-ink-muted'
                  }`}
                >
                  <span className="mt-0.5 shrink-0">
                    {step.status === 'done' ? (
                      <CheckCircle2 strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
                    ) : step.status === 'running' ? (
                      <Loader2 strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5 animate-spin" />
                    ) : step.status === 'error' ? (
                      <AlertTriangle strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
                    ) : (
                      <span className="inline-flex w-3.5 h-3.5 items-center justify-center font-mono text-[10px]">
                        {idx + 1}
                      </span>
                    )}
                  </span>
                  <div className="min-w-0 flex-1">
                    <span className="font-bold">{step.label}</span>
                    {step.status === 'error' && step.error && (
                      <p className="text-[11px] font-medium mt-0.5 break-words">{step.error}</p>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-divider">
            <Button
              type="button"
              variant="outline"
              disabled={isCreating}
              onClick={() => setIsCreateOpen(false)}
            >
              إلغاء
            </Button>
            <Button type="submit" variant="primary" isLoading={isCreating}>
              إنشاء الداشبورد وإرسال الدعوة
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
