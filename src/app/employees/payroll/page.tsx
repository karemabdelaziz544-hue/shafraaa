'use client';

import React, { useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import * as XLSX from 'xlsx';
import {
  ArrowRight,
  Banknote,
  Calendar,
  CheckCircle2,
  AlertTriangle,
  Download,
  Printer,
  Users,
  Wallet,
} from 'lucide-react';
import { useShop } from '@/lib/store/shop-store';
import {
  computeEmployeeMonthlyPayroll,
  formatMonthArabic,
  getCurrentMonthKey,
  projectRemainingDueAfterTransaction,
  type Employee,
  type EmployeeMonthlyPayroll,
} from '@/lib/payroll';
import { formatCurrency } from '@/lib/formatters';
import { triggerPrintDialog, triggerWorkbookDownload } from '@/lib/export-feedback';
import { useToast } from '@/components/motion/toast-provider';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button, type SaveButtonState } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { TablePageSkeleton } from '@/components/ui/skeleton';
import { ICON_TOKENS } from '@/lib/design-tokens';
import { getShopTodayDateKey } from '@/lib/timezone';

interface PayrollRow {
  employee: Employee;
  payroll: EmployeeMonthlyPayroll;
}

export default function MonthlyPayrollPage() {
  const {
    employees,
    employeeTransactions,
    monthlyCloses = [],
    addEmployeeTransaction,
    can,
    isInitialLoading,
    shopTimezone,
  } = useShop();

  const canManage = can('employees.manage');
  const { successToast, errorToast } = useToast();
  const [exportFeedback, setExportFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const canExport = can('export.data');

  const [selectedMonth, setSelectedMonth] = useState<string>(() => getCurrentMonthKey(shopTimezone));
  const [includeInactive, setIncludeInactive] = useState(false);

  // نافذة صرف الراتب (Mark as Paid)
  const [payingRow, setPayingRow] = useState<PayrollRow | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payDate, setPayDate] = useState('');
  const [payNote, setPayNote] = useState('');
  const [confirmNegative, setConfirmNegative] = useState(false);
  const [payError, setPayError] = useState<string | null>(null);
  const [paySaveState, setPaySaveState] = useState<SaveButtonState>('idle');
  const payLockRef = useRef(false);

  const selectedMonthLabel = useMemo(() => formatMonthArabic(selectedMonth), [selectedMonth]);

  const rows: PayrollRow[] = useMemo(() => {
    return employees
      .filter((emp) => {
        if (emp.active || includeInactive) return true;
        return employeeTransactions.some(
          (t) => t.employeeId === emp.id && t.date.startsWith(selectedMonth)
        );
      })
      .map((employee) => ({
        employee,
        payroll: computeEmployeeMonthlyPayroll(employee, employeeTransactions, selectedMonth),
      }));
  }, [employees, employeeTransactions, selectedMonth, includeInactive]);

  const totals = useMemo(() => {
    return rows.reduce(
      (acc, r) => ({
        salary: Number((acc.salary + r.payroll.salary).toFixed(2)),
        advances: Number((acc.advances + r.payroll.advances).toFixed(2)),
        expenses: Number((acc.expenses + r.payroll.expenses).toFixed(2)),
        bonuses: Number((acc.bonuses + r.payroll.bonuses).toFixed(2)),
        deductions: Number((acc.deductions + r.payroll.deductions).toFixed(2)),
        salaryPayments: Number((acc.salaryPayments + r.payroll.salaryPayments).toFixed(2)),
        totalPaidOut: Number((acc.totalPaidOut + r.payroll.totalPaidOut).toFixed(2)),
        remainingDue: Number((acc.remainingDue + r.payroll.remainingDue).toFixed(2)),
      }),
      {
        salary: 0,
        advances: 0,
        expenses: 0,
        bonuses: 0,
        deductions: 0,
        salaryPayments: 0,
        totalPaidOut: 0,
        remainingDue: 0,
      }
    );
  }, [rows]);

  const parsedPayAmount = parseFloat(payAmount) || 0;
  const payProjection = useMemo(() => {
    if (!payingRow) return { nextRemainingDue: 0, willBeNegative: false, deficitAmount: 0 };
    return projectRemainingDueAfterTransaction(
      payingRow.payroll.remainingDue,
      'salary_payment',
      parsedPayAmount
    );
  }, [payingRow, parsedPayAmount]);

  if (isInitialLoading) {
    return <TablePageSkeleton columns={9} rows={5} />;
  }

  const handleOpenPayDialog = (row: PayrollRow) => {
    const defaultDate =
      selectedMonth === getCurrentMonthKey(shopTimezone)
        ? getShopTodayDateKey(shopTimezone)
        : `${selectedMonth}-${String(Math.min(28, Math.max(1, row.employee.paydayDay))).padStart(2, '0')}`;

    setPayingRow(row);
    setPayAmount(row.payroll.remainingDue > 0 ? String(row.payroll.remainingDue) : '');
    setPayDate(defaultDate);
    setPayNote(`صرف راتب شهر ${selectedMonthLabel} (${selectedMonth})`);
    setConfirmNegative(false);
    setPayError(null);
  };

  const handleConfirmPay = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payingRow || payLockRef.current) return;
    setPayError(null);

    if (!Number.isFinite(parsedPayAmount) || parsedPayAmount <= 0) {
      setPayError('أدخل مبلغ صرف صحيح أكبر من صفر.');
      return;
    }

    if (payProjection.willBeNegative && !confirmNegative) {
      setPayError('يرجى تأكيد الموافقة على التحذير لأن هذا الصرف سيجعل المتبقي المستحق سالباً.');
      return;
    }

    const effectiveMonth = (payDate || '').slice(0, 7) || selectedMonth;
    const lockedMonthKey = monthlyCloses.some(
      (m) => m.monthKey === selectedMonth && m.status === 'closed'
    )
      ? selectedMonth
      : monthlyCloses.some((m) => m.monthKey === effectiveMonth && m.status === 'closed')
      ? effectiveMonth
      : null;
    if (lockedMonthKey) {
      const msg = `شهر ${lockedMonthKey} مقفل بالفعل؛ مسير المرتبات للقراءة فقط حتى إعادة فتح الشهر.`;
      setPayError(msg);
      errorToast(msg);
      return;
    }

    payLockRef.current = true;
    setPaySaveState('saving');

    try {
      const employeeName = payingRow.employee.name;
      const res = await addEmployeeTransaction({
        employeeId: payingRow.employee.id,
        date: payDate,
        type: 'salary_payment',
        amount: parsedPayAmount,
        note: payNote.trim() || `صرف راتب شهر ${selectedMonth}`,
      });

      if (!res.ok) {
        setPayError(res.error || 'تعذر تسجيل صرف الراتب');
        return;
      }

      setPayingRow(null);
      setPayAmount('');
      setPayDate('');
      setPayNote('');
      setConfirmNegative(false);
      setPayError(null);
      successToast(`تم تسجيل صرف راتب ${employeeName} بنجاح`);
    } finally {
      setPaySaveState('idle');
      payLockRef.current = false;
    }
  };

  const handlePrintPayroll = () => {
    setExportFeedback({ ok: true, text: 'جاري فتح نافذة الطباعة...' });
    const res = triggerPrintDialog('كشف الرواتب الشهري');
    setExportFeedback({ ok: res.ok, text: res.message });
    if (res.ok) successToast(res.message);
    else errorToast(res.message);
  };

  const handleExportExcel = () => {
    const wb = XLSX.utils.book_new();
    const sheetData = rows.map((r) => ({
      الموظف: r.employee.name,
      الوظيفة: r.employee.role,
      'الراتب الأساسي': r.payroll.salary,
      السلف: r.payroll.advances,
      المصروفات: r.payroll.expenses,
      المكافآت: r.payroll.bonuses,
      الخصومات: r.payroll.deductions,
      'المدفوع كراتب': r.payroll.salaryPayments,
      'صافي المتبقي المستحق': r.payroll.remainingDue,
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(sheetData), `رواتب_${selectedMonth}`);
    const res = triggerWorkbookDownload(XLSX, wb, `كشف_الرواتب_${selectedMonth}.xlsx`);
    setExportFeedback({ ok: res.ok, text: res.message });
    if (res.ok) successToast(res.message);
    else errorToast(res.message);
  };

  return (
    <div className="space-y-6">
      {/* الرأس واختيار الشهر */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-line">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs text-ink-muted no-print">
            <Link href="/employees" className="hover:text-primary font-semibold inline-flex items-center gap-1">
              <ArrowRight strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
              <span>الموظفون</span>
            </Link>
            <span>/</span>
            <span className="text-ink-strong font-semibold">كشف الرواتب الشهري</span>
          </div>
          <h1 className="text-xl sm:text-2xl font-black text-ink-strong flex items-center gap-2">
            <Banknote strokeWidth={ICON_TOKENS.strokeWidth} className="w-6 h-6 text-primary" />
            <span>كشف الرواتب الشهري — {selectedMonthLabel}</span>
          </h1>
          <p className="text-xs text-ink-muted">
            مراجعة السلف والمصروفات والمكافآت والخصومات وصافي المستحق لكل موظف مع صرف الراتب بنقرة واحدة
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap no-print">
          <div className="flex items-center gap-2 bg-surface px-3 h-10 rounded-control border border-line">
            <Calendar strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-primary" />
            <input
              type="month"
              aria-label="اختيار الشهر"
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
              className="text-xs sm:text-sm font-bold bg-transparent text-ink-strong focus:outline-none"
            />
          </div>

          <Button variant="outline" size="sm" onClick={handlePrintPayroll}>
            <Printer strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 ml-1" />
            <span>طباعة</span>
          </Button>

          {canExport && (
            <Button variant="primary" size="sm" onClick={handleExportExcel}>
              <Download strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 ml-1" />
              <span>تصدير Excel</span>
            </Button>
          )}
        </div>
      </div>

      {exportFeedback && (
        <div
          role={exportFeedback.ok ? 'status' : 'alert'}
          className={`no-print p-3 rounded-xl border text-xs font-bold flex items-center justify-between gap-2 ${exportFeedback.ok
            ? 'bg-success-bg border-success-border text-success'
            : 'bg-danger-bg border-danger-border text-danger-text'
            }`}
        >
          <span className="flex items-center gap-2">
            {exportFeedback.ok ? (
              <CheckCircle2 strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 shrink-0" />
            )}
            <span>{exportFeedback.text}</span>
          </span>
          <button
            type="button"
            onClick={() => setExportFeedback(null)}
            className="text-xs font-bold underline underline-offset-2 shrink-0"
          >
            إخفاء
          </button>
        </div>
      )}

      {/* مؤشرات كشف الشهر */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-xs font-bold text-ink-muted">إجمالي الرواتب</span>
              <Users strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-ink-muted" />
            </div>
            <div className="text-xl sm:text-2xl font-black font-mono text-ink-strong">
              {formatCurrency(totals.salary)}
            </div>
            <p className="text-[11px] text-ink-muted mt-1">{rows.length} موظف في الكشف</p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-xs font-bold text-ink-muted">المكافآت / الخصومات</span>
              <Banknote strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-success" />
            </div>
            <div className="text-base sm:text-lg font-black font-mono text-success">
              +{formatCurrency(totals.bonuses)}
            </div>
            <p className="text-[11px] font-mono text-danger-text mt-0.5">
              خصومات: -{formatCurrency(totals.deductions)}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-xs font-bold text-ink-muted">المنصرف خلال الشهر</span>
              <Wallet strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-warning" />
            </div>
            <div className="text-xl sm:text-2xl font-black font-mono text-warning">
              {formatCurrency(totals.totalPaidOut)}
            </div>
            <p className="text-[11px] text-ink-muted mt-1">
              سلف: {formatCurrency(totals.advances)} • مصروفات: {formatCurrency(totals.expenses)}
            </p>
          </CardContent>
        </Card>

        <Card className="bg-gradient-to-br from-abyssal to-fantastic text-palladian border-abyssal">
          <CardContent className="p-4">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-xs font-bold text-oatmeal">صافي المتبقي للصرف</span>
              <Banknote strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-flame" />
            </div>
            <div className="text-xl sm:text-2xl font-black font-mono text-flame">
              {formatCurrency(totals.remainingDue)}
            </div>
            <p className="text-[11px] text-oatmeal mt-1">
              مدفوع كرواتب: {formatCurrency(totals.salaryPayments)}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* جدول كشف الرواتب */}
      <Card>
        <CardHeader className="flex-col sm:flex-row sm:items-center gap-2">
          <div>
            <CardTitle>جدول مستحقات الموظفين — {selectedMonthLabel}</CardTitle>
            <p className="text-xs text-ink-muted mt-0.5">
              صافي المستحق = الراتب + المكافآت - السلف - المصروفات - الخصومات - المدفوع كراتب
            </p>
          </div>
          <label className="flex items-center gap-2 text-xs font-semibold text-ink-muted cursor-pointer no-print">
            <input
              type="checkbox"
              checked={includeInactive}
              onChange={(e) => setIncludeInactive(e.target.checked)}
              className="w-4 h-4 accent-primary cursor-pointer"
            />
            <span>إظهار غير النشطين</span>
          </label>
        </CardHeader>
        <CardContent className="p-0 overflow-x-auto">
          {rows.length === 0 ? (
            <div className="p-10 text-center text-sm text-ink-muted">
              لا يوجد موظفون في كشف هذا الشهر.
            </div>
          ) : (
            <table className="w-full text-right text-xs">
              <thead className="bg-surface-alt text-ink font-bold border-b border-line">
                <tr>
                  <th className="px-3 py-3 min-w-[150px]">الموظف</th>
                  <th className="px-2 py-3 text-center whitespace-nowrap">الراتب</th>
                  <th className="px-2 py-3 text-center whitespace-nowrap">السلف</th>
                  <th className="px-2 py-3 text-center whitespace-nowrap">المصروفات</th>
                  <th className="px-2 py-3 text-center whitespace-nowrap">المكافآت</th>
                  <th className="px-2 py-3 text-center whitespace-nowrap">الخصومات</th>
                  <th className="px-2 py-3 text-center whitespace-nowrap">مدفوع</th>
                  <th className="px-2 py-3 text-center whitespace-nowrap">صافي المستحق</th>
                  <th className="px-3 py-3 text-center whitespace-nowrap no-print">الإجراء</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-divider">
                {rows.map((row) => {
                  const { employee, payroll } = row;
                  const isPaid = payroll.remainingDue === 0;
                  const isNegative = payroll.remainingDue < 0;

                  return (
                    <tr key={employee.id} className="hover:bg-surface-alt/60 transition-colors">
                      <td className="px-3 py-3">
                        <Link
                          href={`/employees/${employee.id}`}
                          className="font-bold text-ink-strong hover:text-primary transition-colors block whitespace-nowrap"
                        >
                          {employee.name}
                        </Link>
                        <span className="text-[11px] text-ink-muted whitespace-nowrap">
                          {employee.role} • يوم {employee.paydayDay}
                        </span>
                      </td>
                      <td className="px-2 py-3 text-center font-mono font-bold text-ink-strong whitespace-nowrap">
                        {formatCurrency(payroll.salary)}
                      </td>
                      <td className="px-2 py-3 text-center font-mono text-warning whitespace-nowrap">
                        {payroll.advances > 0 ? `-${formatCurrency(payroll.advances)}` : '—'}
                      </td>
                      <td className="px-2 py-3 text-center font-mono text-info whitespace-nowrap">
                        {payroll.expenses > 0 ? `-${formatCurrency(payroll.expenses)}` : '—'}
                      </td>
                      <td className="px-2 py-3 text-center font-mono text-success font-bold whitespace-nowrap">
                        {payroll.bonuses > 0 ? `+${formatCurrency(payroll.bonuses)}` : '—'}
                      </td>
                      <td className="px-2 py-3 text-center font-mono text-danger-text whitespace-nowrap">
                        {payroll.deductions > 0 ? `-${formatCurrency(payroll.deductions)}` : '—'}
                      </td>
                      <td className="px-2 py-3 text-center font-mono text-ink-muted whitespace-nowrap">
                        {payroll.salaryPayments > 0 ? formatCurrency(payroll.salaryPayments) : '—'}
                      </td>
                      <td className="px-2 py-3 text-center whitespace-nowrap">
                        <span
                          className={`font-mono font-black text-xs sm:text-sm ${isNegative
                            ? 'text-danger-text'
                            : isPaid
                              ? 'text-success'
                              : 'text-primary'
                            }`}
                        >
                          {formatCurrency(payroll.remainingDue)}
                        </span>
                        {isNegative && (
                          <span className="block text-[10px] font-bold text-danger-text">رصيد سالب</span>
                        )}
                      </td>
                      <td className="px-3 py-3 text-center whitespace-nowrap no-print">
                        {isPaid ? (
                          <div className="inline-flex items-center gap-1">
                            <Badge variant="success">
                              <CheckCircle2 strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5 ml-1" />
                              <span>تم الصرف</span>
                            </Badge>
                            {canManage && (
                              <Button
                                variant="ghost"
                                size="sm"
                                className="text-[11px] px-2"
                                onClick={() => handleOpenPayDialog(row)}
                              >
                                دفعة
                              </Button>
                            )}
                          </div>
                        ) : canManage ? (
                          <Button
                            variant={isNegative ? 'outline' : 'primary'}
                            size="sm"
                            onClick={() => handleOpenPayDialog(row)}
                            className="gap-1 font-bold"
                          >
                            <CheckCircle2 strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
                            <span>{isNegative ? 'تسجيل دفعة' : 'صرف الراتب'}</span>
                          </Button>
                        ) : (
                          <Badge variant="pending">قيد الانتظار</Badge>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot className="bg-surface-alt border-t-2 border-line font-black text-xs">
                <tr>
                  <td className="px-3 py-3 text-ink-strong">الإجمالي الكلي</td>
                  <td className="px-2 py-3 text-center font-mono text-ink-strong whitespace-nowrap">{formatCurrency(totals.salary)}</td>
                  <td className="px-2 py-3 text-center font-mono text-warning whitespace-nowrap">
                    {totals.advances > 0 ? `-${formatCurrency(totals.advances)}` : '—'}
                  </td>
                  <td className="px-2 py-3 text-center font-mono text-info whitespace-nowrap">
                    {totals.expenses > 0 ? `-${formatCurrency(totals.expenses)}` : '—'}
                  </td>
                  <td className="px-2 py-3 text-center font-mono text-success whitespace-nowrap">
                    {totals.bonuses > 0 ? `+${formatCurrency(totals.bonuses)}` : '—'}
                  </td>
                  <td className="px-2 py-3 text-center font-mono text-danger-text whitespace-nowrap">
                    {totals.deductions > 0 ? `-${formatCurrency(totals.deductions)}` : '—'}
                  </td>
                  <td className="px-2 py-3 text-center font-mono text-ink-muted whitespace-nowrap">{formatCurrency(totals.salaryPayments)}</td>
                  <td className="px-2 py-3 text-center font-mono text-primary whitespace-nowrap">{formatCurrency(totals.remainingDue)}</td>
                  <td className="px-3 py-3 no-print" />
                </tr>
              </tfoot>
            </table>
          )}
        </CardContent>
      </Card>

      {/* نافذة تأكيد صرف الراتب مع تحذير المتبقي السالب */}
      <Dialog
        isOpen={Boolean(payingRow)}
        onClose={() => setPayingRow(null)}
        title={payingRow ? `صرف راتب: ${payingRow.employee.name}` : 'صرف راتب'}
        description={
          payingRow
            ? `شهر ${selectedMonthLabel} — المتبقي المستحق حالياً: ${formatCurrency(payingRow.payroll.remainingDue)}`
            : undefined
        }
        maxWidth="md"
      >
        {payingRow && (
          <form onSubmit={handleConfirmPay} className="space-y-4">
            <div className="p-3 rounded-control bg-surface-alt border border-line text-xs space-y-1.5">
              <div className="flex justify-between">
                <span className="text-ink-muted">الراتب الأساسي:</span>
                <span className="font-mono font-bold text-ink-strong">{formatCurrency(payingRow.payroll.salary)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-ink-muted">المكافآت:</span>
                <span className="font-mono font-bold text-success">+{formatCurrency(payingRow.payroll.bonuses)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-ink-muted">السلف + المصروفات + الخصومات + المدفوع سابقاً:</span>
                <span className="font-mono font-bold text-danger-text">
                  -
                  {formatCurrency(
                    payingRow.payroll.advances +
                    payingRow.payroll.expenses +
                    payingRow.payroll.deductions +
                    payingRow.payroll.salaryPayments
                  )}
                </span>
              </div>
              <div className="flex justify-between pt-1.5 border-t border-divider font-black">
                <span className="text-ink-strong">المتبقي المستحق حالياً:</span>
                <span className="font-mono text-primary">{formatCurrency(payingRow.payroll.remainingDue)}</span>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-bold text-ink block mb-1">مبلغ الصرف (ج.م)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={payAmount}
                  onChange={(e) => {
                    setPayAmount(e.target.value);
                    setConfirmNegative(false);
                  }}
                  className="w-full h-11 px-3 text-sm font-mono font-bold border border-line bg-surface text-ink-strong rounded-control focus:outline-none focus:border-primary"
                />
              </div>
              <div>
                <label className="text-xs font-bold text-ink block mb-1">تاريخ الصرف</label>
                <input
                  type="date"
                  required
                  value={payDate}
                  onChange={(e) => setPayDate(e.target.value)}
                  className="w-full h-11 px-3 text-sm font-mono border border-line bg-surface text-ink-strong rounded-control focus:outline-none focus:border-primary"
                />
              </div>
            </div>

            <div>
              <label className="text-xs font-bold text-ink block mb-1">ملاحظة</label>
              <input
                type="text"
                value={payNote}
                onChange={(e) => setPayNote(e.target.value)}
                className="w-full h-11 px-3 text-sm border border-line bg-surface text-ink-strong rounded-control focus:outline-none focus:border-primary"
              />
            </div>

            {/* تحذير قبل جعل المتبقي المستحق سالباً */}
            {parsedPayAmount > 0 && (
              <div
                className={`p-3 rounded-control border text-xs space-y-2 ${payProjection.willBeNegative
                  ? 'bg-danger-bg border-danger-border text-danger-text'
                  : 'bg-success-bg border-success-border text-success'
                  }`}
              >
                <div className="flex justify-between font-bold">
                  <span>المتبقي المستحق بعد الصرف:</span>
                  <span className="font-mono text-sm">{formatCurrency(payProjection.nextRemainingDue)}</span>
                </div>

                {payProjection.willBeNegative && (
                  <div className="space-y-2 pt-1.5 border-t border-danger-border">
                    <div className="flex items-start gap-2 font-semibold">
                      <AlertTriangle strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>
                        تحذير: صرف هذا المبلغ سيجعل المتبقي المستحق للموظف سالباً بمقدار{' '}
                        {formatCurrency(payProjection.deficitAmount)}!
                      </span>
                    </div>
                    <label className="flex items-center gap-2 cursor-pointer font-bold">
                      <input
                        type="checkbox"
                        checked={confirmNegative}
                        onChange={(e) => setConfirmNegative(e.target.checked)}
                        className="w-4 h-4 accent-truffle cursor-pointer"
                      />
                      <span>نعم، أؤكد صرف المبلغ رغم تحول المتبقي للسالب</span>
                    </label>
                  </div>
                )}
              </div>
            )}

            {payError && (
              <div className="p-3 rounded-control bg-danger-bg border border-danger-border text-danger-text text-xs font-semibold">
                {payError}
              </div>
            )}

            <div className="pt-2 border-t border-divider flex justify-end gap-2">
              <Button type="button" variant="outline" size="md" onClick={() => setPayingRow(null)}>
                إلغاء
              </Button>
              <Button
                type="submit"
                variant={payProjection.willBeNegative ? 'danger' : 'primary'}
                size="md"
                saveState={paySaveState}
              >
                {payProjection.willBeNegative ? 'تأكيد الصرف رغم التجاوز' : 'تأكيد وإنشاء حركة صرف الراتب'}
              </Button>
            </div>
          </form>
        )}
      </Dialog>
    </div>
  );
}
