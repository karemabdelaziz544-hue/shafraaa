'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  CalendarCheck,
  CalendarRange,
  Calendar,
  Lock,
  Unlock,
  AlertTriangle,
  CheckCircle2,
  Truck,
  Wallet,
  Banknote,
  Receipt,
  ArrowLeftRight,
  Plus,
  FileWarning,
  ShoppingBag,
  RotateCcw,
} from 'lucide-react';
import { useShop, type DailyCloseRecord } from '@/lib/store/shop-store';
import {
  computeDailyClosePreview,
  evaluateClosingVarianceGate,
  getTodayDateKey,
  round2,
} from '@/lib/closing';
import { formatArabicDate, formatArabicDateTime, formatCurrency, formatNumber } from '@/lib/formatters';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button, type SaveButtonState } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { FormReportSkeleton } from '@/components/ui/skeleton';
import { ICON_TOKENS } from '@/lib/design-tokens';

export default function DailyClosePage() {
  const {
    salesInvoices,
    salesReturns,
    onlineOrders,
    shippingSettlements,
    expenses,
    supplierPayments,
    employeeTransactions,
    drawerSessions,
    ownerWithdrawals,
    dailyCloses,
    monthlyCloses,
    closingAdjustments,
    closingVarianceThreshold,
    invoicePayments = [],
    shopWallets = [],
    addShippingSettlement,
    closeDay,
    reopenClosedDay,
    addClosingAdjustment,
    userRole,
    can,
    isInitialLoading,
    shopTimezone,
  } = useShop();

  const canManage = can('closing.manage');
  const isOwner = userRole === 'admin';

  const [selectedDate, setSelectedDate] = useState<string>(() => getTodayDateKey(shopTimezone));
  const [countedCashInput, setCountedCashInput] = useState<string>('');
  const [closeNote, setCloseNote] = useState<string>('');
  const [varianceReason, setVarianceReason] = useState<string>('');
  const [varianceConfirmed, setVarianceConfirmed] = useState<boolean>(false);
  const [closeFormError, setCloseFormError] = useState<string | null>(null);
  const [closeSaveState, setCloseSaveState] = useState<SaveButtonState>('idle');
  const closeLockRef = useRef(false);

  // نافذة تسجيل تسوية شركة شحن
  const [isSettlementOpen, setIsSettlementOpen] = useState(false);
  const [settlementCompany, setSettlementCompany] = useState('');
  const [settlementAmount, setSettlementAmount] = useState('');
  const [settlementMethod, setSettlementMethod] = useState<'cash' | 'wallet' | 'instapay' | 'bank'>('cash');
  const [settlementNote, setSettlementNote] = useState('');
  const [settlementSaveState, setSettlementSaveState] = useState<SaveButtonState>('idle');

  // نافذة إعادة فتح اليوم (لصلاحية closing.manage أو المالك + سبب إلزامي)
  const [isReopenOpen, setIsReopenOpen] = useState(false);
  const [reopenReason, setReopenReason] = useState('');
  const [reopenError, setReopenError] = useState<string | null>(null);
  const [reopenSaveState, setReopenSaveState] = useState<SaveButtonState>('idle');

  // نافذة قيد تصحيح بتاريخ اليوم يشير لليوم المغلق
  const [isAdjOpen, setIsAdjOpen] = useState(false);
  const [adjTarget, setAdjTarget] = useState<'sale' | 'expense' | 'payment' | 'shipping_settlement' | 'other'>('sale');
  const [adjDelta, setAdjDelta] = useState('');
  const [adjAffectsCash, setAdjAffectsCash] = useState(true);
  const [adjNote, setAdjNote] = useState('');
  const [adjSaveState, setAdjSaveState] = useState<SaveButtonState>('idle');

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const sp = new URLSearchParams(window.location.search);
    const d = sp.get('date');
    if (d && /^\d{4}-\d{2}-\d{2}$/.test(d)) {
      setSelectedDate(d);
    }
  }, []);

  const existingClose: DailyCloseRecord | null = useMemo(
    () => dailyCloses.find((d) => d.closeDate === selectedDate) || null,
    [dailyCloses, selectedDate]
  );

  // عند اختيار يوم معاد فتحه نعبئ القيم السابقة للتعديل؛ وعند اختيار يوم جديد نفرغ الحقل للعد اليدوي
  useEffect(() => {
    setCloseFormError(null);
    setVarianceConfirmed(false);
    if (existingClose && existingClose.status === 'reopened') {
      setCountedCashInput(String(existingClose.countedCash));
      setCloseNote(existingClose.note || '');
      setVarianceReason(existingClose.varianceReason || '');
    } else {
      setCountedCashInput('');
      setCloseNote('');
      setVarianceReason('');
    }
  }, [selectedDate, existingClose?.id, existingClose?.status]);

  const isClosed = existingClose?.status === 'closed';
  const monthKey = selectedDate.slice(0, 7);
  const isMonthClosed = useMemo(
    () => monthlyCloses.some((m) => m.monthKey === monthKey && m.status === 'closed'),
    [monthlyCloses, monthKey]
  );

  const livePreview = useMemo(
    () =>
      computeDailyClosePreview({
        closeDate: selectedDate,
        timeZone: shopTimezone,
        drawerSessions,
        ownerWithdrawals,
        salesInvoices,
        salesReturns,
        onlineOrders,
        shippingSettlements,
        expenses,
        supplierPayments,
        employeeTransactions,
        closingAdjustments,
        invoicePayments,
        shopWallets,
      }),
    [
      selectedDate,
      shopTimezone,
      drawerSessions,
      ownerWithdrawals,
      salesInvoices,
      salesReturns,
      onlineOrders,
      shippingSettlements,
      expenses,
      supplierPayments,
      employeeTransactions,
      closingAdjustments,
      invoicePayments,
      shopWallets,
    ]
  );

  const knownShippingCompanies = useMemo(() => {
    const set = new Set<string>(['بوسطة', 'مايلرز', 'أرامكس']);
    onlineOrders.forEach((o) => {
      if (o.shippingCompany?.trim()) set.add(o.shippingCompany.trim());
    });
    shippingSettlements.forEach((s) => {
      if (s.shippingCompany?.trim()) set.add(s.shippingCompany.trim());
    });
    return Array.from(set);
  }, [onlineOrders, shippingSettlements]);

  // إذا كان اليوم مقفلاً نعرض لقطة اليوم المحفوظة، وإلا نعرض الحساب الحي الموحد مع الدرج
  const display = isClosed && existingClose
    ? {
        openingCash: livePreview.openingCash,
        cashDebtPayments: livePreview.cashDebtPayments,
        cashWithdrawals: livePreview.cashWithdrawals,
        orderCount: existingClose.orderCount,
        grossSales: existingClose.grossSales,
        returnsAndCancellations: existingClose.returnsAndCancellations,
        shippingCashCollected: existingClose.shippingCashCollected,
        shippingSettlementsReceived: existingClose.shippingSettlementsReceived,
        shippingSettlementsCash: existingClose.shippingSettlementsCash,
        directCashCollected: existingClose.directCashCollected,
        transfersTotal: existingClose.transfersTotal,
        expensesPaid: existingClose.expensesPaid,
        expensesPaidCash: existingClose.expensesPaidCash,
        supplierPayments: existingClose.supplierPayments,
        supplierPaymentsCash: existingClose.supplierPaymentsCash,
        employeeAdvances: existingClose.employeeAdvances,
        cashReturns: existingClose.cashReturns,
        pendingCollectionsCash: Number(existingClose.pendingCollectionsCash ?? existingClose.snapshotJson?.pendingCollectionsCash ?? 0),
        pendingCollectionsWallet: Number(existingClose.pendingCollectionsWallet ?? existingClose.snapshotJson?.pendingCollectionsWallet ?? 0),
        pendingCollectionsInstapay: Number(existingClose.pendingCollectionsInstapay ?? existingClose.snapshotJson?.pendingCollectionsInstapay ?? 0),
        pendingCollectionsCard: Number(existingClose.pendingCollectionsCard ?? existingClose.snapshotJson?.pendingCollectionsCard ?? 0),
        expectedCash: existingClose.expectedCash,
      }
    : livePreview;

  const hasCountedInput = countedCashInput.trim() !== '';
  const parsedCountedCash = isClosed && existingClose
    ? existingClose.countedCash
    : hasCountedInput
    ? round2(parseFloat(countedCashInput) || 0)
    : null;

  const cashDifference =
    isClosed && existingClose
      ? existingClose.cashDifference
      : parsedCountedCash !== null
      ? round2(parsedCountedCash - display.expectedCash)
      : null;

  const isShortCash = cashDifference !== null && cashDifference < 0;
  const isOverCash = cashDifference !== null && cashDifference > 0;
  const varianceGate =
    !isClosed && cashDifference !== null
      ? evaluateClosingVarianceGate({
          cashDifference,
          threshold: closingVarianceThreshold,
          varianceReason,
          varianceConfirmed,
        })
      : {
          allowed: true,
          requiresConfirmation: false,
          direction: 'exact' as const,
          absVariance: 0,
          threshold: closingVarianceThreshold,
          error: null,
        };

  const dayAdjustments = useMemo(
    () =>
      closingAdjustments.filter(
        (a) => a.referenceCloseDate === selectedDate || a.adjustmentDate === selectedDate
      ),
    [closingAdjustments, selectedDate]
  );

  if (isInitialLoading) {
    return <FormReportSkeleton />;
  }

  const handleCloseDay = async (e: React.FormEvent) => {
    e.preventDefault();
    if (closeLockRef.current || !canManage || isClosed || isMonthClosed) return;
    setCloseFormError(null);
    if (countedCashInput.trim() === '') {
      setCloseFormError('يجب إدخال النقدية المعدودة فعلياً يدوياً قبل اعتماد الإقفال.');
      return;
    }
    const counted = parseFloat(countedCashInput);
    if (!Number.isFinite(counted) || counted < 0) {
      setCloseFormError('أدخل النقدية المعدودة فعلياً (رقم صحيح 0 أو أكثر).');
      return;
    }
    if (!varianceGate.allowed) {
      setCloseFormError(varianceGate.error || 'يجب تأكيد الفارق وكتابة السبب قبل الإقفال.');
      return;
    }
    closeLockRef.current = true;
    setCloseSaveState('saving');
    const res = await closeDay({
      closeDate: selectedDate,
      countedCash: counted,
      note: closeNote,
      varianceReason,
      varianceConfirmed,
    });
    if (!res.ok) {
      setCloseSaveState('idle');
      closeLockRef.current = false;
      setCloseFormError(res.error || 'تعذر حفظ إقفال اليوم.');
      return;
    }
    setCloseSaveState('saved');
    setTimeout(() => {
      setCloseSaveState('idle');
      closeLockRef.current = false;
      setCloseNote('');
      setVarianceReason('');
      setVarianceConfirmed(false);
    }, 450);
  };

  const handleSaveSettlement = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = parseFloat(settlementAmount);
    if (!settlementCompany.trim() || !Number.isFinite(amt) || amt <= 0) return;
    setSettlementSaveState('saving');
    const res = await addShippingSettlement({
      settlementDate: selectedDate,
      shippingCompany: settlementCompany.trim(),
      amount: amt,
      paymentMethod: settlementMethod,
      note: settlementNote,
    });
    if (!res.ok) {
      setSettlementSaveState('idle');
      return;
    }
    setSettlementSaveState('saved');
    setTimeout(() => {
      setSettlementSaveState('idle');
      setSettlementCompany('');
      setSettlementAmount('');
      setSettlementNote('');
      setIsSettlementOpen(false);
    }, 400);
  };

  const handleReopenSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setReopenError(null);
    if (reopenReason.trim().length < 3) {
      setReopenError('يجب كتابة سبب واضح لإعادة فتح اليوم (3 أحرف على الأقل).');
      return;
    }
    setReopenSaveState('saving');
    const res = await reopenClosedDay({
      closeDate: selectedDate,
      reason: reopenReason.trim(),
    });
    if (!res.ok) {
      setReopenError(res.error || 'تعذر إعادة فتح اليوم');
      setReopenSaveState('idle');
      return;
    }
    setReopenSaveState('saved');
    setTimeout(() => {
      setReopenSaveState('idle');
      setReopenReason('');
      setIsReopenOpen(false);
    }, 400);
  };

  const handleSaveAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    const delta = parseFloat(adjDelta);
    if (!Number.isFinite(delta) || delta === 0 || adjNote.trim().length < 3) return;
    setAdjSaveState('saving');
    const res = await addClosingAdjustment({
      referenceCloseDate: selectedDate,
      targetType: adjTarget,
      amountDelta: delta,
      affectsCash: adjAffectsCash,
      note: adjNote.trim(),
    });
    if (!res.ok) {
      setAdjSaveState('idle');
      return;
    }
    setAdjSaveState('saved');
    setTimeout(() => {
      setAdjSaveState('idle');
      setAdjDelta('');
      setAdjNote('');
      setIsAdjOpen(false);
    }, 400);
  };

  return (
    <div className="space-y-6">
      {/* رأس الصفحة واختيار التاريخ */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-line">
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-ink-strong flex items-center gap-2">
            <CalendarCheck strokeWidth={ICON_TOKENS.strokeWidth} className="w-6 h-6 text-primary" />
            <span>الإقفال اليومي وحركة النقدية والشحن</span>
          </h1>
          <p className="text-xs text-ink-muted mt-0.5">
            مطابقة نقدية الصندوق وتسويات شركات الشحن وإقفال اليوم لمنع أي تعديل بأثر رجعي
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex items-center gap-2 bg-surface px-3 h-10 rounded-control border border-line">
            <Calendar strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-primary" />
            <input
              type="date"
              aria-label="اختيار يوم الإقفال"
              value={selectedDate}
              onChange={(e) => {
                setSelectedDate(e.target.value);
                setCountedCashInput('');
                setCloseNote('');
              }}
              className="text-xs sm:text-sm font-mono font-bold bg-transparent text-ink-strong focus:outline-none"
            />
          </div>

          {canManage && !isClosed && !isMonthClosed && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setIsSettlementOpen(true)}
            >
              <Truck strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 ml-1 text-primary" />
              <span>تسوية شركة شحن</span>
            </Button>
          )}

          <Link href="/closing/monthly">
            <Button variant="secondary" size="sm">
              <CalendarRange strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 ml-1" />
              <span>الإقفال الشهري</span>
            </Button>
          </Link>
        </div>
      </div>

      {/* شريط حالة اليوم (مقفل / مفتوح / أعيد فتحه) */}
      {isClosed && existingClose ? (
        (() => {
          const todayKey = getTodayDateKey(shopTimezone);
          const isSelectedToday = selectedDate === todayKey;
          const isTodayClosed = dailyCloses.some((d) => d.closeDate === todayKey && d.status === 'closed');
          const canReopenThisDay = (isOwner || canManage) && !isMonthClosed;
          return (
            <div className="p-4 rounded-card bg-success-bg border border-success-border flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <Lock strokeWidth={ICON_TOKENS.strokeWidth} className="w-5 h-5 text-success shrink-0 mt-0.5" />
                <div className="text-xs space-y-0.5">
                  <p className="font-black text-success text-sm">
                    يوم {formatArabicDate(selectedDate)} ({selectedDate}) مقفل ومؤمَّن
                  </p>
                  <p className="text-ink">
                    أُقفل في {formatArabicDateTime(existingClose.closedAt)} بواسطة {existingClose.closedByName || 'الإدارة'}.{' '}
                    {isSelectedToday
                      ? 'لاستكمال عمليات جديدة أو تصحيح العدّ الفعلي، اضغط «إعادة فتح اليوم» مع تسجيل السبب.'
                      : 'يمكن لمن يملك صلاحية إدارة الإقفال (closing.manage) إعادة فتح اليوم لتصحيح العدّ الفعلي والملاحظات مع تسجيل السبب والتدقيق، أو تسجيل قيد تصحيح بتاريخ اليوم.'}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 flex-wrap shrink-0">
                {canManage && !isSelectedToday && !isTodayClosed && (
                  <Button variant="outline" size="sm" onClick={() => setIsAdjOpen(true)}>
                    <Plus strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 ml-1" />
                    <span>قيد تصحيح بتاريخ اليوم</span>
                  </Button>
                )}
                {canReopenThisDay && (
                  <Button
                    variant="danger"
                    size="sm"
                    onClick={() => {
                      setReopenError(null);
                      setReopenReason(
                        isSelectedToday ? 'استكمال عمليات اليوم بعد الإقفال اليومي' : ''
                      );
                      setIsReopenOpen(true);
                    }}
                  >
                    <Unlock strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 ml-1" />
                    <span>{isSelectedToday ? 'إعادة فتح اليوم' : 'إعادة فتح وتعديل'}</span>
                  </Button>
                )}
              </div>
            </div>
          );
        })()
      ) : existingClose?.status === 'reopened' ? (
        <div className="p-4 rounded-card bg-warning-bg border border-warning-border text-xs flex items-start gap-2.5">
          <Unlock strokeWidth={ICON_TOKENS.strokeWidth} className="w-5 h-5 text-warning shrink-0 mt-0.5" />
          <div>
            <p className="font-black text-warning text-sm">
              تم إعادة فتح يوم {selectedDate} بواسطة {existingClose.reopenedByName || 'المالك'}
            </p>
            <p className="text-ink mt-0.5">
              السبب المسجل: <strong>{existingClose.reopenReason}</strong> — يُرجى إعادة إقفال اليوم بعد إتمام المراجعة.
            </p>
          </div>
        </div>
      ) : null}

      {/* شبكة مؤشرات اليوم الرئيسية */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-xs font-bold text-ink-muted">عدد الطلبات والفواتير</span>
              <ShoppingBag strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-primary" />
            </div>
            <div className="text-2xl font-black font-mono text-ink-strong">
              {formatNumber(display.orderCount)}
            </div>
            {!isClosed && (
              <p className="text-[11px] text-ink-muted mt-1">
                محل: {livePreview.posOrderCount} • أونلاين: {livePreview.onlineOrderCount}
              </p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-xs font-bold text-ink-muted">إجمالي المبيعات</span>
              <Banknote strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-success" />
            </div>
            <div className="text-2xl font-black font-mono text-success">
              {formatCurrency(display.grossSales)}
            </div>
            <p className="text-[11px] text-ink-muted mt-1">قبل المرتجعات والخصومات</p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-xs font-bold text-ink-muted">المرتجعات والإلغاءات</span>
              <RotateCcw strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-danger-text" />
            </div>
            <div className="text-2xl font-black font-mono text-danger-text">
              {formatCurrency(display.returnsAndCancellations)}
            </div>
            <p className="text-[11px] text-ink-muted mt-1">
              مرتجع نقدي: {formatCurrency(display.cashReturns)}
            </p>
          </CardContent>
        </Card>

        <Card className="bg-gradient-to-br from-abyssal to-fantastic text-palladian border-abyssal">
          <CardContent className="p-4">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-xs font-bold text-oatmeal">النقدية المتوقعة بالصندوق</span>
              <Wallet strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-flame" />
            </div>
            <div className="text-2xl font-black font-mono text-flame">
              {formatCurrency(display.expectedCash)}
            </div>
            <p className="text-[11px] text-oatmeal mt-1">
              افتتاح الدرج + وارد نقدي - منصرف نقدي (مطابق للدرج)
            </p>
          </CardContent>
        </Card>
      </div>

      {/* تفاصيل حركات النقدية والشحن + نموذج الجرد والإقفال */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* تفصيل الحركات اليومية (2/3) */}
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>ملخص حركات النقدية والشحن والمدفوعات — {formatArabicDate(selectedDate)}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs sm:text-sm">
              {/* التحصيلات */}
              <div className="p-3.5 rounded-control bg-surface-alt border border-line space-y-2.5">
                <p className="text-xs font-black text-ink-strong border-b border-divider pb-1.5 flex items-center gap-1.5">
                  <ArrowLeftRight strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-success" />
                  <span>الرصيد الافتتاحي والتحصيلات</span>
                </p>
                <div className="flex justify-between">
                  <span className="text-ink-muted">رصيد افتتاح الدرج:</span>
                  <span className="font-mono font-bold text-ink-strong">
                    {formatCurrency(display.openingCash)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-ink-muted">نقدية محصّلة مباشرة (يدي):</span>
                  <span className="font-mono font-bold text-success">
                    +{formatCurrency(display.directCashCollected)}
                  </span>
                </div>
                {display.cashDebtPayments > 0 && (
                  <div className="flex justify-between">
                    <span className="text-ink-muted">سداد ديون عملاء نقداً:</span>
                    <span className="font-mono font-bold text-success">
                      +{formatCurrency(display.cashDebtPayments)}
                    </span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span className="text-ink-muted">تحويلات (إنستاباي / محفظة / بنك):</span>
                  <span className="font-mono font-bold text-info">
                    {formatCurrency(display.transfersTotal)}
                  </span>
                </div>
                {livePreview.walletBreakdown.length > 0 && (
                  <div className="pr-3 space-y-1 text-[11px] text-ink-muted" data-daily-close-wallet-breakdown="true">
                    {livePreview.walletBreakdown.map((wb) => (
                      <div key={wb.walletId ?? 'unassigned'} className="flex justify-between gap-2">
                        <span>{wb.name}:</span>
                        <span className="font-mono font-bold text-ink">{formatCurrency(wb.total)}</span>
                      </div>
                    ))}
                  </div>
                )}
                <div className="p-2.5 rounded-control bg-surface border border-line space-y-1.5 text-xs">
                  <p className="font-bold text-ink-strong border-b border-divider pb-1">
                    تحصيلات الفواتير المعلقة ({selectedDate})
                  </p>
                  <div className="flex justify-between">
                    <span className="text-ink-muted">كاش (يدخل الصندوق):</span>
                    <span className="font-mono font-bold text-success">
                      +{formatCurrency(display.pendingCollectionsCash)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-ink-muted">محفظة (خارج الصندوق):</span>
                    <span className="font-mono font-bold text-info">
                      {formatCurrency(display.pendingCollectionsWallet)}
                    </span>
                  </div>
                  {livePreview.pendingCollectionsWalletBreakdown.length > 0 && (
                    <div className="pr-3 space-y-1 text-[11px] text-ink-muted" data-daily-close-pending-wallet-breakdown="true">
                      {livePreview.pendingCollectionsWalletBreakdown.map((wb) => (
                        <div key={wb.walletId ?? 'unassigned'} className="flex justify-between gap-2">
                          <span>{wb.name}:</span>
                          <span className="font-mono font-bold text-ink">{formatCurrency(wb.total)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                  <div className="flex justify-between">
                    <span className="text-ink-muted">إنستاباي (خارج الصندوق):</span>
                    <span className="font-mono font-bold text-info">
                      {formatCurrency(display.pendingCollectionsInstapay)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-ink-muted">فيزا (خارج الصندوق):</span>
                    <span className="font-mono font-bold text-ink-strong">
                      {formatCurrency(display.pendingCollectionsCard)}
                    </span>
                  </div>
                </div>
                <div className="flex justify-between">
                  <span className="text-ink-muted">نقدية محصّلة طرف شركات الشحن:</span>
                  <span className="font-mono font-bold text-warning">
                    {formatCurrency(display.shippingCashCollected)}
                  </span>
                </div>
                <div className="flex justify-between pt-1.5 border-t border-divider">
                  <span className="text-ink-muted">تسويات مستلمة من شركات الشحن:</span>
                  <span className="font-mono font-bold text-success">
                    +{formatCurrency(display.shippingSettlementsReceived)}
                  </span>
                </div>
                <p className="text-[11px] text-ink-muted">
                  منها نقداً بالصندوق: <strong className="font-mono text-ink-strong">{formatCurrency(display.shippingSettlementsCash)}</strong>
                </p>
              </div>

              {/* المدفوعات والمنصرفات */}
              <div className="p-3.5 rounded-control bg-surface-alt border border-line space-y-2.5">
                <p className="text-xs font-black text-ink-strong border-b border-divider pb-1.5 flex items-center gap-1.5">
                  <Receipt strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-danger-text" />
                  <span>المنصرفات والمدفوعات</span>
                </p>
                <div className="flex justify-between">
                  <span className="text-ink-muted">المصروفات المدفوعة (إجمالي):</span>
                  <span className="font-mono font-bold text-danger-text">
                    -{formatCurrency(display.expensesPaid)}
                  </span>
                </div>
                <div className="flex justify-between text-[11px]">
                  <span className="text-ink-muted">• منها مصروفات من النقدية:</span>
                  <span className="font-mono text-ink">
                    -{formatCurrency(display.expensesPaidCash)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-ink-muted">مدفوعات الموردين النقدية:</span>
                  <span className="font-mono font-bold text-danger-text">
                    -{formatCurrency(display.supplierPaymentsCash)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-ink-muted">سلف ورواتب الموظفين النقدية:</span>
                  <span className="font-mono font-bold text-danger-text">
                    -{formatCurrency(display.employeeAdvances)}
                  </span>
                </div>
                {display.cashWithdrawals > 0 && (
                  <div className="flex justify-between">
                    <span className="text-ink-muted">مسحوبات المالك النقدية:</span>
                    <span className="font-mono font-bold text-danger-text">
                      -{formatCurrency(display.cashWithdrawals)}
                    </span>
                  </div>
                )}
                <div className="flex justify-between pt-1.5 border-t border-divider">
                  <span className="text-ink-muted">المرتجعات النقدية:</span>
                  <span className="font-mono font-bold text-danger-text">
                    -{formatCurrency(display.cashReturns)}
                  </span>
                </div>
              </div>
            </div>

            {/* تفصيل حسب كل شركة شحن */}
            {livePreview.byShippingCompany.length > 0 && (
              <div className="rounded-control border border-line overflow-hidden">
                <div className="px-3.5 py-2.5 bg-surface-alt border-b border-line flex items-center justify-between">
                  <span className="text-xs font-bold text-ink-strong flex items-center gap-1.5">
                    <Truck strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-primary" />
                    <span>تفصيل شركات الشحن ليوم {selectedDate}</span>
                  </span>
                  <Badge variant="shipped">{livePreview.byShippingCompany.length} شركة</Badge>
                </div>
                <table className="w-full text-right text-xs">
                  <thead className="bg-surface-alt/50 text-ink-muted font-bold border-b border-divider">
                    <tr>
                      <th className="p-2.5">شركة الشحن</th>
                      <th className="p-2.5 text-center">طلبات مسلمة</th>
                      <th className="p-2.5 text-center">تحصيل طرف الشركة</th>
                      <th className="p-2.5 text-center">تسويات مستلمة</th>
                      <th className="p-2.5 text-center">صافي الحركة</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-divider">
                    {livePreview.byShippingCompany.map((row) => (
                      <tr key={row.company}>
                        <td className="p-2.5 font-bold text-ink-strong">{row.company}</td>
                        <td className="p-2.5 text-center font-mono">{row.deliveredOrdersCount}</td>
                        <td className="p-2.5 text-center font-mono text-warning font-bold">
                          {formatCurrency(row.cashCollectedByCompany)}
                        </td>
                        <td className="p-2.5 text-center font-mono text-success font-bold">
                          {formatCurrency(row.settlementsReceived)}
                        </td>
                        <td className="p-2.5 text-center font-mono font-bold text-ink-strong">
                          {formatCurrency(row.netDelta)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* قيود التصحيح المرتبطة بهذا اليوم */}
            {dayAdjustments.length > 0 && (
              <div className="p-3 rounded-control bg-warning-bg border border-warning-border space-y-1.5 text-xs">
                <p className="font-bold text-warning flex items-center gap-1.5">
                  <FileWarning strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
                  <span>قيود تصحيح مرتبطة بتاريخ {selectedDate} ({dayAdjustments.length})</span>
                </p>
                {dayAdjustments.map((adj) => (
                  <div key={adj.id} className="flex items-center justify-between text-ink border-t border-warning-border/50 pt-1">
                    <span>
                      [{adj.adjustmentDate}] {adj.note}
                      {adj.referenceCloseDate && ` (إشارة ليوم ${adj.referenceCloseDate})`}
                    </span>
                    <span className="font-mono font-bold">
                      {adj.amountDelta > 0 ? `+${formatCurrency(adj.amountDelta)}` : formatCurrency(adj.amountDelta)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        {/* صندوق عدّ النقدية واعتماد الإقفال اليومي (1/3) */}
        <Card className={isShortCash ? 'border-danger-border' : ''}>
          <CardHeader>
            <CardTitle>{isClosed ? 'لقطة عدّ النقدية المحفوظة' : 'عدّ النقدية وإقفال اليوم'}</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleCloseDay} className="space-y-4">
              <div className="p-3 rounded-control bg-surface-alt border border-line flex items-center justify-between">
                <span className="text-xs font-bold text-ink-muted">النقدية المتوقعة بالصندوق</span>
                <span className="font-mono font-black text-base text-ink-strong">
                  {formatCurrency(display.expectedCash)}
                </span>
              </div>

              <div>
                <label className="text-xs font-bold text-ink block mb-1">
                  النقدية المعدودة فعلياً (ج.م) *
                </label>
                {isClosed && existingClose ? (
                  <div className="h-11 px-3 rounded-control bg-surface-alt border border-line flex items-center font-mono font-black text-base text-ink-strong">
                    {formatCurrency(existingClose.countedCash)}
                  </div>
                ) : (
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    value={countedCashInput}
                    onChange={(e) => setCountedCashInput(e.target.value)}
                    placeholder="اكتب المبلغ المعدود فعلياً يدوياً..."
                    className="w-full h-11 px-3 text-base font-mono font-black border border-line bg-surface text-ink-strong placeholder:text-ink-muted placeholder:text-xs placeholder:font-sans rounded-control focus:outline-none focus:border-primary"
                  />
                )}
              </div>

              {/* نتيجة الفرق: زيادة أو عجز (بالأحمر عند العجز) */}
              {cashDifference !== null && (
                <div
                  className={`p-3.5 rounded-control border space-y-1 ${
                    isShortCash
                      ? 'bg-danger-bg border-danger-border text-danger-text'
                      : isOverCash
                      ? 'bg-success-bg border-success-border text-success'
                      : 'bg-success-bg border-success-border text-success'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-black flex items-center gap-1.5">
                      {isShortCash ? (
                        <AlertTriangle strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
                      ) : (
                        <CheckCircle2 strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
                      )}
                      <span>
                        {isShortCash ? 'عجز في النقدية' : isOverCash ? 'زيادة في النقدية' : 'الصندوق متطابق تماماً'}
                      </span>
                    </span>
                    <span className="font-mono font-black text-lg">
                      {cashDifference > 0
                        ? `+${formatCurrency(cashDifference)}`
                        : formatCurrency(cashDifference)}
                    </span>
                  </div>
                  {isShortCash && (
                    <p className="text-[11px] font-semibold">
                      النقدية المعدودة أقل من المتوقع بمقدار {formatCurrency(Math.abs(cashDifference))}.
                    </p>
                  )}
                  {isOverCash && (
                    <p className="text-[11px] font-semibold">
                      النقدية المعدودة أعلى من المتوقع بمقدار {formatCurrency(Math.abs(cashDifference))}.
                    </p>
                  )}
                </div>
              )}

              {!isClosed && varianceGate.requiresConfirmation && (
                <div className="p-3.5 rounded-control bg-danger-bg border-2 border-danger-border space-y-3 text-danger-text">
                  <div className="flex items-start gap-2 text-xs font-black">
                    <AlertTriangle strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>
                      تأكيد إلزامي: يوجد {varianceGate.direction === 'overage' ? 'زيادة' : 'عجز'} بقيمة{' '}
                      {formatCurrency(varianceGate.absVariance)} يتجاوز الحد المسموح (
                      {formatCurrency(varianceGate.threshold)}).
                    </span>
                  </div>
                  <div>
                    <label className="text-xs font-bold block mb-1">
                      سبب {varianceGate.direction === 'overage' ? 'الزيادة' : 'العجز'} (إلزامي) *
                    </label>
                    <textarea
                      rows={2}
                      required
                      value={varianceReason}
                      onChange={(e) => setVarianceReason(e.target.value)}
                      placeholder="اشرح سبب هذا الفارق بالتفصيل ليُحفظ في سجل الإقفال..."
                      className="w-full p-2.5 text-xs border border-danger-border bg-surface text-ink-strong placeholder:text-ink-muted rounded-control focus:outline-none focus:border-danger"
                    />
                  </div>
                  <label className="flex items-start gap-2 text-xs font-bold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={varianceConfirmed}
                      onChange={(e) => setVarianceConfirmed(e.target.checked)}
                      className="w-4 h-4 mt-0.5 accent-danger cursor-pointer shrink-0"
                    />
                    <span>
                      أؤكد مراجعة النقدية المعدودة يدوياً وأتحمل مسؤولية اعتماد هذا الفارق وتوثيق سببه.
                    </span>
                  </label>
                </div>
              )}

              {isClosed && existingClose?.varianceReason && (
                <div className="p-3 rounded-control bg-warning-bg border border-warning-border text-xs space-y-1">
                  <span className="font-black text-warning block">سبب الفارق المعتمد:</span>
                  <p className="text-ink">{existingClose.varianceReason}</p>
                </div>
              )}

              {closeFormError && (
                <div role="alert" className="p-3 rounded-control bg-danger-bg border border-danger-border text-danger-text text-xs font-bold">
                  {closeFormError}
                </div>
              )}

              <div>
                <label className="text-xs font-bold text-ink block mb-1">ملاحظات الإقفال</label>
                {isClosed && existingClose ? (
                  <p className="text-xs text-ink bg-surface-alt p-3 rounded-control border border-line min-h-[56px]">
                    {existingClose.note || 'لا توجد ملاحظات مسجلة.'}
                  </p>
                ) : (
                  <textarea
                    rows={3}
                    value={closeNote}
                    onChange={(e) => setCloseNote(e.target.value)}
                    placeholder="ملاحظات عن تسويات الشحن أو أي تفاصيل إضافية..."
                    className="w-full p-3 text-xs border border-line bg-surface text-ink-strong placeholder:text-ink-muted rounded-control focus:outline-none focus:border-primary"
                  />
                )}
              </div>

              {!isClosed && canManage && !isMonthClosed && (
                <Button
                  type="submit"
                  variant={varianceGate.requiresConfirmation || isShortCash ? 'danger' : 'primary'}
                  size="lg"
                  saveState={closeSaveState}
                  disabled={!hasCountedInput || !varianceGate.allowed}
                  className="w-full font-bold"
                >
                  <Lock strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 ml-1" />
                  <span>
                    {existingClose?.status === 'reopened'
                      ? 'اعتماد التعديل وإعادة إقفال اليوم'
                      : varianceGate.requiresConfirmation
                      ? `اعتماد إقفال اليوم مع تسجيل ${varianceGate.direction === 'overage' ? 'الزيادة' : 'العجز'}`
                      : isShortCash
                      ? 'اعتماد إقفال اليوم مع تسجيل العجز'
                      : 'إقفال اليوم وحفظ اللقطة'}
                  </span>
                </Button>
              )}

              {isMonthClosed && !isClosed && (
                <div className="p-3 rounded-control bg-danger-bg border border-danger-border text-danger-text text-xs font-bold">
                  شهر {monthKey} مقفل بالفعل ولا يمكن تعديل إقفالات أيامه.
                </div>
              )}
            </form>
          </CardContent>
        </Card>
      </div>

      {/* سجل الإقفالات اليومية السابقة */}
      <Card>
        <CardHeader>
          <CardTitle>سجل الإقفالات اليومية السابقة ({dailyCloses.length})</CardTitle>
        </CardHeader>
        <CardContent className="p-0 overflow-x-auto">
          {dailyCloses.length === 0 ? (
            <div className="p-10 text-center text-sm text-ink-muted">
              لا توجد إقفالات يومية مسجلة حتى الآن.
            </div>
          ) : (
            <table className="w-full text-right text-xs">
              <thead className="bg-surface-alt text-ink font-bold border-b border-line">
                <tr>
                  <th className="p-3">التاريخ</th>
                  <th className="p-3 text-center">الطلبات</th>
                  <th className="p-3 text-center">إجمالي المبيعات</th>
                  <th className="p-3 text-center">تحصيلات معلقة</th>
                  <th className="p-3 text-center">نقدية الشحن</th>
                  <th className="p-3 text-center">المتوقع</th>
                  <th className="p-3 text-center">المعدود</th>
                  <th className="p-3 text-center">الفارق</th>
                  <th className="p-3 text-center">الحالة</th>
                  <th className="p-3">وقت الإقفال</th>
                  <th className="p-3 text-center">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-divider">
                {dailyCloses.map((dc) => {
                  const short = dc.cashDifference < 0;
                  const over = dc.cashDifference > 0;
                  const rowMonthKey = dc.closeDate.slice(0, 7);
                  const isRowMonthClosed = monthlyCloses.some(
                    (m) => m.monthKey === rowMonthKey && m.status === 'closed'
                  );
                  const canReopenRow =
                    dc.status === 'closed' && !isRowMonthClosed && (isOwner || canManage);
                  const canEditReopenedRow = dc.status === 'reopened' && (isOwner || canManage);
                  return (
                    <tr
                      key={dc.id}
                      onClick={() => {
                        setSelectedDate(dc.closeDate);
                      }}
                      className={`cursor-pointer transition-colors ${
                        dc.closeDate === selectedDate
                          ? 'bg-primary-tint/50'
                          : 'hover:bg-surface-alt/60'
                      }`}
                    >
                      <td className="p-3 font-mono font-bold text-ink-strong whitespace-nowrap">
                        {dc.closeDate}
                      </td>
                      <td className="p-3 text-center font-mono">{dc.orderCount}</td>
                      <td className="p-3 text-center font-mono font-bold text-ink-strong whitespace-nowrap">
                        {formatCurrency(dc.grossSales)}
                      </td>
                      <td className="p-3 text-center text-[11px] whitespace-nowrap">
                        {(() => {
                          const pCash = Number(dc.pendingCollectionsCash ?? dc.snapshotJson?.pendingCollectionsCash ?? 0);
                          const pWallet = Number(dc.pendingCollectionsWallet ?? dc.snapshotJson?.pendingCollectionsWallet ?? 0);
                          const pInsta = Number(dc.pendingCollectionsInstapay ?? dc.snapshotJson?.pendingCollectionsInstapay ?? 0);
                          const pCard = Number(dc.pendingCollectionsCard ?? dc.snapshotJson?.pendingCollectionsCard ?? 0);
                          const pTotal = pCash + pWallet + pInsta + pCard;
                          if (pTotal <= 0) {
                            return <span className="text-ink-muted font-mono">0.00</span>;
                          }
                          return (
                            <div className="space-y-0.5 text-center font-mono">
                              <div className="font-bold text-ink-strong">{formatCurrency(pTotal)}</div>
                              <div className="text-[10px] text-ink-muted">
                                ك:{pCash} م:{pWallet} إ:{pInsta} ف:{pCard}
                              </div>
                            </div>
                          );
                        })()}
                      </td>
                      <td className="p-3 text-center font-mono text-warning whitespace-nowrap">
                        {formatCurrency(dc.shippingCashCollected)}
                      </td>
                      <td className="p-3 text-center font-mono whitespace-nowrap">
                        {formatCurrency(dc.expectedCash)}
                      </td>
                      <td className="p-3 text-center font-mono font-bold whitespace-nowrap">
                        {formatCurrency(dc.countedCash)}
                      </td>
                      <td className="p-3 text-center font-mono font-black whitespace-nowrap">
                        <span
                          className={
                            short
                              ? 'text-danger-text'
                              : over
                              ? 'text-success'
                              : 'text-ink-muted'
                          }
                        >
                          {short
                            ? `عجز ${formatCurrency(dc.cashDifference)}`
                            : over
                            ? `زيادة +${formatCurrency(dc.cashDifference)}`
                            : 'متطابق'}
                        </span>
                      </td>
                      <td className="p-3 text-center">
                        <Badge variant={dc.status === 'closed' ? 'success' : 'warning'}>
                          {dc.status === 'closed' ? 'مقفل' : 'أعيد فتحه'}
                        </Badge>
                      </td>
                      <td className="p-3 text-ink-muted whitespace-nowrap">
                        {formatArabicDateTime(dc.closedAt)}
                      </td>
                      <td className="p-3 text-center whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedDate(dc.closeDate);
                              if (typeof window !== 'undefined') {
                                window.scrollTo({ top: 0, behavior: 'smooth' });
                              }
                            }}
                          >
                            عرض
                          </Button>
                          {canReopenRow && (
                            <Button
                              type="button"
                              variant="danger"
                              size="sm"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedDate(dc.closeDate);
                                setReopenError(null);
                                setReopenReason('');
                                setIsReopenOpen(true);
                              }}
                            >
                              إعادة فتح وتعديل
                            </Button>
                          )}
                          {canEditReopenedRow && (
                            <Button
                              type="button"
                              variant="primary"
                              size="sm"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedDate(dc.closeDate);
                                if (typeof window !== 'undefined') {
                                  window.scrollTo({ top: 0, behavior: 'smooth' });
                                }
                              }}
                            >
                              تعديل وإعادة إقفال
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>

      {/* نافذة تسجيل تسوية شركة شحن */}
      <Dialog
        isOpen={isSettlementOpen}
        onClose={() => setIsSettlementOpen(false)}
        title={`تسجيل تسوية مستلمة من شركة شحن (${selectedDate})`}
        maxWidth="md"
      >
        <form onSubmit={handleSaveSettlement} className="space-y-4">
          <div>
            <label className="text-xs font-bold text-ink block mb-1">شركة الشحن *</label>
            <input
              type="text"
              required
              list="daily-shipping-companies"
              value={settlementCompany}
              onChange={(e) => setSettlementCompany(e.target.value)}
              placeholder="مثال: بوسطة، مايلرز، أرامكس..."
              className="w-full h-11 px-3 text-sm border border-line bg-surface text-ink-strong rounded-control"
            />
            <datalist id="daily-shipping-companies">
              {knownShippingCompanies.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-bold text-ink block mb-1">المبلغ المستلم (ج.م) *</label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                value={settlementAmount}
                onChange={(e) => setSettlementAmount(e.target.value)}
                className="w-full h-11 px-3 text-sm font-mono font-bold border border-line bg-surface text-ink-strong rounded-control"
              />
            </div>

            <div>
              <label className="text-xs font-bold text-ink block mb-1">طريقة الاستلام</label>
              <select
                value={settlementMethod}
                onChange={(e: any) => setSettlementMethod(e.target.value)}
                className="w-full h-11 px-3 text-xs border border-line bg-surface text-ink-strong rounded-control"
              >
                <option value="cash">نقداً (يدخل صندوق اليوم)</option>
                <option value="instapay">تحويل إنستاباي</option>
                <option value="bank">تحويل بنكي</option>
                <option value="wallet">محفظة إلكترونية</option>
              </select>
            </div>
          </div>

          <div>
            <label className="text-xs font-bold text-ink block mb-1">ملاحظة</label>
            <input
              type="text"
              value={settlementNote}
              onChange={(e) => setSettlementNote(e.target.value)}
              placeholder="رقم كشف التسوية أو عدد الشحنات"
              className="w-full h-10 px-3 text-xs border border-line bg-surface text-ink-strong rounded-control"
            />
          </div>

          <div className="pt-2 border-t border-divider flex justify-end gap-2">
            <Button type="button" variant="outline" size="md" onClick={() => setIsSettlementOpen(false)}>
              إلغاء
            </Button>
            <Button type="submit" variant="primary" size="md" saveState={settlementSaveState}>
              حفظ التسوية
            </Button>
          </div>
        </form>
      </Dialog>

      {/* نافذة إعادة فتح اليوم المغلق (لصلاحية closing.manage أو المالك) */}
      <Dialog
        isOpen={isReopenOpen}
        onClose={() => setIsReopenOpen(false)}
        title={`إعادة فتح يوم ${selectedDate} للتعديل والمراجعة`}
        description="يُوثَّق السبب والتوقيت واسم المستخدم بشكل دائم في سجل التدقيق وتاريخ إعادة الفتح، ولن يُسمح بالإقفال الشهري قبل إعادة إقفال اليوم."
        maxWidth="md"
      >
        <form onSubmit={handleReopenSubmit} className="space-y-4">
          <div>
            <label className="text-xs font-bold text-ink block mb-1">سبب إعادة الفتح (إلزامي) *</label>
            <textarea
              rows={3}
              required
              value={reopenReason}
              onChange={(e) => setReopenReason(e.target.value)}
              placeholder="مثال: تصحيح تسجيل تسوية شركة الشحن التي وصلت مساءً"
              className="w-full p-3 text-xs border border-line bg-surface text-ink-strong rounded-control"
            />
          </div>
          {reopenError && (
            <div className="p-3 rounded-control bg-danger-bg border border-danger-border text-danger-text text-xs font-bold">
              {reopenError}
            </div>
          )}
          <div className="pt-2 border-t border-divider flex justify-end gap-2">
            <Button type="button" variant="outline" size="md" onClick={() => setIsReopenOpen(false)}>
              إلغاء
            </Button>
            <Button type="submit" variant="danger" size="md" saveState={reopenSaveState}>
              تأكيد إعادة الفتح وتسجيل السبب
            </Button>
          </div>
        </form>
      </Dialog>

      {/* نافذة قيد التصحيح بتاريخ اليوم */}
      <Dialog
        isOpen={isAdjOpen}
        onClose={() => setIsAdjOpen(false)}
        title={`تسجيل قيد تصحيح بتاريخ اليوم (${getTodayDateKey(shopTimezone)})`}
        description={`إشارة إلى اليوم المغلق ${selectedDate} — لا يغير لقطة اليوم المغلق ويُثبت في حسابات اليوم الحالي.`}
        maxWidth="md"
      >
        <form onSubmit={handleSaveAdjustment} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-bold text-ink block mb-1">نوع القيد</label>
              <select
                value={adjTarget}
                onChange={(e: any) => setAdjTarget(e.target.value)}
                className="w-full h-11 px-3 text-xs border border-line bg-surface text-ink-strong rounded-control"
              >
                <option value="sale">تصحيح مبيعات</option>
                <option value="expense">تصحيح مصروف</option>
                <option value="payment">تصحيح دفعة</option>
                <option value="shipping_settlement">تصحيح تسوية شحن</option>
                <option value="other">أخرى</option>
              </select>
            </div>
            <div>
              <label className="text-xs font-bold text-ink block mb-1">القيمة (+/- ج.م) *</label>
              <input
                type="number"
                step="0.01"
                required
                value={adjDelta}
                onChange={(e) => setAdjDelta(e.target.value)}
                placeholder="مثال: -150 أو +200"
                className="w-full h-11 px-3 text-sm font-mono font-bold border border-line bg-surface text-ink-strong rounded-control"
              />
            </div>
          </div>

          <label className="flex items-center gap-2 text-xs font-bold text-ink cursor-pointer">
            <input
              type="checkbox"
              checked={adjAffectsCash}
              onChange={(e) => setAdjAffectsCash(e.target.checked)}
              className="w-4 h-4 accent-primary cursor-pointer"
            />
            <span>يؤثر على النقدية المتوقعة لصندوق اليوم الحالي</span>
          </label>

          <div>
            <label className="text-xs font-bold text-ink block mb-1">البيان والسبب *</label>
            <textarea
              rows={2}
              required
              value={adjNote}
              onChange={(e) => setAdjNote(e.target.value)}
              placeholder="توضيح سبب التصحيح والمرجع..."
              className="w-full p-3 text-xs border border-line bg-surface text-ink-strong rounded-control"
            />
          </div>

          <div className="pt-2 border-t border-divider flex justify-end gap-2">
            <Button type="button" variant="outline" size="md" onClick={() => setIsAdjOpen(false)}>
              إلغاء
            </Button>
            <Button type="submit" variant="primary" size="md" saveState={adjSaveState}>
              حفظ قيد التصحيح
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
