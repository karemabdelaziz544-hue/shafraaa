'use client';

import React from 'react';
import Link from 'next/link';
import {
  TrendingUp,
  DollarSign,
  Receipt,
  Vault,
  Package,
  AlertTriangle,
  ArrowUpRight,
  ArrowDownRight,
  ShoppingCart,
  Boxes,
  ChevronLeft,
  Users,
  Truck,
} from 'lucide-react';
import { useShop } from '@/lib/store/shop-store';
import {
  computeDailyClosePreview,
  computePeriodPnL,
  resolveActivityExpenseAmount,
} from '@/lib/closing';
import { getShopTodayDateKey, toShopDateKey } from '@/lib/timezone';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { DashboardSkeleton } from '@/components/ui/skeleton';
import { AnimatedNumber } from '@/components/motion/animated-number';
import { formatCurrency, formatPercent } from '@/lib/formatters';
import { ICON_TOKENS } from '@/lib/design-tokens';

export default function HomePage() {
  const {
    ownerName,
    shopTimezone,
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
    shippingSettlements,
    supplierPayments,
    employeeTransactions,
    ownerWithdrawals,
    closingAdjustments,
    drawerSessions,
    activeDrawer,
    currentUserName,
    can,
    isInitialLoading,
  } = useShop();

  if (isInitialLoading) {
    return <DashboardSkeleton />;
  }

  // تصفية حركات اليوم حسب المنطقة الزمنية للمحل (Africa/Cairo افتراضياً)
  const todayStr = getShopTodayDateKey(shopTimezone);

  const todaySalesInvoices = salesInvoices.filter(
    (inv) => inv.status !== 'cancelled' && toShopDateKey(inv.createdAt, shopTimezone) === todayStr
  );

  // مجمل ربح وصافي إيراد اليوم من نفس معادلة قائمة الدخل الموحدة (تخصم المرتجعات والخصومات وتعكس تكلفة المرتجع السليم)
  const todayPnL = computePeriodPnL({
    periodMode: 'day',
    periodKey: todayStr,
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
  });
  const todaySalesTotal = todayPnL.netRevenue;
  const todayGrossProfit = todayPnL.grossProfit;

  const todayExpenses = expenses.filter((e) => toShopDateKey(e.date, shopTimezone) === todayStr);
  const todayExpensesTotal = todayExpenses.reduce((sum, e) => {
    const resolved = resolveActivityExpenseAmount(e, monthlySalaryRuns);
    return sum + resolved.amount;
  }, 0);

  // نقدية الدرج الحالية المتوقعة من نفس مصدر الحقيقة الموحد لـ /drawer و /closing/daily (دون تكرار رصيد الافتتاح)
  const activeDrawerDate = activeDrawer ? toShopDateKey(activeDrawer.openedAt, shopTimezone) : null;
  const unifiedDrawerCash =
    activeDrawer && activeDrawerDate
      ? computeDailyClosePreview({
          closeDate: activeDrawerDate,
          timeZone: shopTimezone,
          openingCash: activeDrawer.openingCash,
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
        })
      : null;
  const currentDrawerCash = unifiedDrawerCash ? unifiedDrawerCash.expectedCash : 0;

  // 1. التنبيهات الذكية
  const lowStockProducts = products.filter((p) => p.currentStock <= p.minStockAlert);
  const overCreditCustomers = customers.filter(
    (c) => c.creditLimit > 0 && c.currentBalance > c.creditLimit
  );
  const owedSuppliers = suppliers.filter((s) => s.owedBalance > 0);
  const totalSuppliersOwed = owedSuppliers.reduce((sum, s) => sum + s.owedBalance, 0);

  // آخر العمليات (قيد المرتبات المعتمد يعرض إجمالي الراتب الكامل من نفس مصدر قائمة الدخل)
  const recentActivities = [
    ...salesInvoices.slice(0, 5).map((inv) => ({
      id: inv.id,
      title: `فاتورة بيع #${inv.invoiceNumber}`,
      subtitle: `${inv.customerName} (${inv.items.length} أصناف)`,
      amount: inv.totalAmount,
      type: 'sale',
      time: inv.createdAt,
    })),
    ...expenses.slice(0, 3).map((exp) => {
      const resolved = resolveActivityExpenseAmount(exp, monthlySalaryRuns);
      return {
        id: exp.id,
        title: `مصروف: ${exp.category}`,
        subtitle: resolved.isApprovedSalaryRun
          ? 'مسير مرتبات معتمد (إجمالي الراتب)'
          : exp.type === 'fixed'
          ? 'مصروف ثابت'
          : 'مصروف متغير',
        amount: resolved.amount,
        type: 'expense',
        time: exp.createdAt,
      };
    }),
  ]
    .sort((a, b) => new Date(b.time).getTime() - new Date(a.time).getTime())
    .slice(0, 6);

  return (
    <div className="space-y-6">
      {/* رأس الترحيب والإجراءات السريعة */}
      <div className="shafra-card p-5 sm:p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1">
          <span className="shafra-label">لوحة التحكم الكاملة</span>
          <h1 className="text-page-title font-bold text-ink-strong">
            أهلًا يا {currentUserName || ownerName}، يوم موفق في تجارتك
          </h1>
          <p className="text-sm text-ink-muted max-w-xl">
            كل عمليات محلك تحت سيطرتك المباشرة: مبيعات، تكلفة حقيقية، مخزون دقيق، وتقفيل الدرج بالجنيه المصري.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          {can('pos.view') && can('pos.create') && (
            <Link href="/sales/new">
              <Button size="md" variant="primary">
                <ShoppingCart strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
                <span>فاتورة بيع سريعة</span>
              </Button>
            </Link>
          )}
          {can('drawer.view') && (
            <Link href="/drawer">
              <Button size="md" variant="secondary">
                <Vault strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-primary" />
                <span>{activeDrawer ? 'إدارة الدرج' : 'فتح الوردية'}</span>
              </Button>
            </Link>
          )}
        </div>
      </div>

      {/* صف الإحصائيات الرئيسي: بطاقة مميزة بتدرج برتقالي + البطاقات البيضاء */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-6">
        {/* 1. مبيعات اليوم (البطاقة المميزة بالتدرج البرتقالي ونص أبيض) */}
        <div className="shafra-stat-highlight p-5 sm:p-6 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-label font-semibold uppercase tracking-label text-primary-fg/85">
              مبيعات اليوم
            </span>
            <div className="w-9 h-9 rounded-control bg-primary-fg/15 text-primary-fg flex items-center justify-center shrink-0">
              <TrendingUp strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl sm:text-3xl font-bold text-primary-fg tracking-tight">
            <AnimatedNumber value={todaySalesTotal} />
          </div>
          <p className="text-label text-primary-fg/85">
            عدد الفواتير: <span className="font-bold text-primary-fg">{todaySalesInvoices.length}</span>
          </p>
        </div>

        {/* 2. مجمل الربح أو الأصناف المتوفرة */}
        {can('finance.view_cost_profit') ? (
          <Card>
            <CardContent className="p-5 sm:p-6 flex flex-col justify-between gap-3 h-full">
              <div className="flex items-center justify-between gap-2">
                <span className="shafra-label">مجمل ربح اليوم</span>
                <div className="w-9 h-9 rounded-control bg-success-bg text-success flex items-center justify-center shrink-0">
                  <DollarSign strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
                </div>
              </div>
              <div className="text-2xl sm:text-3xl font-bold text-ink-kpi tracking-tight">
                <AnimatedNumber value={todayGrossProfit} />
              </div>
              <p className="text-label text-ink-muted">
                الهامش:{' '}
                <span className="font-semibold text-success">
                  {todaySalesTotal > 0 ? formatPercent((todayGrossProfit / todaySalesTotal) * 100) : '0%'}
                </span>
              </p>
            </CardContent>
          </Card>
        ) : (
          <Card>
            <CardContent className="p-5 sm:p-6 flex flex-col justify-between gap-3 h-full">
              <div className="flex items-center justify-between gap-2">
                <span className="shafra-label">الأصناف المتوفرة</span>
                <div className="w-9 h-9 rounded-control bg-surface-alt text-ink-strong flex items-center justify-center shrink-0">
                  <Package strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
                </div>
              </div>
              <div className="text-2xl sm:text-3xl font-bold text-ink-kpi tracking-tight">
                <AnimatedNumber value={products.length} formatter={(n) => `${Math.round(n)} صنف`} />
              </div>
              <p className="text-label text-ink-muted">
                نواقص: <span className="font-semibold text-warning">{lowStockProducts.length}</span>
              </p>
            </CardContent>
          </Card>
        )}

        {/* 3. مصروفات اليوم */}
        <Card>
          <CardContent className="p-5 sm:p-6 flex flex-col justify-between gap-3 h-full">
            <div className="flex items-center justify-between gap-2">
              <span className="shafra-label">مصروفات اليوم</span>
              <div className="w-9 h-9 rounded-control bg-danger-bg text-danger-text flex items-center justify-center shrink-0">
                <Receipt strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
              </div>
            </div>
            <div className="text-2xl sm:text-3xl font-bold text-ink-kpi tracking-tight">
              <AnimatedNumber value={todayExpensesTotal} />
            </div>
            <p className="text-label text-ink-muted">
              عدد البنود: <span className="font-semibold text-ink-strong">{todayExpenses.length} مصروفات</span>
            </p>
          </CardContent>
        </Card>

        {/* 4. نقدية الدرج الحالي */}
        <Card>
          <CardContent className="p-5 sm:p-6 flex flex-col justify-between gap-3 h-full">
            <div className="flex items-center justify-between gap-2">
              <span className="shafra-label">نقدية الدرج (كاش)</span>
              <div className="w-9 h-9 rounded-control bg-primary-tint text-primary flex items-center justify-center shrink-0">
                <Vault strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
              </div>
            </div>
            <div className="text-2xl sm:text-3xl font-bold text-ink-kpi tracking-tight">
              <AnimatedNumber value={currentDrawerCash} />
            </div>
            <p className="text-label text-ink-muted flex items-center gap-1">
              الحالة:{' '}
              {activeDrawer ? (
                <span className="text-success font-semibold">مفتوح ومسجل</span>
              ) : (
                <span className="text-warning font-semibold">مقفل</span>
              )}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* شريط التنبيهات الذكية */}
      {(lowStockProducts.length > 0 || overCreditCustomers.length > 0 || owedSuppliers.length > 0) && (
        <div className="space-y-3">
          <h3 className="shafra-label flex items-center gap-2">
            <AlertTriangle strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-primary" />
            <span>تنبيهات المحل العاجلة</span>
          </h3>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {lowStockProducts.length > 0 ? (
              <Link href="/products?filter=low-stock">
                <div className="shafra-card p-4 hover:border-primary transition-colors flex items-start gap-3">
                  <div className="w-9 h-9 rounded-control bg-primary-tint text-primary flex items-center justify-center shrink-0">
                    <Boxes strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-bold text-ink-strong">نواقص المخزون</p>
                    <p className="text-label text-ink-muted truncate mt-0.5">
                      {lowStockProducts.length} أصناف وصلت أو نزلت عن حد الطلب
                    </p>
                  </div>
                </div>
              </Link>
            ) : null}

            {overCreditCustomers.length > 0 ? (
              <Link href="/customers">
                <div className="shafra-card p-4 hover:border-danger-border transition-colors flex items-start gap-3">
                  <div className="w-9 h-9 rounded-control bg-danger-bg text-danger-text flex items-center justify-center shrink-0">
                    <Users strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-bold text-ink-strong">تجاوز حد الائتمان</p>
                    <p className="text-label text-danger-text truncate mt-0.5">
                      {overCreditCustomers.length} عميل تجاوزوا سقف الدين المسموح
                    </p>
                  </div>
                </div>
              </Link>
            ) : null}

            {owedSuppliers.length > 0 ? (
              <Link href="/suppliers">
                <div className="shafra-card p-4 hover:border-info-border transition-colors flex items-start gap-3">
                  <div className="w-9 h-9 rounded-control bg-info-bg text-info flex items-center justify-center shrink-0">
                    <Truck strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-bold text-ink-strong">مستحقات الموردين</p>
                    <p className="text-label text-ink-muted truncate mt-0.5">
                      إجمالي {formatCurrency(totalSuppliersOwed)} لـ {owedSuppliers.length} موردين
                    </p>
                  </div>
                </div>
              </Link>
            ) : null}
          </div>
        </div>
      )}

      {/* بطاقة تفصيلية دائمة لنواقص المخزون */}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between w-full gap-3 flex-wrap">
            <CardTitle className="flex items-center gap-2">
              <Boxes
                strokeWidth={ICON_TOKENS.strokeWidth}
                className={`w-5 h-5 ${lowStockProducts.length > 0 ? 'text-primary' : 'text-success'}`}
              />
              <span>بطاقة تنبيه نواقص المخزون</span>
              <Badge variant={lowStockProducts.length > 0 ? 'pending' : 'paid'}>
                {lowStockProducts.length > 0 ? `${lowStockProducts.length} صنف ناقص` : 'المخزون آمن'}
              </Badge>
            </CardTitle>
            <Link href="/products?filter=low-stock" className="text-label text-primary font-semibold hover:underline">
              عرض الكل
            </Link>
          </div>
        </CardHeader>
        <CardContent>
          {lowStockProducts.length === 0 ? (
            <p className="text-sm text-success font-medium">
              جميع الأصناف المتوفرة تتجاوز حد التنبيه الأدنى حالياً.
            </p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {lowStockProducts.slice(0, 6).map((prod) => (
                <Link
                  key={prod.id}
                  href="/products?filter=low-stock"
                  className="p-3 rounded-control bg-surface-alt border border-line hover:border-primary transition-colors flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-ink-strong truncate">{prod.name}</p>
                    <p className="text-label text-ink-muted">
                      حد التنبيه: {prod.minStockAlert} {prod.unit}
                    </p>
                  </div>
                  <Badge variant={prod.currentStock <= 0 ? 'cancelled' : 'pending'} className="shrink-0 font-mono">
                    متاح: {prod.currentStock}
                  </Badge>
                </Link>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* شبكة الإجراءات السريعة */}
      <div className="space-y-3">
        <h3 className="shafra-label">إجراءات سريعة</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-5 gap-3">
          {can('pos.view') && can('pos.create') && (
            <Link href="/sales/new">
              <Button
                variant="secondary"
                className="w-full h-20 flex-col gap-2 bg-surface hover:border-primary hover:bg-primary-tint/50 rounded-card"
              >
                <ShoppingCart strokeWidth={ICON_TOKENS.strokeWidth} className="w-5 h-5 text-primary" />
                <span className="text-label font-semibold">فاتورة بيع</span>
              </Button>
            </Link>
          )}

          {can('products.view') && (
            <Link href="/products">
              <Button
                variant="secondary"
                className="w-full h-20 flex-col gap-2 bg-surface hover:border-primary hover:bg-primary-tint/50 rounded-card"
              >
                <Package strokeWidth={ICON_TOKENS.strokeWidth} className="w-5 h-5 text-ink-strong" />
                <span className="text-label font-semibold">إضافة صنف</span>
              </Button>
            </Link>
          )}

          {can('expenses.view') && (
            <Link href="/expenses">
              <Button
                variant="secondary"
                className="w-full h-20 flex-col gap-2 bg-surface hover:border-primary hover:bg-primary-tint/50 rounded-card"
              >
                <Receipt strokeWidth={ICON_TOKENS.strokeWidth} className="w-5 h-5 text-danger-text" />
                <span className="text-label font-semibold">صرف مصروف</span>
              </Button>
            </Link>
          )}

          {can('inventory.view') && (
            <Link href="/inventory">
              <Button
                variant="secondary"
                className="w-full h-20 flex-col gap-2 bg-surface hover:border-primary hover:bg-primary-tint/50 rounded-card"
              >
                <Boxes strokeWidth={ICON_TOKENS.strokeWidth} className="w-5 h-5 text-success" />
                <span className="text-label font-semibold">جرد المخزن</span>
              </Button>
            </Link>
          )}

          {can('drawer.view') && (
            <Link href="/drawer">
              <Button
                variant="secondary"
                className="w-full h-20 flex-col gap-2 bg-surface hover:border-primary hover:bg-primary-tint/50 rounded-card"
              >
                <Vault strokeWidth={ICON_TOKENS.strokeWidth} className="w-5 h-5 text-primary" />
                <span className="text-label font-semibold">تقفيل الدرج</span>
              </Button>
            </Link>
          )}
        </div>
      </div>

      {/* بطاقة جدول آخر العمليات الفورية */}
      <Card>
        <CardHeader>
          <div>
            <p className="shafra-label">النشاط الأخير</p>
            <CardTitle className="mt-0.5">آخر العمليات الفورية</CardTitle>
          </div>
          <Link href="/sales">
            <Button variant="ghost" size="sm" className="text-primary">
              <span>عرض كل الفواتير</span>
              <ChevronLeft strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
            </Button>
          </Link>
        </CardHeader>
        <CardContent className="p-0">
          {recentActivities.length === 0 ? (
            <div className="p-8 text-center text-ink-muted text-sm">
              لا توجد عمليات مسجلة اليوم حتى الآن. ابدأ بإنشاء فاتورة بيع جديدة!
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-right text-sm">
                <thead>
                  <tr>
                    <th className="px-5 py-3">العملية</th>
                    <th className="px-5 py-3">النوع</th>
                    <th className="px-5 py-3">الوقت</th>
                    <th className="px-5 py-3 text-left">القيمة</th>
                  </tr>
                </thead>
                <tbody>
                  {recentActivities.map((act) => (
                    <tr key={act.id}>
                      <td className="px-5 py-3.5">
                        <div className="flex items-center gap-3">
                          <div
                            className={`w-9 h-9 rounded-control flex items-center justify-center shrink-0 ${
                              act.type === 'sale'
                                ? 'bg-success-bg text-success'
                                : 'bg-danger-bg text-danger-text'
                            }`}
                          >
                            {act.type === 'sale' ? (
                              <ArrowDownRight strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
                            ) : (
                              <ArrowUpRight strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
                            )}
                          </div>
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-ink-strong truncate">{act.title}</p>
                            <p className="text-label text-ink-muted truncate">{act.subtitle}</p>
                          </div>
                        </div>
                      </td>
                      <td className="px-5 py-3.5">
                        <Badge variant={act.type === 'sale' ? 'paid' : 'cancelled'}>
                          {act.type === 'sale' ? 'بيع' : 'مصروف'}
                        </Badge>
                      </td>
                      <td className="px-5 py-3.5 text-label text-ink-muted whitespace-nowrap">
                        {new Date(act.time).toLocaleTimeString('ar-EG', {
                          timeZone: shopTimezone,
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </td>
                      <td className="px-5 py-3.5 text-left whitespace-nowrap">
                        <span
                          className={`text-sm font-bold font-mono ${
                            act.type === 'sale' ? 'text-success' : 'text-danger-text'
                          }`}
                        >
                          {act.type === 'sale' ? '+' : '-'}
                          {formatCurrency(act.amount)}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
