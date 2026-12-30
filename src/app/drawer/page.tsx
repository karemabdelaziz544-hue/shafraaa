'use client';

import React, { useMemo, useRef, useState } from 'react';
import {
  Vault,
  Lock,
  Unlock,
  CheckCircle2,
  AlertTriangle,
  RotateCcw,
} from 'lucide-react';
import { useShop } from '@/lib/store/shop-store';
import { computeDrawerSessionTotals } from '@/lib/calculations';
import { evaluateClosingVarianceGate, DEFAULT_CLOSING_VARIANCE_THRESHOLD } from '@/lib/closing';
import { buildWalletBreakdown } from '@/lib/wallets';
import { Button, SaveButtonState } from '@/components/ui/button';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Dialog } from '@/components/ui/dialog';
import { FormReportSkeleton } from '@/components/ui/skeleton';
import { formatCurrency, formatArabicDateTime, formatUserGreeting } from '@/lib/formatters';
import { ICON_TOKENS } from '@/lib/design-tokens';

export default function DrawerPage() {
  const {
    currentUserName,
    shopTimezone,
    closingVarianceThreshold = DEFAULT_CLOSING_VARIANCE_THRESHOLD,
    activeDrawer,
    drawerSessions,
    salesInvoices,
    salesReturns,
    customerPayments = [],
    invoicePayments = [],
    shopWallets = [],
    expenses,
    supplierPayments,
    employeeTransactions,
    ownerWithdrawals,
    openNewDrawerSession,
    closeDrawerSession,
    reopenDrawerSession,
    can,
    isInitialLoading,
  } = useShop();

  const [isCloseModalOpen, setIsCloseModalOpen] = useState(false);
  const [isOpenNewModalOpen, setIsOpenNewModalOpen] = useState(false);
  const [actualCashInput, setActualCashInput] = useState('');
  const [closingNotes, setClosingNotes] = useState('');
  const [closeVarianceConfirmed, setCloseVarianceConfirmed] = useState(false);
  const [openingCashInput, setOpeningCashInput] = useState('500');
  const [drawerError, setDrawerError] = useState<string | null>(null);
  const [drawerSuccessMsg, setDrawerSuccessMsg] = useState<string | null>(null);
  const [drawerSaveState, setDrawerSaveState] = useState<SaveButtonState>('idle');
  const drawerLockRef = useRef(false);

  // حساب إجماليات جلسة الدرج النشطة فقط دون تداخل مع جلسات أخرى في نفس اليوم
  const sessionTotals = useMemo(() => {
    if (!activeDrawer) return null;
    return computeDrawerSessionTotals({
      session: activeDrawer,
      timeZone: shopTimezone,
      salesInvoices,
      salesReturns,
      customerPayments,
      invoicePayments,
      supplierPayments,
      expenses,
      ownerWithdrawals,
      employeeTransactions,
      shopWallets,
    });
  }, [
    activeDrawer,
    shopTimezone,
    salesInvoices,
    salesReturns,
    customerPayments,
    invoicePayments,
    supplierPayments,
    expenses,
    ownerWithdrawals,
    employeeTransactions,
    shopWallets,
  ]);

  const walletBreakdown = useMemo(() => {
    if (!activeDrawer) return [];
    const totalWallet = sessionTotals ? sessionTotals.walletTotal : activeDrawer.walletTotal;
    const base =
      activeDrawer.walletBreakdown && activeDrawer.walletBreakdown.length > 0
        ? activeDrawer.walletBreakdown
        : sessionTotals
        ? sessionTotals.walletBreakdown
        : buildWalletBreakdown([{ walletId: null, amount: totalWallet }], shopWallets);
    if (base.length === 0 && totalWallet > 0) {
      return [{ walletId: null, name: 'غير محدد', total: totalWallet }];
    }
    return base;
  }, [activeDrawer, sessionTotals, shopWallets]);

  if (isInitialLoading) {
    return <FormReportSkeleton />;
  }

  const liveExpectedCash = sessionTotals ? sessionTotals.expectedCash : activeDrawer?.expectedCash ?? 0;

  const hasActualInput = actualCashInput.trim() !== '';
  const parsedActualRaw = hasActualInput ? Number(actualCashInput) : NaN;
  const actualNum = Number.isFinite(parsedActualRaw) ? parsedActualRaw : 0;
  const liveDifference = activeDrawer && hasActualInput && Number.isFinite(parsedActualRaw) && parsedActualRaw >= 0
    ? Number((actualNum - liveExpectedCash).toFixed(2))
    : 0;

  const drawerVarianceGate =
    activeDrawer && hasActualInput && Number.isFinite(parsedActualRaw) && parsedActualRaw >= 0
      ? evaluateClosingVarianceGate({
          cashDifference: liveDifference,
          threshold: closingVarianceThreshold,
          varianceReason: closingNotes,
          varianceConfirmed: closeVarianceConfirmed,
        })
      : {
          allowed: true,
          requiresConfirmation: false,
          direction: 'exact' as const,
          absVariance: 0,
          threshold: closingVarianceThreshold,
          error: null,
        };

  const openNewSessionWithCarryForward = () => {
    const lastClosed = drawerSessions.find((s) => s.status === 'closed');
    const suggested = lastClosed
      ? lastClosed.actualCash !== null && lastClosed.actualCash !== undefined
        ? lastClosed.actualCash
        : lastClosed.expectedCash
      : 0;
    setOpeningCashInput(String(Math.max(0, Number(suggested || 0))));
    setDrawerError(null);
    setIsOpenNewModalOpen(true);
  };

  const handleCloseDrawer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeDrawer || drawerLockRef.current) return;
    setDrawerError(null);
    setDrawerSuccessMsg(null);

    if (actualCashInput.trim() === '') {
      setDrawerError('يرجى إدخال النقدية الفعلية الموجودة في الدرج (0 أو أكثر).');
      return;
    }
    const actualVal = Number(actualCashInput);
    if (!Number.isFinite(actualVal) || actualVal < 0) {
      setDrawerError('لا يمكن إغلاق الدرج برصيد فعلي سالب. أدخل النقدية المعدودة (0 أو أكثر).');
      return;
    }

    const diff = Number((actualVal - liveExpectedCash).toFixed(2));
    const gate = evaluateClosingVarianceGate({
      cashDifference: diff,
      threshold: closingVarianceThreshold,
      varianceReason: closingNotes,
      varianceConfirmed: closeVarianceConfirmed,
    });
    if (!gate.allowed) {
      setDrawerError(
        gate.error || 'يجب كتابة سبب الفارق وتأكيد المراجعة قبل إغلاق الدرج.'
      );
      return;
    }

    drawerLockRef.current = true;
    setDrawerSaveState('saving');
    try {
      const res = await closeDrawerSession(actualVal, closingNotes, {
        varianceConfirmed: closeVarianceConfirmed,
        varianceReason: closingNotes,
      });
      if (!res.ok) {
        setDrawerSaveState('idle');
        drawerLockRef.current = false;
        setDrawerError(res.error || 'تعذر إغلاق الدرج في قاعدة البيانات');
        return;
      }
      setDrawerSaveState('saved');
      setDrawerSuccessMsg('تم تقفيل اليومية وإغلاق الدرج بنجاح.');
      setTimeout(() => {
        setDrawerSaveState('idle');
        drawerLockRef.current = false;
        setIsCloseModalOpen(false);
        setActualCashInput('');
        setClosingNotes('');
        setCloseVarianceConfirmed(false);
      }, 450);
    } catch (err: any) {
      setDrawerSaveState('idle');
      drawerLockRef.current = false;
      setDrawerError(err?.message || 'حدث خطأ غير متوقع أثناء إغلاق الدرج.');
    }
  };

  const handleOpenNewDrawer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (drawerLockRef.current) return;
    setDrawerError(null);
    setDrawerSuccessMsg(null);
    if (openingCashInput.trim() === '') {
      setDrawerError('يرجى إدخال رصيد افتتاحي صالح (0 أو أكثر).');
      return;
    }
    const op = Number(openingCashInput);
    if (!Number.isFinite(op) || op < 0) {
      setDrawerError('لا يمكن فتح وردية الدرج برصيد افتتاحي سالب. أدخل 0 أو أكثر.');
      return;
    }
    drawerLockRef.current = true;
    setDrawerSaveState('saving');
    try {
      const res = await openNewDrawerSession(op);
      if (!res.ok) {
        setDrawerSaveState('idle');
        drawerLockRef.current = false;
        setDrawerError(res.error || 'تعذر فتح وردية الدرج في قاعدة البيانات');
        return;
      }
      setDrawerSaveState('saved');
      setDrawerSuccessMsg(`تم فتح وردية الدرج بنجاح برصيد افتتاحي ${formatCurrency(op)}.`);
      setTimeout(() => {
        setDrawerSaveState('idle');
        drawerLockRef.current = false;
        setIsOpenNewModalOpen(false);
      }, 450);
    } catch (err: any) {
      setDrawerSaveState('idle');
      drawerLockRef.current = false;
      setDrawerError(err?.message || 'حدث خطأ غير متوقع أثناء فتح وردية الدرج.');
    }
  };

  return (
    <div className="space-y-6">
      {/* رأس الصفحة */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2 border-b border-line">
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-ink-strong flex items-center gap-2">
            <Vault strokeWidth={ICON_TOKENS.strokeWidth} className="w-6 h-6 text-truffle dark:text-flame" />
            <span>تقفيل الدرج اليومي واليومية</span>
          </h1>
          <p className="text-xs text-ink-muted">
            {formatUserGreeting(currentUserName)} - الرصيد المتوقع = رصيد أول + الوارد النقدي - المنصرف النقدي. المحافظ وإنستاباي تتبع منفصلة.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {can('drawer.open_close') &&
            (activeDrawer ? (
              <Button
                variant="danger"
                size="lg"
                onClick={() => {
                  setDrawerError(null);
                  setCloseVarianceConfirmed(false);
                  setIsCloseModalOpen(true);
                }}
                className="gap-2 font-bold"
              >
                <Lock strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
                <span>تقفيل اليومية وإغلاق الدرج</span>
              </Button>
            ) : (
              <div className="flex items-center gap-2 flex-wrap">
                <Button
                  variant="primary"
                  size="lg"
                  onClick={openNewSessionWithCarryForward}
                  className="gap-2 font-bold shadow-accent"
                >
                  <Unlock strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
                  <span>فتح وردية درج جديدة</span>
                </Button>
                {can('drawer.reopen') && drawerSessions.some((s) => s.status === 'closed') && (
                  <Button
                    variant="outline"
                    size="md"
                    onClick={() => {
                      const lastClosed = drawerSessions.find((s) => s.status === 'closed');
                      if (lastClosed) void reopenDrawerSession(lastClosed.id);
                    }}
                    className="gap-1.5 font-bold"
                  >
                    <span>إعادة فتح آخر وردية</span>
                  </Button>
                )}
              </div>
            ))}
        </div>
      </div>

      {drawerSuccessMsg && (
        <div
          role="status"
          className="p-3 rounded-xl bg-success-bg border border-success-border text-success text-xs font-bold flex items-center justify-between gap-2"
        >
          <span className="flex items-center gap-2">
            <CheckCircle2 strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 shrink-0" />
            <span>{drawerSuccessMsg}</span>
          </span>
          <button
            type="button"
            onClick={() => setDrawerSuccessMsg(null)}
            className="underline underline-offset-2 shrink-0"
          >
            إخفاء
          </button>
        </div>
      )}

      {/* بطاقة تفاصيل الدرج المفتوح حاليًا */}
      {activeDrawer ? (
        <div className="space-y-5">
          <div className="bg-gradient-to-br from-abyssal to-fantastic text-palladian p-6 sm:p-7 rounded-3xl shadow-elevated border border-oatmeal/20">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-oatmeal/25 pb-5">
              <div>
                <div className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-flame animate-pulse" />
                  <span className="text-flame font-bold text-xs">جلسة الوردية نشطة ومفتوحة</span>
                </div>
                <h2 className="text-lg sm:text-xl font-bold mt-1 text-palladian">
                  جلسة رقم #{activeDrawer.sessionNumber}
                </h2>
                <p className="text-xs text-oatmeal">
                  فُتحت في: {formatArabicDateTime(activeDrawer.openedAt)}
                </p>
              </div>

              <div className="text-left">
                <span className="text-xs text-oatmeal block">النقدية المتوقعة بالدرج حاليًا</span>
                <span
                  className={`text-3xl sm:text-4xl font-black font-mono ${liveExpectedCash < 0 ? 'text-danger-border' : 'text-flame'
                    }`}
                >
                  {formatCurrency(liveExpectedCash)}
                </span>
              </div>
            </div>

            {liveExpectedCash < 0 && (
              <div
                role="alert"
                className="mt-4 p-3 rounded-2xl bg-danger-bg border border-danger-border text-danger-text text-xs font-bold flex items-start gap-2"
              >
                <AlertTriangle strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  تحذير: النقدية المتوقعة بالدرج سالبة ({formatCurrency(liveExpectedCash)}). يرجى مراجعة المصروفات النقدية أو سدادات الموردين أو التأكد من صحة رصيد الافتتاح للوردية.
                </span>
              </div>
            )}

            {/* تفاصيل معادلة الدرج الصارمة للجلسة الحالية فقط */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-5 text-xs">
              <div className="bg-abyssal/50 p-3.5 rounded-2xl border border-oatmeal/20 space-y-2">
                <span className="text-oatmeal block">الرصيد الافتتاحي:</span>
                <span className="text-lg font-bold text-palladian font-mono block">
                  {formatCurrency(sessionTotals ? sessionTotals.openingCash : activeDrawer.openingCash)}
                </span>
              </div>

              <div className="bg-success-bg/20 p-3.5 rounded-2xl border border-success-border/40 space-y-2">
                <div>
                  <span className="text-truffle-ink block mb-0.5">إجمالي الوارد كاش (+):</span>
                  <span className="text-lg font-bold text-flame font-mono">
                    +{formatCurrency(
                      sessionTotals
                        ? sessionTotals.totalCashIn
                        : activeDrawer.cashSales + activeDrawer.cashDebtPayments
                    )}
                  </span>
                </div>
                <div className="pt-2 border-t border-oatmeal/20 space-y-1 text-[11px] text-truffle-ink">
                  <div className="flex items-center justify-between gap-2">
                    <span>المبيعات النقدية:</span>
                    <span className="font-mono font-bold">
                      {formatCurrency(sessionTotals ? sessionTotals.cashSales : activeDrawer.cashSales)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span>سداد ديون العملاء:</span>
                    <span className="font-mono font-bold">
                      {formatCurrency(sessionTotals ? sessionTotals.cashDebtPayments : activeDrawer.cashDebtPayments)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span>تحصيلات الفواتير المعلقة (كاش):</span>
                    <span className="font-mono font-bold">
                      {formatCurrency(sessionTotals ? sessionTotals.pendingCollectionsCash : 0)}
                    </span>
                  </div>
                </div>
              </div>

              <div className="bg-truffle p-3.5 rounded-2xl border border-truffle space-y-2">
                <div>
                  <span className="text-truffle-ink block mb-0.5">إجمالي المنصرف كاش (-):</span>
                  <span className="text-lg font-bold text-truffle-ink font-mono">
                    -{formatCurrency(
                      sessionTotals
                        ? sessionTotals.totalCashOut
                        : activeDrawer.cashExpenses +
                        activeDrawer.cashSupplierPayments +
                        activeDrawer.cashReturns +
                        activeDrawer.cashWithdrawals +
                        (activeDrawer.cashEmployeePayments || 0)
                    )}
                  </span>
                </div>
                <div className="pt-2 border-t border-truffle-ink/20 space-y-1 text-[11px] text-truffle-ink">
                  <div className="flex items-center justify-between gap-2">
                    <span>المصروفات النقدية:</span>
                    <span className="font-mono font-bold">
                      {formatCurrency(sessionTotals ? sessionTotals.cashExpenses : activeDrawer.cashExpenses)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span>مدفوعات الموردين:</span>
                    <span className="font-mono font-bold">
                      {formatCurrency(sessionTotals ? sessionTotals.cashSupplierPayments : activeDrawer.cashSupplierPayments)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span>المرتجعات النقدية:</span>
                    <span className="font-mono font-bold">
                      {formatCurrency(sessionTotals ? sessionTotals.cashReturns : activeDrawer.cashReturns)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span>مسحوبات المالك:</span>
                    <span className="font-mono font-bold">
                      {formatCurrency(sessionTotals ? sessionTotals.cashWithdrawals : activeDrawer.cashWithdrawals)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span>سلف ورواتب الموظفين:</span>
                    <span className="font-mono font-bold">
                      {formatCurrency(sessionTotals ? sessionTotals.cashEmployeePayments : activeDrawer.cashEmployeePayments || 0)}
                    </span>
                  </div>
                </div>
              </div>

              <div className="bg-abyssal/45 p-3.5 rounded-2xl border border-flame/35 space-y-2">
                <div>
                  <span className="text-oatmeal block mb-0.5">التحويلات والفيزا (خارج الدرج):</span>
                  <span className="text-lg font-bold text-flame font-mono">
                    {formatCurrency(
                      sessionTotals
                        ? sessionTotals.walletTotal + sessionTotals.instapayTotal + sessionTotals.cardTotal
                        : activeDrawer.walletTotal + activeDrawer.instapayTotal
                    )}
                  </span>
                </div>
                <div className="pt-2 border-t border-oatmeal/15 space-y-1 text-[11px] text-oatmeal">
                  {walletBreakdown.length > 0 ? (
                    walletBreakdown.map((wb) => (
                      <div
                        key={wb.walletId ?? 'unassigned'}
                        data-drawer-wallet-row="true"
                        className="flex items-center justify-between gap-2"
                      >
                        <span>{wb.name}:</span>
                        <span className="font-mono font-bold text-palladian">
                          {formatCurrency(wb.total)}
                        </span>
                      </div>
                    ))
                  ) : (
                    <div className="flex items-center justify-between gap-2">
                      <span>المحافظ الإلكترونية:</span>
                      <span className="font-mono font-bold text-palladian">
                        {formatCurrency(0)}
                      </span>
                    </div>
                  )}
                  <div className="flex items-center justify-between gap-2">
                    <span>إنستاباي:</span>
                    <span className="font-mono font-bold text-palladian">
                      {formatCurrency(sessionTotals ? sessionTotals.instapayTotal : activeDrawer.instapayTotal)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span>فيزا (خارج الدرج):</span>
                    <span className="font-mono font-bold text-palladian">
                      {formatCurrency(sessionTotals ? sessionTotals.cardTotal : 0)}
                    </span>
                  </div>
                  {sessionTotals &&
                    (sessionTotals.pendingCollectionsWallet > 0 ||
                      sessionTotals.pendingCollectionsInstapay > 0 ||
                      sessionTotals.cardTotal > 0) && (
                      <p className="pt-1 border-t border-oatmeal/10 text-[10px] text-oatmeal">
                        منها تحصيلات فواتير معلقة: محفظة{' '}
                        {formatCurrency(sessionTotals.pendingCollectionsWallet)} • إنستاباي{' '}
                        {formatCurrency(sessionTotals.pendingCollectionsInstapay)} • فيزا{' '}
                        {formatCurrency(sessionTotals.cardTotal)}
                      </p>
                    )}
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <Card className="p-8 text-center bg-warning-bg/60 border-warning-border">
          <Lock strokeWidth={ICON_TOKENS.strokeWidth} className="w-10 h-10 text-warning mx-auto mb-2" />
          <h3 className="text-base font-bold text-ink-strong">الدرج مقفل حاليًا</h3>
          <p className="text-xs text-ink-muted max-w-md mx-auto mt-1 mb-4">
            لا توجد جلسة درج مفتوحة حاليًا. افتح جلسة جديدة لبدء عمليات البيع واستلام النقدية اليومية.
          </p>
          {can('drawer.open_close') && (
            <Button variant="primary" size="md" onClick={openNewSessionWithCarryForward}>
              <Unlock strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 ml-1" />
              <span>فتح وردية درج جديدة</span>
            </Button>
          )}
        </Card>
      )}

      {/* سجل جلسات الدرج السابقة والمقفلة */}
      <Card>
        <CardHeader>
          <CardTitle>سجل إغلاق الدرج وحالات العجز والزيادة</CardTitle>
        </CardHeader>
        <CardContent className="p-0 overflow-x-auto">
          {drawerSessions.length === 0 ? (
            <div className="p-10 text-center text-ink-muted text-xs">
              لا توجد جلسات سابقة مسجلة.
            </div>
          ) : (
            <table className="w-full text-right text-xs sm:text-sm">
              <thead className="bg-surface-alt text-ink font-bold border-b border-line">
                <tr>
                  <th className="p-3 sm:p-4">الجلسة</th>
                  <th className="p-3 sm:p-4">وقت الفتح والإغلاق</th>
                  <th className="p-3 sm:p-4">المتوقع بالدرج</th>
                  <th className="p-3 sm:p-4">الفعلي بالعد</th>
                  <th className="p-3 sm:p-4">الفارق (عجز/زيادة)</th>
                  <th className="p-3 sm:p-4">الحالة</th>
                  <th className="p-3 sm:p-4 text-center">إجراء المالك</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-divider">
                {drawerSessions.map((session) => (
                  <tr key={session.id} className="hover:bg-surface-alt/60 transition-colors">
                    <td className="p-3 sm:p-4 font-mono font-bold text-ink-strong">
                      جلسة #{session.sessionNumber}
                    </td>
                    <td className="p-3 sm:p-4 text-ink-muted">
                      <p>{formatArabicDateTime(session.openedAt)}</p>
                      {session.closedAt && (
                        <p className="text-[10px] text-ink-muted">
                          أغلقت: {formatArabicDateTime(session.closedAt)}
                        </p>
                      )}
                    </td>
                    <td className="p-3 sm:p-4 font-mono font-bold text-ink-strong">
                      {formatCurrency(
                        session.status === 'open' && session.id === activeDrawer?.id
                          ? liveExpectedCash
                          : session.expectedCash
                      )}
                    </td>
                    <td className="p-3 sm:p-4 font-mono font-black text-danger-text dark:text-flame">
                      {session.status === 'closed' &&
                        session.actualCash !== null &&
                        session.actualCash !== undefined
                        ? formatCurrency(session.actualCash)
                        : '-'}
                    </td>
                    <td className="p-3 sm:p-4 font-mono font-black">
                      {session.status === 'closed' &&
                        session.difference !== null &&
                        session.difference !== undefined ? (
                        session.difference === 0 ? (
                          <span className="text-success">مطابق تمامًا (0.00)</span>
                        ) : session.difference < 0 ? (
                          <span className="text-danger-text">عجز: {formatCurrency(session.difference)}</span>
                        ) : (
                          <span className="text-ink-strong">زيادة: +{formatCurrency(session.difference)}</span>
                        )
                      ) : (
                        '-'
                      )}
                    </td>
                    <td className="p-3 sm:p-4">
                      {session.status === 'open' ? (
                        <Badge variant="success">مفتوحة حالياً</Badge>
                      ) : (
                        <Badge variant="default">مقفل ومحفوظ</Badge>
                      )}
                    </td>
                    <td className="p-3 sm:p-4 text-center">
                      {session.status === 'closed' && can('drawer.reopen') && (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            if (confirm('هل تريد إعادة فتح هذه الجلسة المغلقة؟')) {
                              reopenDrawerSession(session.id);
                            }
                          }}
                          className="text-xs text-warning border-warning-border hover:bg-warning-bg"
                        >
                          <RotateCcw strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5 ml-1" />
                          <span>إعادة فتح</span>
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>

      {/* نافذة تقفيل الدرج اليومي */}
      {isCloseModalOpen && activeDrawer && (
        <Dialog
          isOpen={true}
          onClose={() => setIsCloseModalOpen(false)}
          title={`تقفيل الدرج اليومي - جلسة #${activeDrawer.sessionNumber}`}
          maxWidth="md"
        >
          <form onSubmit={handleCloseDrawer} noValidate className="space-y-4">
            {drawerError && (
              <div role="alert" className="p-3 rounded-xl bg-danger-bg border border-danger-border text-danger-text text-xs font-bold">
                {drawerError}
              </div>
            )}
            <div className="bg-surface-alt p-3.5 rounded-2xl border border-line text-xs space-y-1.5">
              <div className="flex justify-between">
                <span className="text-ink-muted">الرصيد المحسوب بالدفاتر (المتوقع):</span>
                <span className="font-black text-ink-strong text-sm">
                  {formatCurrency(liveExpectedCash)}
                </span>
              </div>
              {walletBreakdown.length > 0 ? (
                walletBreakdown.map((wb) => (
                  <div
                    key={wb.walletId ?? 'unassigned'}
                    className="flex justify-between text-ink-muted"
                  >
                    <span>{wb.name} (منفصلة):</span>
                    <span>{formatCurrency(wb.total)}</span>
                  </div>
                ))
              ) : (
                <div className="flex justify-between text-ink-muted">
                  <span>المحافظ الإلكترونية (منفصلة):</span>
                  <span>{formatCurrency(0)}</span>
                </div>
              )}
              <div className="flex justify-between text-ink-muted">
                <span>إنستاباي (منفصل):</span>
                <span>{formatCurrency(sessionTotals ? sessionTotals.instapayTotal : activeDrawer.instapayTotal)}</span>
              </div>
            </div>

            <div>
              <label htmlFor="drawer-actual-cash-input" className="text-xs font-bold text-ink block mb-1">
                النقدية الفعلية الموجودة في الدرج بعد العد (ج.م) *
              </label>
              <input
                id="drawer-actual-cash-input"
                type="number"
                step="0.01"
                min="0"
                required
                value={actualCashInput}
                onChange={(e) => {
                  setActualCashInput(e.target.value);
                  setCloseVarianceConfirmed(false);
                  setDrawerError(null);
                }}
                placeholder="0.00"
                className="w-full h-12 px-3 text-lg border border-line bg-surface rounded-xl font-black text-center text-ink-strong focus:outline-none focus:border-flame focus:ring-2 focus:ring-flame/25"
              />
            </div>

            {/* إظهار الفارق لحظياً */}
            {hasActualInput && Number.isFinite(parsedActualRaw) && parsedActualRaw >= 0 && (
              <div
                className={`p-3 rounded-xl border text-xs font-bold flex items-center justify-between ${liveDifference === 0
                  ? 'bg-success-bg text-success border-success-border'
                  : liveDifference < 0
                    ? 'bg-danger-bg text-danger-text border-danger-border'
                    : 'bg-info-bg text-ink-strong border-info-border'
                  }`}
              >
                <span>نتيجة المطابقة:</span>
                <span className="font-black text-sm inline-flex items-center gap-1.5">
                  {liveDifference === 0 ? (
                    <>
                      <CheckCircle2 strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 shrink-0" />
                      <span>مطابق تمامًا بدون أي عجز أو زيادة</span>
                    </>
                  ) : liveDifference < 0 ? (
                    <>
                      <AlertTriangle strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 shrink-0" />
                      <span>عجز في النقدية: {formatCurrency(liveDifference)}</span>
                    </>
                  ) : (
                    <span>زيادة في النقدية: +{formatCurrency(liveDifference)}</span>
                  )}
                </span>
              </div>
            )}

            {drawerVarianceGate.requiresConfirmation && (
              <div className="p-3.5 rounded-xl bg-danger-bg border-2 border-danger-border space-y-2.5 text-danger-text">
                <div className="flex items-start gap-2 text-xs font-black">
                  <AlertTriangle strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    تأكيد إلزامي: يوجد {drawerVarianceGate.direction === 'overage' ? 'زيادة' : 'عجز'} بقيمة{' '}
                    {formatCurrency(drawerVarianceGate.absVariance)} يتجاوز الحد المسموح (
                    {formatCurrency(drawerVarianceGate.threshold)}).
                  </span>
                </div>
                <label className="flex items-start gap-2 text-xs font-bold cursor-pointer">
                  <input
                    id="drawer-variance-confirm"
                    type="checkbox"
                    checked={closeVarianceConfirmed}
                    onChange={(e) => setCloseVarianceConfirmed(e.target.checked)}
                    className="w-4 h-4 mt-0.5 accent-danger cursor-pointer shrink-0"
                  />
                  <span>
                    أؤكد مراجعة النقدية المعدودة يدوياً وأتحمل مسؤولية اعتماد هذا الفارق مع توثيق السبب أدناه.
                  </span>
                </label>
              </div>
            )}

            <div>
              <label htmlFor="drawer-closing-notes-input" className="text-xs font-bold text-ink block mb-1">
                {drawerVarianceGate.requiresConfirmation
                  ? 'سبب الفارق وملاحظات التقفيل (إلزامي) *'
                  : 'ملاحظات التقفيل'}
              </label>
              <input
                id="drawer-closing-notes-input"
                type="text"
                value={closingNotes}
                onChange={(e) => setClosingNotes(e.target.value)}
                placeholder="ملاحظات حول سبب العجز أو الزيادة إن وجدت"
                className="w-full h-10 px-3 text-xs border border-line bg-surface text-ink-strong placeholder:text-ink-muted rounded-xl focus:outline-none focus:border-flame"
              />
            </div>

            <Button type="submit" size="xl" variant="danger" saveState={drawerSaveState} savedText="تم الإغلاق" className="w-full font-bold">
              <Lock strokeWidth={ICON_TOKENS.strokeWidth} className="w-5 h-5 ml-2" />
              <span>تأكيد الإغلاق وقفل الدرج</span>
            </Button>
          </form>
        </Dialog>
      )}

      {/* نافذة فتح جلسة درج جديدة */}
      {isOpenNewModalOpen && (
        <Dialog
          isOpen={true}
          onClose={() => setIsOpenNewModalOpen(false)}
          title="فتح جلسة درج جديدة"
          maxWidth="sm"
        >
          <form onSubmit={handleOpenNewDrawer} noValidate className="space-y-4">
            {drawerError && (
              <div role="alert" className="p-3 rounded-xl bg-danger-bg border border-danger-border text-danger-text text-xs font-bold">
                {drawerError}
              </div>
            )}
            <div>
              <label htmlFor="drawer-opening-cash-input" className="text-xs font-bold text-ink block mb-1">
                رصيد الدرج الافتتاحي (الفكة / النقدية المودعة في الدرج) *
              </label>
              <input
                id="drawer-opening-cash-input"
                type="number"
                step="0.01"
                min="0"
                required
                value={openingCashInput}
                onChange={(e) => {
                  setOpeningCashInput(e.target.value);
                  setDrawerError(null);
                }}
                placeholder="500"
                className="w-full h-11 px-3 text-base border border-line bg-surface text-ink-strong rounded-xl font-bold text-center focus:outline-none focus:border-flame"
              />
            </div>

            <Button type="submit" size="lg" variant="primary" saveState={drawerSaveState} savedText="تم الفتح" className="w-full font-bold">
              فتح الوردية الآن
            </Button>
          </form>
        </Dialog>
      )}
    </div>
  );
}
