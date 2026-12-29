'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import * as XLSX from 'xlsx';
import {
  BarChart3,
  Download,
  Calendar,
  DollarSign,
  Package,
  Printer,
} from 'lucide-react';
import { useShop } from '@/lib/store/shop-store';
import { summarizeWithdrawalsByOwner } from '@/lib/owners';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Skeleton, FormReportSkeleton } from '@/components/ui/skeleton';
import { AnimatedNumber } from '@/components/motion/animated-number';
import { computePeriodPnL, round2 } from '@/lib/closing';
import { getShopCurrentMonthKey, toShopDateKey, toShopMonthKey } from '@/lib/timezone';
import { formatCurrency, formatUserGreeting } from '@/lib/formatters';
import { triggerPrintDialog, triggerWorkbookDownload } from '@/lib/export-feedback';
import { ICON_TOKENS } from '@/lib/design-tokens';

const Sales7DayChart = dynamic(
  () => import('@/components/reports/sales-7day-chart').then((mod) => mod.Sales7DayChart),
  {
    ssr: false,
    loading: () => <Skeleton className="h-56 w-full rounded-2xl" />,
  }
);

export default function ReportsPage() {
  const {
    currentUserName,
    shopName,
    products,
    customers,
    suppliers,
    salesInvoices,
    salesReturns,
    onlineOrders,
    purchaseInvoices,
    stockMovements,
    expenses,
    expenseCategories,
    monthlySalaryRuns,
    shopOwners,
    ownerWithdrawals,
    drawerSessions = [],
    damagedItems,
    can,
    isInitialLoading,
    shopTimezone,
  } = useShop();
  const canViewCost = can('finance.view_cost_profit');
  const canExport = can('export.data');

  const [selectedPeriod, setSelectedPeriod] = useState<'month' | 'year' | 'all'>('month');
  const [selectedMonth, setSelectedMonth] = useState(() => getShopCurrentMonthKey(shopTimezone));

  // مصدر حقيقة موحّد تماماً مع الإقفال الشهري وقائمة الدخل (يخصم المرتجعات والخصومات ويستخدم COGS المرجح والمرتبات المعتمدة فقط)
  const pnl = useMemo(
    () =>
      computePeriodPnL({
        periodMode: selectedPeriod,
        periodKey: selectedMonth,
        timeZone: shopTimezone,
        products,
        salesInvoices,
        salesReturns,
        onlineOrders,
        purchaseInvoices,
        stockMovements,
        expenses,
        expenseCategories,
        salaryRuns: monthlySalaryRuns,
      }),
    [
      selectedPeriod,
      selectedMonth,
      shopTimezone,
      products,
      salesInvoices,
      salesReturns,
      onlineOrders,
      purchaseInvoices,
      stockMovements,
      expenses,
      expenseCategories,
      monthlySalaryRuns,
    ]
  );

  if (isInitialLoading) {
    return <FormReportSkeleton />;
  }

  const filteredSales = salesInvoices.filter((inv) => {
    if (inv.status === 'cancelled') return false;
    if (selectedPeriod === 'all') return true;
    const m = toShopMonthKey(inv.createdAt, shopTimezone);
    if (selectedPeriod === 'month') return m === selectedMonth;
    return m.startsWith(selectedMonth.slice(0, 4));
  });

  const filteredWithdrawals = ownerWithdrawals.filter((w) => {
    if (selectedPeriod === 'all') return true;
    if (selectedPeriod === 'month') return w.date.startsWith(selectedMonth);
    return w.date.startsWith(selectedMonth.slice(0, 4));
  });

  const filteredDamaged = damagedItems.filter((d) => {
    if (selectedPeriod === 'all') return true;
    if (selectedPeriod === 'month') return d.date.startsWith(selectedMonth);
    return d.date.startsWith(selectedMonth.slice(0, 4));
  });

  const totalSalesRevenue = pnl.netRevenue;
  const totalCostOfGoodsSold = pnl.cogs;
  const totalGrossProfit = pnl.grossProfit;
  const variableExpenses = pnl.variableCosts;
  const fixedExpenses = pnl.fixedCosts;
  const totalExpenses = round2(variableExpenses + fixedExpenses);
  const totalDamagedLoss = pnl.damagesLossAtCost;
  const netProfitResult = {
    netProfit: pnl.netProfit,
    totalExpenses,
  };
  const totalWithdrawals = filteredWithdrawals.reduce((sum, w) => sum + w.amount, 0);
  const withdrawalsBreakdown = useMemo(
    () => summarizeWithdrawalsByOwner(shopOwners || [], filteredWithdrawals),
    [shopOwners, filteredWithdrawals]
  );

  const totalStockCostValue = products.reduce(
    (sum, p) => sum + p.currentStock * (p.costPrice + p.extraCost),
    0
  );
  const totalCustomerDebt = customers.reduce((sum, c) => sum + c.currentBalance, 0);
  const totalSupplierOwed = suppliers.reduce((sum, s) => sum + s.owedBalance, 0);

  const productSalesMap: Record<
    string,
    { id: string; name: string; quantity: number; revenue: number; unit: string }
  > = {};
  filteredSales.forEach((inv) => {
    inv.items.forEach((item) => {
      if (!productSalesMap[item.productId]) {
        const prod = products.find((pr) => pr.id === item.productId);
        productSalesMap[item.productId] = {
          id: item.productId,
          name: item.productName,
          quantity: 0,
          revenue: 0,
          unit: prod?.unit?.trim() || 'قطعة',
        };
      }
      productSalesMap[item.productId].quantity += item.quantity;
      productSalesMap[item.productId].revenue += item.lineTotal;
    });
  });

  const topSellingProducts = Object.values(productSalesMap)
    .sort((a, b) => b.quantity - a.quantity)
    .slice(0, 5);

  const last7Days: { date: string; label: string; total: number }[] = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86400000);
    const dateStr = toShopDateKey(d, shopTimezone);
    const dayLabel = d.toLocaleDateString('ar-EG', {
      timeZone: shopTimezone,
      weekday: 'short',
    });
    const dayTotal = salesInvoices
      .filter((inv) => inv.status !== 'cancelled' && toShopDateKey(inv.createdAt, shopTimezone) === dateStr)
      .reduce((sum, inv) => sum + inv.totalAmount, 0);
    last7Days.push({ date: dateStr, label: dayLabel, total: dayTotal });
  }

  const maxDailySales = Math.max(...last7Days.map((d) => d.total), 100);

  const [exportFeedback, setExportFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const handlePrintReport = () => {
    setExportFeedback({ ok: true, text: 'جاري فتح نافذة الطباعة / حفظ PDF...' });
    const res = triggerPrintDialog('التقرير المالي');
    setExportFeedback({ ok: res.ok, text: res.message });
  };

  const exportToExcel = () => {
    const wb = XLSX.utils.book_new();

    const incomeStatementData = [
      { 'البيان': 'إجمالي إيراد المبيعات', 'المبلغ (ج.م)': totalSalesRevenue },
      ...(canViewCost
        ? [
          { 'البيان': 'تكلفة البضاعة المباعة (COGS)', 'المبلغ (ج.م)': totalCostOfGoodsSold },
          { 'البيان': 'مجمل ربح النشاط', 'المبلغ (ج.م)': totalGrossProfit },
        ]
        : []),
      { 'البيان': 'المصروفات المتغيرة', 'المبلغ (ج.م)': variableExpenses },
      { 'البيان': 'المصروفات الثابتة (تخصم مرة للفترة)', 'المبلغ (ج.م)': fixedExpenses },
      ...(canViewCost
        ? [
          { 'البيان': 'خسائر الهالك والتوالف (بسعر التكلفة)', 'المبلغ (ج.م)': totalDamagedLoss },
          { 'البيان': 'صافي الربح الفعلي', 'المبلغ (ج.م)': netProfitResult.netProfit },
        ]
        : []),
      { 'البيان': 'مسحوبات الملاك - لا تخصم من الأرباح', 'المبلغ (ج.م)': totalWithdrawals },
      ...withdrawalsBreakdown.byOwner.map((row) => ({
        'البيان': `مسحوبات المالك: ${row.ownerName} (${row.count} عملية)`,
        'المبلغ (ج.م)': row.total,
      })),
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(incomeStatementData), 'قائمة الدخل والأرباح');

    if (filteredDamaged.length > 0) {
      const damagedExport = filteredDamaged.map((d) => ({
        'اسم الصنف': d.productName,
        'الكمية': d.quantity,
        ...(canViewCost
          ? {
            'تكلفة الوحدة': d.unitCost,
            'إجمالي الخسارة': d.totalLoss,
          }
          : {}),
        'سبب الهلاك': d.reason,
        'التاريخ': d.date,
        'ملاحظات': d.notes || '',
      }));
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(damagedExport), 'الهالك والتوالف');
    }

    const salesExport = filteredSales.map((inv) => ({
      'رقم الفاتورة': inv.invoiceNumber,
      'العميل': inv.customerName,
      'طريقة الدفع': inv.paymentMethod === 'pending' ? 'معلقة' : inv.paymentMethod,
      'إجمالي الفاتورة': inv.totalAmount,
      ...(canViewCost
        ? {
          'التكلفة': inv.totalCost,
          'مجمل الربح': inv.grossProfit,
        }
        : {}),
      'المدفوع':
        inv.paymentMethod === 'pending'
          ? Number(Math.max(0, inv.totalAmount - inv.remainingAmount).toFixed(2))
          : inv.paidAmount,
      'المتبقي (دين)': inv.remainingAmount,
      'التاريخ': inv.createdAt,
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(salesExport), 'فواتير المبيعات');

    if (drawerSessions.length > 0) {
      const drawersExport = drawerSessions.map((d) => ({
        'رقم الجلسة': d.sessionNumber,
        'الحالة': d.status === 'open' ? 'مفتوحة' : 'مغلقة',
        'تاريخ الفتح': d.openedAt,
        'تاريخ الإغلاق': d.closedAt || '',
        'رصيد الافتتاح': d.openingCash,
        'المبيعات النقدية': d.cashSales,
        'سداد ديون العملاء': d.cashDebtPayments,
        'المرتجعات النقدية': d.cashReturns,
        'مدفوعات الموردين': d.cashSupplierPayments,
        'المصروفات النقدية': d.cashExpenses,
        'مسحوبات المالك': d.cashWithdrawals,
        'سلف ورواتب الموظفين': d.cashEmployeePayments || 0,
        'النقدية المتوقعة': d.expectedCash,
        'النقدية الفعلية': d.actualCash ?? '',
        'الفارق': d.difference ?? '',
        'المحافظ': d.walletTotal,
        'إنستاباي': d.instapayTotal,
      }));
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(drawersExport), 'جلسات الدرج');
    }

    const res = triggerWorkbookDownload(
      XLSX,
      wb,
      `تقرير_${shopName.replace(/\s+/g, '_')}_${selectedMonth}.xlsx`
    );
    setExportFeedback({ ok: res.ok, text: res.message });
  };

  return (
    <div className="space-y-6">
      {/* رأس الصفحة وأزرار التصدير والطباعة */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2 border-b border-line">
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-ink-strong flex items-center gap-2">
            <BarChart3 strokeWidth={ICON_TOKENS.strokeWidth} className="w-6 h-6 text-truffle dark:text-flame" />
            <span>التقارير المالية وصافي الأرباح - {shopName}</span>
          </h1>
          <p className="text-xs text-ink-muted">
            {shopName} • {formatUserGreeting(currentUserName)} - تقارير دقيقة بالجنيه المصري تفرق تماماً بين النقدية والأرباح
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap no-print">
          {products.length > 0 && (
            <Link href={`/reports/products/${products[0].id}`}>
              <Button variant="outline" size="md" className="gap-1.5">
                <Package strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-primary" />
                <span>تقرير حركة منتج تفصيلي</span>
              </Button>
            </Link>
          )}
          {canExport && (
            <>
              <Button variant="outline" size="md" onClick={handlePrintReport} className="gap-1.5">
                <Printer strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
                <span>طباعة PDF</span>
              </Button>
              <Button variant="primary" size="md" onClick={exportToExcel} className="gap-1.5">
                <Download strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
                <span>تصدير إكسيل (XLSX)</span>
              </Button>
            </>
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
          <span>{exportFeedback.text}</span>
          <button
            type="button"
            onClick={() => setExportFeedback(null)}
            className="text-xs font-bold underline underline-offset-2 shrink-0"
          >
            إخفاء
          </button>
        </div>
      )}

      {/* شريط اختيار الفترة */}
      <div className="bg-surface p-3.5 rounded-2xl border border-line flex flex-wrap items-center justify-between gap-3 no-print">
        <div className="flex items-center gap-2">
          <Calendar strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-ink-muted" />
          <span className="text-xs font-bold text-ink">فترة التقرير:</span>
          <input
            type="month"
            value={selectedMonth}
            onChange={(e) => setSelectedMonth(e.target.value)}
            className="h-9 px-3 text-xs border border-line rounded-lg bg-surface-alt text-ink-strong font-bold focus:outline-none focus:border-flame"
          />
        </div>

        <div className="flex items-center gap-1.5">
          <button
            onClick={() => setSelectedPeriod('month')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors ${selectedPeriod === 'month'
              ? 'bg-primary text-primary-fg border-flame'
              : 'bg-surface-alt text-ink border-line hover:bg-oatmeal/50'
              }`}
          >
            شهري ({selectedMonth})
          </button>
          <button
            onClick={() => setSelectedPeriod('year')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors ${selectedPeriod === 'year'
              ? 'bg-primary text-primary-fg border-flame'
              : 'bg-surface-alt text-ink border-line hover:bg-oatmeal/50'
              }`}
          >
            سنوي ({selectedMonth.slice(0, 4)})
          </button>
          <button
            onClick={() => setSelectedPeriod('all')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors ${selectedPeriod === 'all'
              ? 'bg-primary text-primary-fg border-flame'
              : 'bg-surface-alt text-ink border-line hover:bg-oatmeal/50'
              }`}
          >
            شامل كل الفترات
          </button>
        </div>
      </div>

      {/* البطاقات المالية الكبرى: صافي الربح وقائمة الدخل */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        {canViewCost && (
          <Card className="bg-gradient-to-br from-abyssal to-fantastic text-palladian border-abyssal shadow-elevated sm:col-span-2 lg:col-span-1">
            <CardContent className="p-5">
              <span className="text-xs font-bold text-oatmeal block mb-1">
                صافي الربح الفعلي للفترة
              </span>
              <div className="text-2xl sm:text-3xl font-black font-mono text-flame">
                <AnimatedNumber value={netProfitResult.netProfit} />
              </div>
              <p className="text-[11px] text-oatmeal mt-2">
                مجمل الربح - المصروفات - خسائر الهالك
              </p>
            </CardContent>
          </Card>
        )}

        <Card>
          <CardContent className="p-5">
            <span className="text-xs font-bold text-ink-muted block mb-1">صافي إيراد المبيعات</span>
            <div className="text-2xl font-black text-ink-kpi font-mono">
              <AnimatedNumber value={totalSalesRevenue} />
            </div>
            <p className="text-xs text-ink-muted mt-1">
              إجمالي: {formatCurrency(pnl.grossSales)} • مرتجعات وخصومات: -{formatCurrency(pnl.returnsAndDiscounts)}
            </p>
          </CardContent>
        </Card>

        {canViewCost && (
          <Card>
            <CardContent className="p-5">
              <span className="text-xs font-bold text-ink-muted block mb-1">
                تكلفة البضاعة المباعة (COGS)
              </span>
              <div className="text-2xl font-black text-ink-kpi font-mono">
                <AnimatedNumber value={totalCostOfGoodsSold} />
              </div>
              <p className="text-xs text-ink-muted mt-1">
                مجمل الربح: <span className="font-bold text-success">{formatCurrency(totalGrossProfit)}</span>
              </p>
            </CardContent>
          </Card>
        )}

        <Card>
          <CardContent className="p-5">
            <span className="text-xs font-bold text-ink-muted block mb-1">إجمالي المصروفات</span>
            <div className="text-2xl font-black text-danger-text font-mono">
              <AnimatedNumber value={netProfitResult.totalExpenses} />
            </div>
            <p className="text-xs text-ink-muted mt-1">
              ثابتة: {fixedExpenses} | متغيرة: {variableExpenses}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-5">
            <span className="text-xs font-bold text-ink-muted block mb-1">خسائر الهالك والتوالف</span>
            <div className="text-2xl font-black text-warning font-mono">
              <AnimatedNumber value={totalDamagedLoss} />
            </div>
            <p className="text-xs text-ink-muted mt-1">
              عدد البنود: {filteredDamaged.length} بند
            </p>
          </CardContent>
        </Card>
      </div>

      {/* رسم بياني محمّل كسولاً لمبيعات آخر 7 أيام */}
      <Sales7DayChart days={last7Days} maxDailySales={maxDailySales} />

      {/* قائمتان متجاورتان */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-bold flex items-center gap-2">
              <Package strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-truffle dark:text-flame" />
              <span>الأصناف الأكثر مبيعاً وطلباً</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            {topSellingProducts.length === 0 ? (
              <div className="p-8 text-center text-ink-muted text-xs">
                لا توجد مبيعات مسجلة في هذه الفترة.
              </div>
            ) : (
              <div className="divide-y divide-divider">
                {topSellingProducts.map((p, idx) => (
                  <div key={idx} className="p-3.5 flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <span className="w-6 h-6 rounded-full bg-flame/25 text-ink-strong font-bold text-xs flex items-center justify-center">
                        {idx + 1}
                      </span>
                      <div>
                        <Link
                          href={`/reports/products/${p.id}`}
                          className="text-xs font-bold text-ink-strong hover:text-primary transition-colors block"
                        >
                          {p.name}
                        </Link>
                        <p className="text-[10px] text-ink-muted">الكمية المباعة: {p.quantity} {p.unit}</p>
                      </div>
                    </div>
                    <span className="font-black text-xs font-mono text-danger-text dark:text-flame">
                      {formatCurrency(p.revenue)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-bold flex items-center gap-2">
              <DollarSign strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-success" />
              <span>ملخص الأصول والديون والمسحوبات</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="p-4 space-y-3 text-xs">
            {canViewCost && (
              <div className="p-3 rounded-xl bg-surface-alt border border-line flex items-center justify-between">
                <span className="text-ink font-medium">قيمة بضاعة المخزن (بسعر التكلفة):</span>
                <span className="font-black font-mono text-ink-strong">{formatCurrency(totalStockCostValue)}</span>
              </div>
            )}

            <div className="p-3 rounded-xl bg-danger-bg flex items-center justify-between border border-danger-border">
              <span className="text-danger-text font-medium">ديون العملاء لنا في السوق (آجل):</span>
              <span className="font-black font-mono text-danger-text">{formatCurrency(totalCustomerDebt)}</span>
            </div>

            <div className="p-3 rounded-xl bg-info-bg flex items-center justify-between border border-info-border">
              <span className="text-ink-strong font-medium">مستحقات الموردين علينا (دين):</span>
              <span className="font-black font-mono text-ink-strong">{formatCurrency(totalSupplierOwed)}</span>
            </div>

            <div className="p-3 rounded-xl bg-warning-bg border border-warning-border space-y-2.5">
              <div className="flex items-center justify-between">
                <div>
                  <span className="text-ink-strong font-medium block">مسحوبات الملاك:</span>
                  <span className="text-[10px] text-warning">لا تعتبر مصروفاً ولا تخصم من الأرباح</span>
                </div>
                <span className="font-black font-mono text-warning">{formatCurrency(totalWithdrawals)}</span>
              </div>

              {withdrawalsBreakdown.byOwner.length === 0 ? (
                <p className="text-[11px] text-ink-muted pt-2 border-t border-warning-border/60">
                  لا توجد مسحوبات مسجلة خلال هذه الفترة.
                </p>
              ) : (
                <div className="pt-2 border-t border-warning-border/60 space-y-1.5">
                  <div className="grid grid-cols-12 text-[10px] font-bold text-ink-muted px-1">
                    <span className="col-span-6">المالك</span>
                    <span className="col-span-2 text-center">العدد</span>
                    <span className="col-span-4 text-left">الإجمالي</span>
                  </div>
                  {withdrawalsBreakdown.byOwner.map((row) => (
                    <div
                      key={row.ownerId}
                      className="grid grid-cols-12 items-center text-[11px] bg-surface/70 rounded-lg px-2 py-1.5 border border-warning-border/40"
                    >
                      <span className="col-span-6 font-bold text-ink-strong truncate">{row.ownerName}</span>
                      <span className="col-span-2 text-center font-mono text-ink-muted">{row.count}</span>
                      <span className="col-span-4 text-left font-mono font-bold text-warning">
                        {formatCurrency(row.total)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
