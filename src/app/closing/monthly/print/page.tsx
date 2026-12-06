'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Printer, Lock, AlertTriangle } from 'lucide-react';
import { useShop } from '@/lib/store/shop-store';
import { computeMonthlyClosePreview } from '@/lib/closing';
import { formatMonthArabic, getCurrentMonthKey } from '@/lib/payroll';
import { formatArabicDateTime, formatCurrency, formatNumber, formatPercent } from '@/lib/formatters';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ICON_TOKENS } from '@/lib/design-tokens';

export default function PrintableMonthlyReportPage() {
  const {
    shopName,
    shopTimezone,
    ownerName,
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
  } = useShop();

  const [monthKey, setMonthKey] = useState<string>(() => getCurrentMonthKey(shopTimezone));

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const sp = new URLSearchParams(window.location.search);
    const m = sp.get('month');
    if (m && /^\d{4}-\d{2}$/.test(m)) {
      setMonthKey(m);
    }
  }, []);

  const monthLabel = useMemo(() => formatMonthArabic(monthKey), [monthKey]);
  const closedSnapshot = useMemo(
    () => monthlyCloses.find((m) => m.monthKey === monthKey && m.status === 'closed') || null,
    [monthlyCloses, monthKey]
  );

  const monthSalaryRun = useMemo(
    () => monthlySalaryRuns.find((r) => r.monthKey === monthKey) || null,
    [monthlySalaryRuns, monthKey]
  );

  const livePreview = useMemo(
    () =>
      computeMonthlyClosePreview({
        monthKey,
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
      monthKey,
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

  const data = closedSnapshot || livePreview;
  const carryForward = closedSnapshot ? closedSnapshot.carryForward : livePreview.carryForward;
  const varBreakdown: Array<{ category: string; amount: number }> =
    (closedSnapshot?.snapshotJson?.variableBreakdown as any) || livePreview.variableBreakdown;
  const fixBreakdown: Array<{ category: string; amount: number }> =
    (closedSnapshot?.snapshotJson?.fixedBreakdown as any) || livePreview.fixedBreakdown;

  const monthDailyCloses = useMemo(
    () =>
      dailyCloses
        .filter((d) => d.closeDate.startsWith(monthKey))
        .sort((a, b) => a.closeDate.localeCompare(b.closeDate)),
    [dailyCloses, monthKey]
  );

  return (
    <div className="space-y-6 max-w-4xl mx-auto">
      {/* شريط التحكم للطباعة (يختفي عند الطباعة) */}
      <div className="flex items-center justify-between gap-3 pb-3 border-b border-line no-print">
        <Link href="/closing/monthly">
          <Button variant="outline" size="sm">
            <ArrowRight strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 ml-1" />
            <span>العودة للإقفال الشهري</span>
          </Button>
        </Link>

        <div className="flex items-center gap-2">
          <input
            type="month"
            aria-label="اختيار شهر التقرير"
            value={monthKey}
            onChange={(e) => setMonthKey(e.target.value)}
            className="h-9 px-3 text-xs font-bold border border-line rounded-control bg-surface text-ink-strong"
          />
          <Button variant="primary" size="md" onClick={() => window.print()}>
            <Printer strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 ml-1" />
            <span>طباعة التقرير الشهري</span>
          </Button>
        </div>
      </div>

      {/* ترويسة التقرير المطبوع */}
      <Card>
        <CardContent className="p-6 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-line pb-4">
            <div>
              <p className="text-xs font-bold text-primary">{shopName} — التقرير المالي الشهري الرسمي</p>
              <h1 className="text-2xl font-black text-ink-strong mt-1">
                تقرير الإقفال الشهري وقائمة الدخل — {monthLabel}
              </h1>
              <p className="text-xs text-ink-muted mt-1">
                المالك: {ownerName} • الفترة: {monthKey} • تاريخ الطباعة: {formatArabicDateTime(new Date())}
              </p>
            </div>
            <div className="flex flex-col items-end gap-1">
              <Badge variant={closedSnapshot ? 'success' : 'warning'}>
                {closedSnapshot ? (
                  <>
                    <Lock strokeWidth={ICON_TOKENS.strokeWidth} className="w-3 h-3 ml-1" />
                    <span>تقرير شهر مقفل رسمياً</span>
                  </>
                ) : (
                  'مسودة تقرير قبل الإقفال'
                )}
              </Badge>
              {closedSnapshot && (
                <span className="text-[11px] text-ink-muted">
                  تاريخ الإقفال: {formatArabicDateTime(closedSnapshot.closedAt)}
                </span>
              )}
            </div>
          </div>

          {/* سلم قائمة الدخل الرسمي بالعربية */}
          <div>
            <h2 className="text-sm font-black text-ink-strong mb-3">قائمة الدخل التفصيلية</h2>
            <table className="w-full text-right text-sm border border-line rounded-control overflow-hidden">
              <tbody className="divide-y divide-divider">
                <tr>
                  <td className="p-3 font-bold text-ink-strong">إجمالي المبيعات</td>
                  <td className="p-3 text-left font-mono font-black text-ink-strong">
                    {formatCurrency(data.grossSales)}
                  </td>
                </tr>
                <tr>
                  <td className="p-3 text-danger-text font-semibold">ناقص المرتجعات والخصومات</td>
                  <td className="p-3 text-left font-mono font-bold text-danger-text">
                    -{formatCurrency(data.returnsAndDiscounts)}
                  </td>
                </tr>
                <tr className="bg-surface-alt">
                  <td className="p-3 font-black text-ink-strong">= صافي الإيراد</td>
                  <td className="p-3 text-left font-mono font-black text-ink-strong">
                    {formatCurrency(data.netRevenue)}
                  </td>
                </tr>
                <tr>
                  <td className="p-3 text-danger-text font-semibold">
                    ناقص تكلفة البضاعة المبيعة
                    {data.unknownCostProductsCount > 0 && (
                      <span className="block text-[11px] text-warning font-bold mt-0.5">
                        ({data.unknownCostProductsCount} صنف / {formatNumber(data.unknownCostUnitsCount)} وحدة بتكلفة غير معروفة — لم تُخمَّن)
                      </span>
                    )}
                  </td>
                  <td className="p-3 text-left font-mono font-bold text-danger-text">
                    -{formatCurrency(data.cogs)}
                  </td>
                </tr>
                <tr className="bg-surface-alt">
                  <td className="p-3 font-black text-ink-strong">= الربح الإجمالي</td>
                  <td className="p-3 text-left font-mono font-black text-ink-strong">
                    {formatCurrency(data.grossProfit)}
                  </td>
                </tr>
                <tr>
                  <td className="p-3 text-warning font-semibold">ناقص التكاليف المتغيرة</td>
                  <td className="p-3 text-left font-mono font-bold text-warning">
                    -{formatCurrency(data.variableCosts)}
                  </td>
                </tr>
                <tr>
                  <td className="p-3 text-danger-text font-semibold">
                    ناقص خسائر الهوالك بالتكلفة (من سجل المخزون)
                  </td>
                  <td className="p-3 text-left font-mono font-bold text-danger-text">
                    -{formatCurrency(data.damagesLossAtCost)}
                  </td>
                </tr>
                <tr className="bg-surface-alt">
                  <td className="p-3 font-black text-ink-strong">= هامش المساهمة</td>
                  <td className="p-3 text-left font-mono font-black text-ink-strong">
                    {formatCurrency(data.contributionMargin)}
                  </td>
                </tr>
                <tr>
                  <td className="p-3 text-danger-text font-semibold">ناقص التكاليف الثابتة</td>
                  <td className="p-3 text-left font-mono font-bold text-danger-text">
                    -{formatCurrency(data.fixedCosts)}
                  </td>
                </tr>
                <tr className="bg-abyssal text-palladian">
                  <td className="p-4 font-black text-base">= صافي الربح</td>
                  <td className="p-4 text-left font-mono font-black text-xl text-flame">
                    {formatCurrency(data.netProfit)}
                  </td>
                </tr>
                <tr className="bg-surface-alt">
                  <td className="p-3 font-bold text-ink-strong">نسبة صافي الربح من صافي الإيراد</td>
                  <td className="p-3 text-left font-mono font-black text-primary text-base">
                    {formatPercent(data.netProfitMarginPct)}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          {/* تفصيل المصروفات الثابتة والمتغيرة */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            <div className="p-4 rounded-control border border-line bg-surface-alt space-y-2">
              <h3 className="font-black text-ink-strong border-b border-divider pb-1.5">
                تفصيل التكاليف المتغيرة ({formatCurrency(data.variableCosts)})
              </h3>
              {varBreakdown.length === 0 ? (
                <p className="text-ink-muted">لا توجد تكاليف متغيرة مسجلة.</p>
              ) : (
                varBreakdown.map((v) => (
                  <div key={v.category} className="flex justify-between">
                    <span className="text-ink">{v.category}</span>
                    <span className="font-mono font-bold text-ink-strong">{formatCurrency(v.amount)}</span>
                  </div>
                ))
              )}
            </div>

            <div className="p-4 rounded-control border border-line bg-surface-alt space-y-2">
              <h3 className="font-black text-ink-strong border-b border-divider pb-1.5">
                تفصيل التكاليف الثابتة ({formatCurrency(data.fixedCosts)})
              </h3>
              {fixBreakdown.length === 0 ? (
                <p className="text-ink-muted">لا توجد تكاليف ثابتة مسجلة.</p>
              ) : (
                fixBreakdown.map((f) => (
                  <div key={f.category} className="flex justify-between">
                    <span className="text-ink">{f.category}</span>
                    <span className="font-mono font-bold text-ink-strong">{formatCurrency(f.amount)}</span>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* ملخص مسير مرتبات الشهر */}
          {monthSalaryRun && monthSalaryRun.items.length > 0 && (
            <div>
              <h3 className="text-sm font-black text-ink-strong mb-2">
                مسير مرتبات الشهر ({monthSalaryRun.status === 'approved' ? 'معتمد' : 'قيد الانتظار'} — إجمالي المرتبات: {formatCurrency(monthSalaryRun.totalGrossSalary)} | المتبقي المعتمد: {formatCurrency(monthSalaryRun.totalNetPayable)} | مدفوع مسبقاً: {formatCurrency(monthSalaryRun.totalAlreadyPaid)})
              </h3>
              <table className="w-full text-right text-xs border border-line">
                <thead className="bg-surface-alt text-ink font-bold border-b border-line">
                  <tr>
                    <th className="p-2.5">الموظف</th>
                    <th className="p-2.5 text-center">الراتب</th>
                    <th className="p-2.5 text-center">السلف</th>
                    <th className="p-2.5 text-center">مدفوع مسبقاً</th>
                    <th className="p-2.5 text-center">المتبقي المعتمد</th>
                    <th className="p-2.5">الحالة / الملاحظة</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-divider">
                  {monthSalaryRun.items.map((it) => (
                    <tr key={it.employeeId}>
                      <td className="p-2.5 font-bold text-ink-strong">{it.employeeName}</td>
                      <td className="p-2.5 text-center font-mono">{formatCurrency(it.monthlySalary)}</td>
                      <td className="p-2.5 text-center font-mono text-warning">
                        {it.advancesAmount > 0 ? `-${formatCurrency(it.advancesAmount)}` : '—'}
                      </td>
                      <td className="p-2.5 text-center font-mono text-info">
                        {it.alreadyPaidAmount > 0 ? `-${formatCurrency(it.alreadyPaidAmount)}` : '—'}
                      </td>
                      <td className="p-2.5 text-center font-mono font-bold text-ink-strong">
                        {formatCurrency(it.approvedNet)}
                      </td>
                      <td className="p-2.5 text-ink-muted">
                        {it.settlementStatus === 'settled'
                          ? it.note || 'مسوّى بالكامل'
                          : it.settlementStatus === 'overpaid'
                          ? it.note || `مدفوع بالزيادة (${formatCurrency(it.computedNet)})`
                          : it.note || 'متبقي مستحق'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* الأرصدة المرحلة تلقائياً */}
          <div className="p-4 rounded-control border border-line space-y-2 text-xs">
            <h3 className="font-black text-ink-strong">الأرصدة المرحّلة تلقائياً للشهر الجديد</h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
              <div className="p-3 rounded-control bg-surface-alt">
                <span className="text-ink-muted block">قيمة المخزون ({formatNumber(carryForward.stockTotalUnits)} قطعة)</span>
                <span className="font-mono font-black text-sm text-ink-strong">
                  {formatCurrency(carryForward.stockKnownCostValue)}
                </span>
              </div>
              <div className="p-3 rounded-control bg-surface-alt">
                <span className="text-ink-muted block">أرصدة الموردين المستحقة</span>
                <span className="font-mono font-black text-sm text-ink-strong">
                  {formatCurrency(carryForward.suppliersOwedTotal)}
                </span>
              </div>
              <div className="p-3 rounded-control bg-surface-alt">
                <span className="text-ink-muted block">أرصدة سلف الموظفين</span>
                <span className="font-mono font-black text-sm text-ink-strong">
                  {formatCurrency(carryForward.employeeAdvancesBalance)}
                </span>
              </div>
            </div>
          </div>

          {/* ملخص الإقفالات اليومية للشهر */}
          {monthDailyCloses.length > 0 && (
            <div>
              <h3 className="text-sm font-black text-ink-strong mb-2">
                ملخص الإقفالات اليومية المعتمدة خلال الشهر ({monthDailyCloses.length} يوم)
              </h3>
              <table className="w-full text-right text-xs border border-line">
                <thead className="bg-surface-alt text-ink font-bold border-b border-line">
                  <tr>
                    <th className="p-2.5">التاريخ</th>
                    <th className="p-2.5 text-center">الطلبات</th>
                    <th className="p-2.5 text-center">إجمالي المبيعات</th>
                    <th className="p-2.5 text-center">المتوقع</th>
                    <th className="p-2.5 text-center">المعدود</th>
                    <th className="p-2.5 text-center">الفارق</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-divider">
                  {monthDailyCloses.map((d) => (
                    <tr key={d.id}>
                      <td className="p-2.5 font-mono font-bold">{d.closeDate}</td>
                      <td className="p-2.5 text-center font-mono">{d.orderCount}</td>
                      <td className="p-2.5 text-center font-mono">{formatCurrency(d.grossSales)}</td>
                      <td className="p-2.5 text-center font-mono">{formatCurrency(d.expectedCash)}</td>
                      <td className="p-2.5 text-center font-mono">{formatCurrency(d.countedCash)}</td>
                      <td
                        className={`p-2.5 text-center font-mono font-bold ${
                          d.cashDifference < 0
                            ? 'text-danger-text'
                            : d.cashDifference > 0
                            ? 'text-success'
                            : 'text-ink-muted'
                        }`}
                      >
                        {d.cashDifference < 0
                          ? `عجز ${formatCurrency(d.cashDifference)}`
                          : d.cashDifference > 0
                          ? `زيادة +${formatCurrency(d.cashDifference)}`
                          : 'متطابق'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {data.unknownCostProductsCount > 0 && (
            <div className="p-3 rounded-control bg-warning-bg border border-warning-border text-warning text-xs flex items-start gap-2">
              <AlertTriangle strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                ملاحظة محاسبية: يوجد {data.unknownCostProductsCount} صنف بدون تكلفة شراء مسجلة؛ لم يتم تخمين تكلفتها في هذا التقرير.
              </span>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
