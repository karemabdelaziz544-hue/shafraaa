'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  CalendarRange,
  CalendarCheck,
  Calendar,
  AlertTriangle,
  Lock,
  Unlock,
  Printer,
  CheckCircle2,
  Package,
  Truck,
  Users,
  ShieldAlert,
  ArrowLeft,
  Wallet,
  X,
} from 'lucide-react';
import { useShop } from '@/lib/store/shop-store';
import {
  computeMonthlyClosePreview,
  computeMonthlySalaryRunDraft,
  getLastDayOfMonth,
  round2,
} from '@/lib/closing';
import { formatMonthArabic, getCurrentMonthKey } from '@/lib/payroll';
import { formatArabicDateTime, formatCurrency, formatNumber, formatPercent } from '@/lib/formatters';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button, type SaveButtonState } from '@/components/ui/button';
import { FormReportSkeleton } from '@/components/ui/skeleton';
import { ICON_TOKENS } from '@/lib/design-tokens';

export default function MonthlyClosePage() {
  const {
    products,
    suppliers,
    employees,
    employeeTransactions,
    salesInvoices,
    salesReturns,
    onlineOrders,
    purchaseInvoices,
    stockMovements,
    expenses,
    expenseCategories,
    dailyCloses,
    monthlyCloses,
    monthlySalaryRuns,
    closeMonth,
    reopenClosedMonth,
    approveMonthlySalaryRun,
    userRole,
    can,
    isInitialLoading,
    shopTimezone,
  } = useShop();

  const canManage = can('closing.manage');
  const isOwner = userRole === 'admin';
  const [selectedMonth, setSelectedMonth] = useState<string>(() => getCurrentMonthKey(shopTimezone));
  const [monthNote, setMonthNote] = useState('');
  const [saveState, setSaveState] = useState<SaveButtonState>('idle');
  const [salarySaveState, setSalarySaveState] = useState<SaveButtonState>('idle');
  const [salaryApprovalStatus, setSalaryApprovalStatus] = useState<'idle' | 'failed'>('idle');
  const [salaryEdits, setSalaryEdits] = useState<Record<string, { approvedNet: string; note: string }>>({});
  const [salaryFormError, setSalaryFormError] = useState<string | null>(null);
  const [showReopenModal, setShowReopenModal] = useState(false);
  const [reopenReason, setReopenReason] = useState('');
  const [reopenSaveState, setReopenSaveState] = useState<SaveButtonState>('idle');
  const lockRef = useRef(false);
  const salaryLockRef = useRef(false);

  const selectedMonthLabel = useMemo(() => formatMonthArabic(selectedMonth), [selectedMonth]);
  const lastDayOfSelectedMonth = useMemo(() => getLastDayOfMonth(selectedMonth), [selectedMonth]);

  const existingClose = useMemo(
    () => monthlyCloses.find((m) => m.monthKey === selectedMonth && m.status === 'closed') || null,
    [monthlyCloses, selectedMonth]
  );

  const reopenedRecord = useMemo(
    () => monthlyCloses.find((m) => m.monthKey === selectedMonth && m.status === 'reopened') || null,
    [monthlyCloses, selectedMonth]
  );

  const existingSalaryRun = useMemo(
    () => monthlySalaryRuns.find((r) => r.monthKey === selectedMonth) || null,
    [monthlySalaryRuns, selectedMonth]
  );

  const salaryDraft = useMemo(
    () =>
      computeMonthlySalaryRunDraft({
        monthKey: selectedMonth,
        employees,
        employeeTransactions,
        existingRun: existingSalaryRun,
      }),
    [selectedMonth, employees, employeeTransactions, existingSalaryRun]
  );

  useEffect(() => {
    const next: Record<string, { approvedNet: string; note: string }> = {};
    for (const row of salaryDraft.rows) {
      next[row.employeeId] = {
        approvedNet: String(row.approvedNet),
        note: row.note || '',
      };
    }
    setSalaryEdits(next);
    setSalaryFormError(null);
    setSalaryApprovalStatus('idle');
  }, [salaryDraft]);

  const liveSalaryTotals = useMemo(() => {
    let totalApproved = 0;
    let missingNoteCount = 0;
    let invalidAmountCount = 0;
    for (const row of salaryDraft.rows) {
      const defaultApproved = round2(Math.max(0, row.computedNet));
      const edit = salaryEdits[row.employeeId];
      const rawVal = edit ? Number(edit.approvedNet) : row.approvedNet;
      const cleanVal = Number.isFinite(rawVal) ? round2(rawVal) : NaN;
      const note = (edit ? edit.note : row.note || '').trim();
      if (!Number.isFinite(cleanVal) || cleanVal < 0) {
        invalidAmountCount += 1;
      } else {
        totalApproved = round2(totalApproved + cleanVal);
        if (cleanVal !== defaultApproved && note.length < 2) {
          missingNoteCount += 1;
        }
      }
    }
    return { totalApproved, missingNoteCount, invalidAmountCount };
  }, [salaryDraft.rows, salaryEdits]);

  const livePreview = useMemo(
    () =>
      computeMonthlyClosePreview({
        monthKey: selectedMonth,
        timeZone: shopTimezone,
        dailyCloses,
        products,
        salesInvoices,
        salesReturns,
        onlineOrders,
        purchaseInvoices,
        stockMovements,
        expenses,
        expenseCategories,
        suppliers,
        employees,
        employeeTransactions,
        salaryRuns: monthlySalaryRuns,
      }),
    [
      selectedMonth,
      shopTimezone,
      dailyCloses,
      products,
      salesInvoices,
      salesReturns,
      onlineOrders,
      purchaseInvoices,
      stockMovements,
      expenses,
      expenseCategories,
      suppliers,
      employees,
      employeeTransactions,
      monthlySalaryRuns,
    ]
  );

  if (isInitialLoading) {
    return <FormReportSkeleton />;
  }

  const display = existingClose || livePreview;
  const carryForward = existingClose ? existingClose.carryForward : livePreview.carryForward;
  const warnings = existingClose ? existingClose.warnings : livePreview.warnings;
  const fixedBreakdown: Array<{ category: string; amount: number }> =
    (existingClose?.snapshotJson?.fixedBreakdown as Array<{ category: string; amount: number }> | undefined) ||
    livePreview.fixedBreakdown;
  const isMonthClosed = Boolean(existingClose);

  const handleApproveSalaryRun = async () => {
    if (salaryLockRef.current || !canManage || isMonthClosed) return;
    setSalaryFormError(null);
    setSalaryApprovalStatus('idle');

    const payloadItems: Array<{ employeeId: string; approvedNet: number; note: string }> = [];
    for (const row of salaryDraft.rows) {
      const defaultApproved = round2(Math.max(0, row.computedNet));
      const edit = salaryEdits[row.employeeId];
      const parsed = Number(edit ? edit.approvedNet : row.approvedNet);
      const cleanNet = Number.isFinite(parsed) ? round2(parsed) : NaN;
      const note = (edit ? edit.note : row.note || '').trim();

      if (!Number.isFinite(cleanNet) || cleanNet < 0) {
        setSalaryApprovalStatus('failed');
        setSalaryFormError(`صافي راتب الموظف "${row.employeeName}" غير صالح ولا يمكن أن يكون سالباً.`);
        return;
      }
      if (cleanNet !== defaultApproved && note.length < 2) {
        setSalaryApprovalStatus('failed');
        setSalaryFormError(
          `يجب إدخال ملاحظة توضح سبب تعديل صافي راتب الموظف "${row.employeeName}" قبل الاعتماد.`
        );
        return;
      }
      payloadItems.push({ employeeId: row.employeeId, approvedNet: cleanNet, note });
    }

    salaryLockRef.current = true;
    setSalarySaveState('saving');
    const res = await approveMonthlySalaryRun({
      monthKey: selectedMonth,
      items: payloadItems,
    });
    if (!res.ok) {
      setSalaryApprovalStatus('failed');
      setSalaryFormError(res.error || 'تعذر اعتماد مسير المرتبات في قاعدة البيانات.');
      setSalarySaveState('idle');
      salaryLockRef.current = false;
      return;
    }
    setSalaryApprovalStatus('idle');
    setSalaryFormError(null);
    setSalarySaveState('saved');
    setTimeout(() => {
      setSalarySaveState('idle');
      salaryLockRef.current = false;
    }, 500);
  };

  const handleReopenMonth = async () => {
    if (!isOwner || !existingClose) return;
    if (reopenReason.trim().length < 3) return;
    setReopenSaveState('saving');
    const res = await reopenClosedMonth({
      monthKey: selectedMonth,
      reason: reopenReason.trim(),
    });
    if (!res.ok) {
      setReopenSaveState('idle');
      return;
    }
    setReopenSaveState('saved');
    setTimeout(() => {
      setReopenSaveState('idle');
      setShowReopenModal(false);
      setReopenReason('');
    }, 400);
  };

  const handleCloseMonth = async () => {
    if (lockRef.current || !canManage || existingClose || !livePreview.canClose) return;
    if (
      typeof window !== 'undefined' &&
      !window.confirm(
        `هل أنت متأكد من اعتماد الإقفال الشهري لشهر ${selectedMonthLabel} (${selectedMonth})؟ لن يمكن تعديل أي قيود بتاريخ هذا الشهر بعدها.`
      )
    ) {
      return;
    }
    lockRef.current = true;
    setSaveState('saving');
    const res = await closeMonth({ monthKey: selectedMonth, note: monthNote });
    if (!res.ok) {
      setSaveState('idle');
      lockRef.current = false;
      return;
    }
    setSaveState('saved');
    setTimeout(() => {
      setSaveState('idle');
      lockRef.current = false;
      setMonthNote('');
    }, 450);
  };

  return (
    <div className="space-y-6">
      {/* رأس الصفحة واختيار الشهر */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-line">
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-ink-strong flex items-center gap-2">
            <CalendarRange strokeWidth={ICON_TOKENS.strokeWidth} className="w-6 h-6 text-primary" />
            <span>الإقفال الشهري وقائمة الدخل — {selectedMonthLabel}</span>
          </h1>
          <p className="text-xs text-ink-muted mt-0.5">
            قائمة دخل شهرية بمتوسط تكلفة الشراء المرجح + فحص الأيام المفتوحة + ترحيل الأرصدة تلقائياً للشهر الجديد
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex items-center gap-2 bg-surface px-3 h-10 rounded-control border border-line">
            <Calendar strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-primary" />
            <input
              type="month"
              aria-label="اختيار شهر الإقفال"
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
              className="text-xs sm:text-sm font-bold bg-transparent text-ink-strong focus:outline-none"
            />
          </div>

          <Link href="/closing/daily">
            <Button variant="outline" size="sm">
              <CalendarCheck strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 ml-1" />
              <span>الإقفال اليومي</span>
            </Button>
          </Link>

          <Link href={`/closing/monthly/print?month=${encodeURIComponent(selectedMonth)}`}>
            <Button variant="primary" size="sm">
              <Printer strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 ml-1" />
              <span>التقرير الشهري للطباعة</span>
            </Button>
          </Link>
        </div>
      </div>

      {/* حالة الإقفال الشهري */}
      {existingClose && (
        <div className="p-4 rounded-card bg-success-bg border border-success-border flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <div className="flex items-start gap-2.5">
            <Lock strokeWidth={ICON_TOKENS.strokeWidth} className="w-5 h-5 text-success shrink-0 mt-0.5" />
            <div>
              <p className="font-black text-success text-sm">
                شهر {selectedMonthLabel} ({selectedMonth}) مقفل رسمياً
              </p>
              <p className="text-ink mt-0.5">
                تم اعتماد اللقطة النهائية في {formatArabicDateTime(existingClose.closedAt)} بواسطة{' '}
                {existingClose.closedByName || 'الإدارة'}. مسير المرتبات وكافة القيود في هذا الشهر للقراءة فقط.
              </p>
            </div>
          </div>
          {isOwner && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setShowReopenModal(true)}
              className="shrink-0"
            >
              <Unlock strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 ml-1" />
              <span>إعادة فتح الشهر (للمالك)</span>
            </Button>
          )}
        </div>
      )}

      {!existingClose && reopenedRecord && (
        <div className="p-3.5 rounded-card bg-warning-bg border border-warning-border flex items-start gap-2.5 text-xs">
          <Unlock strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-warning shrink-0 mt-0.5" />
          <div>
            <p className="font-black text-warning">
              تمت إعادة فتح شهر {selectedMonthLabel} للتعديل
            </p>
            <p className="text-ink mt-0.5">
              بواسطة {reopenedRecord.reopenedByName || 'المالك'}
              {reopenedRecord.reopenReason ? ` — السبب: ${reopenedRecord.reopenReason}` : ''}. يمكنك الآن تعديل مسير المرتبات وإعادة اعتماد الإقفال الشهري.
            </p>
          </div>
        </div>
      )}

      {/* تحذيرات ما قبل الإقفال الشهري (الأيام المفتوحة + الإيجار + المرتبات + أصناف بلا تكلفة + مصروفات بلا تصنيف) */}
      {!existingClose && warnings.length > 0 && (
        <Card className="border-warning-border">
          <CardHeader className="bg-warning-bg/60">
            <CardTitle className="flex items-center gap-2 text-warning">
              <AlertTriangle strokeWidth={ICON_TOKENS.strokeWidth} className="w-5 h-5" />
              <span>تحذيرات وفحوصات ما قبل الإقفال الشهري ({warnings.length})</span>
            </CardTitle>
            {!livePreview.canClose && (
              <Badge variant="danger">الإقفال متوقف حتى إقفال الأيام المفتوحة</Badge>
            )}
          </CardHeader>
          <CardContent className="space-y-3">
            {warnings.map((w) => {
              const isBlocking = w.severity === 'blocking';
              return (
                <div
                  key={w.code}
                  className={`p-3.5 rounded-control border text-xs space-y-2 ${
                    isBlocking
                      ? 'bg-danger-bg border-danger-border text-danger-text'
                      : 'bg-warning-bg border-warning-border text-warning'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2">
                      {isBlocking ? (
                        <ShieldAlert strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 shrink-0 mt-0.5" />
                      ) : (
                        <AlertTriangle strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 shrink-0 mt-0.5" />
                      )}
                      <div>
                        <p className="font-black text-sm">{w.title}</p>
                        <p className="text-ink mt-0.5">{w.detail}</p>
                      </div>
                    </div>
                    <Badge variant={isBlocking ? 'danger' : 'warning'}>
                      {isBlocking ? 'مانع للإقفال' : 'تحذير للمراجعة'}
                    </Badge>
                  </div>

                  {w.items && w.items.length > 0 && (
                    <div className="flex items-center gap-1.5 flex-wrap pt-1">
                      {w.code === 'open_days'
                        ? w.items.map((day) => (
                            <Link
                              key={day}
                              href={`/closing/daily?date=${day}`}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-pill bg-surface border border-danger-border text-danger-text font-mono font-bold text-[11px] hover:bg-danger-bg"
                            >
                              <span>{day}</span>
                              <ArrowLeft strokeWidth={ICON_TOKENS.strokeWidth} className="w-3 h-3" />
                            </Link>
                          ))
                        : w.items.map((item, idx) => (
                            <span
                              key={`${item}-${idx}`}
                              className="px-2.5 py-1 rounded-pill bg-surface border border-line text-ink-strong font-semibold text-[11px]"
                            >
                              {item}
                            </span>
                          ))}
                    </div>
                  )}
                </div>
              );
            })}
          </CardContent>
        </Card>
      )}

      {/* مسير مرتبات الشهر (يُحسب من شاشة الموظفين ويرحّل قيد «مرتبات» ثابت واحد فقط) */}
      <Card>
        <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Wallet strokeWidth={ICON_TOKENS.strokeWidth} className="w-5 h-5 text-primary" />
              <span>مسير مرتبات الشهر — {selectedMonthLabel}</span>
            </CardTitle>
            <p className="text-xs text-ink-muted mt-0.5">
              يظهر كل موظف دون استبعاد (الراتب − السلف − المدفوع مسبقاً). الاعتماد يرحّل قيد مصروف غير نقدي واحد فقط بتاريخ{' '}
              <span className="font-mono font-bold text-ink">{lastDayOfSelectedMonth}</span> بالمتبقي المستحق (لا يؤثر على درج النقدية اليومي)، وتظهر تكلفة المرتبات الكاملة مرة واحدة في قائمة الدخل.
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {isMonthClosed ? (
              <Badge variant="success">
                <Lock strokeWidth={ICON_TOKENS.strokeWidth} className="w-3 h-3 ml-1" />
                <span>للقراءة فقط — الشهر مقفل</span>
              </Badge>
            ) : salaryApprovalStatus === 'failed' ? (
              <Badge variant="danger">
                <ShieldAlert strokeWidth={ICON_TOKENS.strokeWidth} className="w-3 h-3 ml-1" />
                <span>فشل الاعتماد — لم يُحفَظ</span>
              </Badge>
            ) : salaryDraft.status === 'approved' ? (
              <Badge variant="success">
                <CheckCircle2 strokeWidth={ICON_TOKENS.strokeWidth} className="w-3 h-3 ml-1" />
                <span>معتمد ({formatCurrency(existingSalaryRun?.totalNetPayable ?? salaryDraft.totalApprovedNet)})</span>
              </Badge>
            ) : (
              <Badge variant="warning">
                <AlertTriangle strokeWidth={ICON_TOKENS.strokeWidth} className="w-3 h-3 ml-1" />
                <span>قيد الانتظار — لم يُعتمد بعد</span>
              </Badge>
            )}
          </div>
        </CardHeader>

        <CardContent className="p-0">
          {salaryDraft.rows.length === 0 ? (
            <div className="p-6 text-center text-xs text-ink-muted">
              لا يوجد موظفون نشطون مسجلون لهذا الشهر. يمكنك إضافة الموظفين من شاشة الموظفين.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-right text-xs">
                <thead className="bg-surface-alt text-ink font-bold border-b border-line">
                  <tr>
                    <th className="p-3">الموظف</th>
                    <th className="p-3 text-center">الراتب الشهري</th>
                    <th className="p-3 text-center">سلف الشهر</th>
                    <th className="p-3 text-center">مدفوع مسبقاً</th>
                    <th className="p-3 text-center">المتبقي المحسوب</th>
                    <th className="p-3 text-center">المتبقي للاعتماد</th>
                    <th className="p-3">ملاحظة (إلزامية عند التعديل)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-divider">
                  {salaryDraft.rows.map((row) => {
                    const edit = salaryEdits[row.employeeId] || {
                      approvedNet: String(row.approvedNet),
                      note: row.note || '',
                    };
                    const defaultApproved = round2(Math.max(0, row.computedNet));
                    const parsedNet = Number(edit.approvedNet);
                    const isOverridden =
                      Number.isFinite(parsedNet) && round2(parsedNet) !== defaultApproved;
                    const needsNote = isOverridden && edit.note.trim().length < 2;
                    const isSettled = row.settlementStatus === 'settled';
                    const isOverpaid = row.settlementStatus === 'overpaid';
                    const isPartial = row.settlementStatus === 'payable' && row.alreadyPaidAmount > 0;

                    return (
                      <tr
                        key={row.employeeId}
                        className={
                          isSettled || isOverpaid
                            ? 'bg-surface-alt/50'
                            : 'hover:bg-surface-alt/40'
                        }
                      >
                        <td className="p-3">
                          <div className="font-bold text-ink-strong flex items-center gap-1.5 flex-wrap">
                            <span>{row.employeeName}</span>
                            {isSettled && <Badge variant="success">مسوّى</Badge>}
                            {isOverpaid && <Badge variant="danger">مدفوع بالزيادة</Badge>}
                            {isPartial && <Badge variant="info">مدفوع جزئياً</Badge>}
                            {row.joinedMidMonth && (
                              <Badge variant="warning">التحق منتصف الشهر ({row.startDate})</Badge>
                            )}
                          </div>
                          {row.roleTitle && (
                            <span className="text-[11px] text-ink-muted block mt-0.5">
                              {row.roleTitle}
                            </span>
                          )}
                        </td>

                        <td className="p-3 text-center font-mono font-semibold text-ink-strong whitespace-nowrap">
                          {formatCurrency(row.monthlySalary)}
                        </td>

                        <td className="p-3 text-center font-mono font-semibold text-warning whitespace-nowrap">
                          {row.advancesAmount > 0 ? `-${formatCurrency(row.advancesAmount)}` : '—'}
                        </td>

                        <td className="p-3 text-center font-mono font-semibold text-info whitespace-nowrap">
                          {row.alreadyPaidAmount > 0 ? `-${formatCurrency(row.alreadyPaidAmount)}` : '—'}
                        </td>

                        <td className="p-3 text-center font-mono font-bold whitespace-nowrap">
                          {isSettled ? (
                            <span className="text-success">0.00 ج.م (مسوّى)</span>
                          ) : isOverpaid ? (
                            <span className="text-danger-text">
                              {formatCurrency(row.computedNet)} (زيادة)
                            </span>
                          ) : (
                            <span className="text-ink-strong">{formatCurrency(row.computedNet)}</span>
                          )}
                        </td>

                        <td className="p-3 text-center">
                          <input
                            type="number"
                            min={0}
                            step="0.01"
                            aria-label={`صافي المتبقي للموظف ${row.employeeName}`}
                            disabled={isMonthClosed || !canManage}
                            value={edit.approvedNet}
                            onChange={(e) =>
                              setSalaryEdits((prev) => ({
                                ...prev,
                                [row.employeeId]: {
                                  ...edit,
                                  approvedNet: e.target.value,
                                },
                              }))
                            }
                            className={`w-28 h-9 px-2.5 text-center font-mono font-bold rounded-control border bg-surface text-ink-strong focus:outline-none focus:border-primary disabled:opacity-60 disabled:bg-surface-alt ${
                              isOverridden ? 'border-warning-border' : 'border-line'
                            }`}
                          />
                        </td>

                        <td className="p-3 min-w-[210px]">
                          <div className="space-y-1">
                            <input
                              type="text"
                              aria-label={`ملاحظة راتب ${row.employeeName}`}
                              disabled={isMonthClosed || !canManage}
                              value={edit.note}
                              onChange={(e) =>
                                setSalaryEdits((prev) => ({
                                  ...prev,
                                  [row.employeeId]: {
                                    ...edit,
                                    note: e.target.value,
                                  },
                                }))
                              }
                              placeholder={
                                isOverridden
                                  ? 'أدخل سبب تعديل الصافي (إلزامي)...'
                                  : isSettled
                                  ? 'مسوّى بالكامل'
                                  : isOverpaid
                                  ? 'مدفوع بالزيادة عن الراتب'
                                  : 'ملاحظة اختيارية (مثال: عمل نصف شهر)...'
                              }
                              className={`w-full h-9 px-2.5 text-xs rounded-control border bg-surface text-ink-strong focus:outline-none focus:border-primary disabled:opacity-60 disabled:bg-surface-alt ${
                                needsNote ? 'border-danger-border bg-danger-bg/40' : 'border-line'
                              }`}
                            />
                            {needsNote && (
                              <span className="text-[11px] font-bold text-danger-text block">
                                الملاحظة إلزامية عند تعديل الصافي عن القيمة المحسوبة
                              </span>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot className="bg-surface-alt border-t-2 border-line font-black text-ink-strong">
                  <tr>
                    <td className="p-3">
                      الإجمالي ({salaryDraft.includedCount} موظف
                      {salaryDraft.alreadyPaidCount > 0
                        ? ` — منهم ${salaryDraft.alreadyPaidCount} مسوّى/مدفوع بالزيادة`
                        : ''}
                      )
                    </td>
                    <td className="p-3 text-center font-mono whitespace-nowrap">
                      {formatCurrency(salaryDraft.totalGrossSalary)}
                    </td>
                    <td className="p-3 text-center font-mono text-warning whitespace-nowrap">
                      {salaryDraft.totalAdvances > 0
                        ? `-${formatCurrency(salaryDraft.totalAdvances)}`
                        : '0.00 ج.م'}
                    </td>
                    <td className="p-3 text-center font-mono text-info whitespace-nowrap">
                      {salaryDraft.totalAlreadyPaid > 0
                        ? `-${formatCurrency(salaryDraft.totalAlreadyPaid)}`
                        : '0.00 ج.م'}
                    </td>
                    <td className="p-3 text-center font-mono whitespace-nowrap">
                      {formatCurrency(salaryDraft.totalComputedNet)}
                    </td>
                    <td className="p-3 text-center font-mono text-base text-primary whitespace-nowrap">
                      {formatCurrency(liveSalaryTotals.totalApproved)}
                    </td>
                    <td className="p-3 text-[11px] font-semibold text-ink-muted">
                      قيد الاعتماد غير نقدي (لا يخصم من درج اليوم)
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}

          {/* شريط اعتماد المسير مع عرض فوري وواضح للخطأ بجوار الزر عند فشل الحفظ */}
          <div className="p-4 border-t border-line bg-surface-alt/40 space-y-3">
            {salaryApprovalStatus === 'failed' && salaryFormError && (
              <div
                role="alert"
                className="p-3.5 rounded-control bg-danger-bg border border-danger-border text-danger-text text-xs flex items-start gap-2.5"
              >
                <ShieldAlert strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 shrink-0 mt-0.5" />
                <div className="space-y-0.5 min-w-0">
                  <p className="font-black">فشل اعتماد مسير مرتبات الشهر — لم يتم حفظ الاعتماد</p>
                  <p className="break-words">{salaryFormError}</p>
                </div>
              </div>
            )}

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="text-xs space-y-1">
                {existingSalaryRun?.status === 'approved' ? (
                  <p className="text-ink-muted">
                    آخر اعتماد في{' '}
                    <span className="font-bold text-ink">
                      {existingSalaryRun.approvedAt
                        ? formatArabicDateTime(existingSalaryRun.approvedAt)
                        : selectedMonth}
                    </span>{' '}
                    بواسطة{' '}
                    <span className="font-bold text-ink">
                      {existingSalaryRun.approvedByName || 'الإدارة'}
                    </span>
                    . إعادة الاعتماد بعد أي تعديل تحدّث نفس قيد مصروف «مرتبات» دون تكرار.
                  </p>
                ) : (
                  <p className="text-warning font-semibold">
                    قبل الاعتماد يظل تحذير «لم يتم اعتماد مرتبات هذا الشهر» ظاهراً ولا يدخل المسير في التكاليف الثابتة.
                  </p>
                )}
              </div>

              {canManage && !isMonthClosed && (
                <Button
                  type="button"
                  variant={salaryApprovalStatus === 'failed' ? 'danger' : 'primary'}
                  size="md"
                  saveState={salarySaveState}
                  disabled={
                    salaryDraft.rows.length === 0 ||
                    liveSalaryTotals.missingNoteCount > 0 ||
                    liveSalaryTotals.invalidAmountCount > 0
                  }
                  onClick={() => void handleApproveSalaryRun()}
                  className="shrink-0 font-bold"
                >
                  <CheckCircle2 strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 ml-1" />
                  <span>
                    {salaryApprovalStatus === 'failed'
                      ? 'إعادة محاولة اعتماد المرتبات'
                      : salaryDraft.status === 'approved'
                      ? 'تحديث اعتماد مرتبات الشهر'
                      : 'اعتماد مرتبات الشهر'}
                  </span>
                </Button>
              )}
            </div>
          </div>
        </CardContent>
      </Card>

      {/* سلم قائمة الدخل بالعربية (Exact Arabic Ladder) + لوحة الاعتماد والترحيل التلقائي */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <Card className="lg:col-span-2">
          <CardHeader>
            <div>
              <CardTitle>قائمة الدخل الشهرية — {selectedMonthLabel}</CardTitle>
              <p className="text-xs text-ink-muted mt-0.5">
                التكلفة محسوبة بمتوسط الشراء المرجح حتى تاريخ البيع، مع إفراد الهوالك بالتكلفة في سطر مستقل
              </p>
            </div>
            <Badge variant={display.netProfit >= 0 ? 'success' : 'danger'}>
              هامش صافي الربح: {formatPercent(display.netProfitMarginPct)}
            </Badge>
          </CardHeader>
          <CardContent className="p-0">
            <div className="divide-y divide-divider text-sm">
              <div className="px-5 py-3.5 flex items-center justify-between">
                <span className="font-bold text-ink-strong">إجمالي المبيعات</span>
                <span className="font-mono font-black text-ink-strong">{formatCurrency(display.grossSales)}</span>
              </div>

              <div className="px-5 py-3 flex items-center justify-between text-danger-text">
                <span className="font-semibold">ناقص المرتجعات والخصومات</span>
                <span className="font-mono font-bold">-{formatCurrency(display.returnsAndDiscounts)}</span>
              </div>

              <div className="px-5 py-3.5 bg-surface-alt flex items-center justify-between">
                <span className="font-black text-ink-strong">= صافي الإيراد</span>
                <span className="font-mono font-black text-base text-ink-strong">{formatCurrency(display.netRevenue)}</span>
              </div>

              <div className="px-5 py-3 flex items-center justify-between gap-2">
                <div>
                  <span className="font-semibold text-danger-text block">ناقص تكلفة البضاعة المبيعة</span>
                  {display.unknownCostProductsCount > 0 && (
                    <span className="text-[11px] text-warning font-bold">
                      تنبيه: {display.unknownCostProductsCount} صنف ({formatNumber(display.unknownCostUnitsCount)} وحدة مباعة) بتكلفة غير معروفة — لم تُخمَّن
                    </span>
                  )}
                </div>
                <span className="font-mono font-bold text-danger-text whitespace-nowrap">
                  -{formatCurrency(display.cogs)}
                </span>
              </div>

              <div className="px-5 py-3.5 bg-surface-alt flex items-center justify-between">
                <span className="font-black text-ink-strong">= الربح الإجمالي</span>
                <span className="font-mono font-black text-base text-ink-strong">{formatCurrency(display.grossProfit)}</span>
              </div>

              <div className="px-5 py-3 flex items-center justify-between text-warning">
                <span className="font-semibold">ناقص التكاليف المتغيرة</span>
                <span className="font-mono font-bold">-{formatCurrency(display.variableCosts)}</span>
              </div>

              <div className="px-5 py-3 flex items-center justify-between text-danger-text">
                <div>
                  <span className="font-semibold block">ناقص خسائر الهوالك بالتكلفة</span>
                  <span className="text-[11px] text-ink-muted">من سجل حركات المخزون (سطر مستقل)</span>
                </div>
                <span className="font-mono font-bold whitespace-nowrap">
                  -{formatCurrency(display.damagesLossAtCost)}
                </span>
              </div>

              <div className="px-5 py-3.5 bg-surface-alt flex items-center justify-between">
                <span className="font-black text-ink-strong">= هامش المساهمة</span>
                <span className="font-mono font-black text-base text-ink-strong">{formatCurrency(display.contributionMargin)}</span>
              </div>

              <div className="px-5 py-3 flex items-start justify-between gap-3 text-danger-text">
                <div className="space-y-1.5">
                  <span className="font-semibold block">ناقص التكاليف الثابتة</span>
                  {fixedBreakdown.length > 0 && (
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {fixedBreakdown.map((item) => (
                        <span
                          key={item.category}
                          className="px-2 py-0.5 rounded-pill bg-surface-alt border border-line text-[11px] font-semibold text-ink"
                        >
                          {item.category}: <span className="font-mono font-bold text-ink-strong">{formatCurrency(item.amount)}</span>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                <span className="font-mono font-bold whitespace-nowrap">-{formatCurrency(display.fixedCosts)}</span>
              </div>

              <div className="px-5 py-4 bg-gradient-to-l from-abyssal to-fantastic text-palladian flex items-center justify-between">
                <div>
                  <span className="font-black text-base block">= صافي الربح</span>
                  <span className="text-xs text-oatmeal">
                    نسبة صافي الربح من صافي الإيراد: <strong className="font-mono text-flame">{formatPercent(display.netProfitMarginPct)}</strong>
                  </span>
                </div>
                <span
                  className={`font-mono font-black text-2xl ${
                    display.netProfit >= 0 ? 'text-flame' : 'text-danger-text'
                  }`}
                >
                  {formatCurrency(display.netProfit)}
                </span>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* عمود الاعتماد والأرصدة المرحلة تلقائياً */}
        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>اعتماد الإقفال الشهري</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 text-xs">
              <div className="p-3 rounded-control bg-surface-alt border border-line space-y-1.5">
                <div className="flex justify-between">
                  <span className="text-ink-muted">الأيام المقفلة:</span>
                  <span className="font-mono font-bold text-success">
                    {livePreview.closedDaysCount} / {livePreview.totalTrackedDays}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-ink-muted">الأيام المفتوحة:</span>
                  <span
                    className={`font-mono font-bold ${
                      livePreview.openDays.length > 0 ? 'text-danger-text' : 'text-success'
                    }`}
                  >
                    {livePreview.openDays.length} يوم
                  </span>
                </div>
              </div>

              {!existingClose && (
                <>
                  <div>
                    <label className="font-bold text-ink block mb-1">ملاحظات الإقفال الشهري</label>
                    <textarea
                      rows={3}
                      value={monthNote}
                      onChange={(e) => setMonthNote(e.target.value)}
                      placeholder="ملخص أداء الشهر أو ملاحظات إدارية..."
                      className="w-full p-3 text-xs border border-line bg-surface text-ink-strong rounded-control focus:outline-none focus:border-primary"
                    />
                  </div>

                  {canManage && (
                    <Button
                      type="button"
                      variant="primary"
                      size="lg"
                      saveState={saveState}
                      disabled={!livePreview.canClose}
                      onClick={() => void handleCloseMonth()}
                      className="w-full font-bold"
                    >
                      <Lock strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 ml-1" />
                      <span>
                        {livePreview.canClose
                          ? `اعتماد وإقفال شهر ${selectedMonthLabel}`
                          : `موقوف — أغلق ${livePreview.openDays.length} يوم مفتوح أولاً`}
                      </span>
                    </Button>
                  )}
                </>
              )}
            </CardContent>
          </Card>

          {/* الأرصدة المرحلة تلقائياً للشهر الجديد */}
          <Card>
            <CardHeader>
              <CardTitle className="text-sm">الأرصدة المرحّلة تلقائياً للشهر الجديد</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-xs">
              <p className="text-ink-muted leading-relaxed">
                لا يحتاج الشهر الجديد لأي إجراء افتتاح؛ تُرحَّل الأرصدة التالية تلقائياً وبشكل مستمر:
              </p>
              <div className="p-2.5 rounded-control bg-surface-alt border border-line flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-ink font-semibold">
                  <Package strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-primary" />
                  المخزون ({formatNumber(carryForward.stockTotalUnits)} قطعة)
                </span>
                <span className="font-mono font-bold text-ink-strong">
                  {formatCurrency(carryForward.stockKnownCostValue)}
                </span>
              </div>
              <div className="p-2.5 rounded-control bg-surface-alt border border-line flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-ink font-semibold">
                  <Truck strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-info" />
                  أرصدة الموردين المستحقة
                </span>
                <span className="font-mono font-bold text-ink-strong">
                  {formatCurrency(carryForward.suppliersOwedTotal)}
                </span>
              </div>
              <div className="p-2.5 rounded-control bg-surface-alt border border-line flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-ink font-semibold">
                  <Users strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-warning" />
                  أرصدة سلف الموظفين
                </span>
                <span className="font-mono font-bold text-ink-strong">
                  {formatCurrency(carryForward.employeeAdvancesBalance)}
                </span>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>

      {/* سجل الإقفالات الشهرية السابقة */}
      <Card>
        <CardHeader>
          <CardTitle>سجل الأشهر المقفلة ({monthlyCloses.length})</CardTitle>
        </CardHeader>
        <CardContent className="p-0 overflow-x-auto">
          {monthlyCloses.length === 0 ? (
            <div className="p-8 text-center text-xs text-ink-muted">
              لا توجد أشهر مقفلة حتى الآن.
            </div>
          ) : (
            <table className="w-full text-right text-xs">
              <thead className="bg-surface-alt text-ink font-bold border-b border-line">
                <tr>
                  <th className="p-3">الشهر</th>
                  <th className="p-3 text-center">صافي الإيراد</th>
                  <th className="p-3 text-center">الربح الإجمالي</th>
                  <th className="p-3 text-center">الهوالك بالتكلفة</th>
                  <th className="p-3 text-center">صافي الربح</th>
                  <th className="p-3 text-center">النسبة</th>
                  <th className="p-3 text-center">الحالة</th>
                  <th className="p-3 text-center">طباعة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-divider">
                {monthlyCloses.map((mc) => (
                  <tr key={mc.id} className="hover:bg-surface-alt/60">
                    <td className="p-3 font-bold text-ink-strong">
                      {formatMonthArabic(mc.monthKey)} ({mc.monthKey})
                    </td>
                    <td className="p-3 text-center font-mono">{formatCurrency(mc.netRevenue)}</td>
                    <td className="p-3 text-center font-mono">{formatCurrency(mc.grossProfit)}</td>
                    <td className="p-3 text-center font-mono text-danger-text">
                      -{formatCurrency(mc.damagesLossAtCost)}
                    </td>
                    <td className="p-3 text-center font-mono font-black text-success">
                      {formatCurrency(mc.netProfit)}
                    </td>
                    <td className="p-3 text-center font-mono font-bold">
                      {formatPercent(mc.netProfitMarginPct)}
                    </td>
                    <td className="p-3 text-center">
                      {mc.status === 'closed' ? (
                        <Badge variant="success">
                          <CheckCircle2 strokeWidth={ICON_TOKENS.strokeWidth} className="w-3 h-3 ml-1" />
                          <span>مقفل</span>
                        </Badge>
                      ) : (
                        <Badge variant="warning">
                          <Unlock strokeWidth={ICON_TOKENS.strokeWidth} className="w-3 h-3 ml-1" />
                          <span>أُعيد فتحه</span>
                        </Badge>
                      )}
                    </td>
                    <td className="p-3 text-center">
                      <Link href={`/closing/monthly/print?month=${encodeURIComponent(mc.monthKey)}`}>
                        <Button variant="ghost" size="sm">
                          <Printer strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-primary" />
                        </Button>
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>
      {/* نافذة إعادة فتح الشهر المغلق (للمالك فقط) */}
      {showReopenModal && existingClose && (
        <div className="fixed inset-0 z-50 bg-ink-strong/40 flex items-center justify-center p-4">
          <div className="bg-surface border border-line rounded-card max-w-md w-full p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-line pb-3">
              <h2 className="text-base font-black text-ink-strong flex items-center gap-2">
                <Unlock strokeWidth={ICON_TOKENS.strokeWidth} className="w-5 h-5 text-warning" />
                <span>إعادة فتح شهر {selectedMonthLabel}</span>
              </h2>
              <button
                type="button"
                aria-label="إغلاق"
                onClick={() => setShowReopenModal(false)}
                className="text-ink-muted hover:text-ink-strong"
              >
                <X strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-ink-muted leading-relaxed">
              سيؤدي هذا الإجراء إلى فتح شهر <strong className="text-ink-strong">{selectedMonth}</strong>{' '}
              وإتاحة تعديل مسير المرتبات وإعادة الاعتماد. يُسجَّل سبب إعادة الفتح في سجل التدقيق.
            </p>
            <div>
              <label className="text-xs font-bold text-ink block mb-1">
                سبب إعادة الفتح (إلزامي — 3 أحرف على الأقل)
              </label>
              <textarea
                rows={3}
                value={reopenReason}
                onChange={(e) => setReopenReason(e.target.value)}
                placeholder="مثال: تصحيح صافي راتب موظف التحق منتصف الشهر..."
                className="w-full p-3 text-xs border border-line bg-surface text-ink-strong rounded-control focus:outline-none focus:border-primary"
              />
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setShowReopenModal(false)}
              >
                إلغاء
              </Button>
              <Button
                type="button"
                variant="primary"
                size="sm"
                saveState={reopenSaveState}
                disabled={reopenReason.trim().length < 3}
                onClick={() => void handleReopenMonth()}
              >
                <Unlock strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 ml-1" />
                <span>تأكيد إعادة فتح الشهر</span>
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
