'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import * as XLSX from 'xlsx';
import {
  ArrowRight,
  BarChart3,
  Download,
  Printer,
  Package,
  ArrowDownLeft,
  ArrowUpRight,
  RotateCcw,
  Boxes,
  ExternalLink,
  AlertOctagon,
} from 'lucide-react';
import { useShop } from '@/lib/store/shop-store';
import {
  MOVEMENT_TYPE_META,
  buildProductSalesSeries,
  computeProductStockSummary,
  getStockReferenceLink,
  type StockMovementType,
} from '@/lib/stock-ledger';
import { formatArabicDateTime, formatCurrency, formatNumber } from '@/lib/formatters';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { FormReportSkeleton } from '@/components/ui/skeleton';
import { ProductSalesChart } from '@/components/reports/product-sales-chart';
import { ICON_TOKENS } from '@/lib/design-tokens';

type RangeFilter = '14d' | '30d' | '90d' | 'all';

export default function ProductReportPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const { products, stockMovements, purchaseInvoices = [], can, isInitialLoading } = useShop();

  const purchaseInvoiceById = useMemo(
    () => new Map(purchaseInvoices.map((inv) => [inv.id, inv])),
    [purchaseInvoices]
  );
  const stockRefResolver = useMemo(
    () => ({
      purchaseInvoice: (id: string) => purchaseInvoiceById.get(id) || null,
    }),
    [purchaseInvoiceById]
  );

  const canViewCost = can('finance.view_cost_profit');
  const canExport = can('export.data');

  const [rangeFilter, setRangeFilter] = useState<RangeFilter>('all');
  const [granularity, setGranularity] = useState<'day' | 'month'>('day');

  const product = useMemo(
    () => products.find((p) => p.id === params.id) || null,
    [products, params.id]
  );

  const allProductMovements = useMemo(
    () =>
      stockMovements
        .filter((m) => m.productId === params.id)
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()),
    [stockMovements, params.id]
  );

  const rangeMovements = useMemo(() => {
    if (rangeFilter === 'all') return allProductMovements;
    const days = rangeFilter === '14d' ? 14 : rangeFilter === '30d' ? 30 : 90;
    const cutoff = Date.now() - days * 86400000;
    return allProductMovements.filter((m) => new Date(m.createdAt).getTime() >= cutoff);
  }, [allProductMovements, rangeFilter]);

  const summary = useMemo(
    () => computeProductStockSummary(product?.currentStock || 0, rangeMovements),
    [product, rangeMovements]
  );

  const chartSeries = useMemo(
    () => buildProductSalesSeries(allProductMovements, granularity, granularity === 'day' ? 14 : 6),
    [allProductMovements, granularity]
  );

  const breakdownByType = useMemo(() => {
    const types: StockMovementType[] = ['purchase_in', 'sale_out', 'return_in', 'adjustment', 'damage'];
    return types.map((type) => {
      const rows = rangeMovements.filter((m) => m.movementType === type);
      const totalQty = rows.reduce((sum, r) => sum + Math.abs(r.quantityDelta), 0);
      const signedNet = rows.reduce((sum, r) => sum + r.quantityDelta, 0);
      return {
        type,
        meta: MOVEMENT_TYPE_META[type],
        count: rows.length,
        totalQty: Number(totalQty.toFixed(2)),
        signedNet: Number(signedNet.toFixed(2)),
      };
    });
  }, [rangeMovements]);

  if (isInitialLoading) {
    return <FormReportSkeleton />;
  }

  if (!product) {
    return (
      <Card>
        <CardContent className="p-10 text-center space-y-4">
          <Package strokeWidth={ICON_TOKENS.strokeWidth} className="w-10 h-10 text-ink-muted mx-auto" />
          <h2 className="text-lg font-bold text-ink-strong">الصنف غير موجود</h2>
          <Link href="/reports">
            <Button variant="primary" size="md">
              العودة للتقارير
            </Button>
          </Link>
        </CardContent>
      </Card>
    );
  }

  const unitCost = Number((product.costPrice + product.extraCost).toFixed(2));
  const stockValueAtCost = Number((product.currentStock * unitCost).toFixed(2));
  const estimatedSalesRevenue = Number((summary.totalSold * product.salePrice).toFixed(2));
  const totalPurchasesCost = rangeMovements
    .filter((m) => m.movementType === 'purchase_in')
    .reduce((sum, m) => sum + Math.abs(m.quantityDelta) * (m.unitCost ?? unitCost), 0);

  const maxBreakdownQty = Math.max(...breakdownByType.map((b) => b.totalQty), 1);

  const handleExportExcel = () => {
    const wb = XLSX.utils.book_new();
    const summarySheet = [
      { البيان: 'اسم الصنف', القيمة: product.name },
      { البيان: 'الباركود', القيمة: product.barcode || '—' },
      { البيان: 'القسم', القيمة: product.category },
      { البيان: 'إجمالي الوارد', القيمة: summary.totalIn },
      { البيان: 'توريد المشتريات', القيمة: summary.totalReceived },
      { البيان: 'إجمالي الوحدات المباعة', القيمة: summary.totalSold },
      { البيان: 'المرتجع السليم', القيمة: summary.totalReturned },
      { البيان: 'الهالك والتوالف', القيمة: summary.totalDamaged },
      { البيان: 'الرصيد الحالي', القيمة: product.currentStock },
      ...(canViewCost
        ? [
            { البيان: 'تكلفة الوحدة', القيمة: unitCost },
            { البيان: 'قيمة المخزون الحالي بالتكلفة', القيمة: stockValueAtCost },
            { البيان: 'إجمالي تكلفة المشتريات بالفترة', القيمة: Number(totalPurchasesCost.toFixed(2)) },
          ]
        : []),
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summarySheet), 'ملخص الصنف');

    const ledgerRows = rangeMovements.map((m) => ({
      التاريخ: formatArabicDateTime(m.createdAt),
      'نوع الحركة': MOVEMENT_TYPE_META[m.movementType].label,
      وارد: m.quantityDelta > 0 ? m.quantityDelta : 0,
      صادر: m.quantityDelta < 0 ? Math.abs(m.quantityDelta) : 0,
      'الرصيد بعد الحركة': m.balanceAfter,
      ...(canViewCost ? { 'تكلفة الوحدة': m.unitCost ?? '' } : {}),
      المرجع: getStockReferenceLink(m.referenceType, m.referenceId, stockRefResolver).label,
      ملاحظات: m.note || '',
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(ledgerRows), 'سجل الحركات');

    XLSX.writeFile(wb, `تقرير_صنف_${product.name.replace(/\s+/g, '_')}.xlsx`);
  };

  return (
    <div className="space-y-6">
      {/* الرأس واختيار الصنف */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-line">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs text-ink-muted no-print">
            <Link href="/reports" className="hover:text-primary font-semibold inline-flex items-center gap-1">
              <ArrowRight strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
              <span>التقارير</span>
            </Link>
            <span>/</span>
            <Link href={`/products/${product.id}`} className="hover:text-primary font-semibold">
              بطاقة الصنف
            </Link>
            <span>/</span>
            <span className="text-ink-strong font-semibold">تقرير حركة الصنف</span>
          </div>
          <h1 className="text-xl sm:text-2xl font-black text-ink-strong flex items-center gap-2">
            <BarChart3 strokeWidth={ICON_TOKENS.strokeWidth} className="w-6 h-6 text-primary shrink-0" />
            <span>تقرير الصنف الكامل: {product.name}</span>
          </h1>
          <p className="text-xs text-ink-muted">
            تحليل تفصيلي لحركات الوارد والمبيعات بمرور الوقت والإجماليات الكاملة للصنف
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap no-print">
          <select
            aria-label="اختيار صنف آخر"
            value={product.id}
            onChange={(e) => router.push(`/reports/products/${e.target.value}`)}
            className="h-10 px-3 text-xs sm:text-sm font-semibold border border-line rounded-control bg-surface text-ink-strong focus:outline-none focus:border-primary max-w-[240px]"
          >
            {products.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.currentStock} {p.unit})
              </option>
            ))}
          </select>

          <select
            aria-label="نطاق الفترة الزمنية"
            value={rangeFilter}
            onChange={(e) => setRangeFilter(e.target.value as RangeFilter)}
            className="h-10 px-3 text-xs sm:text-sm font-semibold border border-line rounded-control bg-surface text-ink-strong focus:outline-none focus:border-primary"
          >
            <option value="all">كل الفترات</option>
            <option value="14d">آخر 14 يوم</option>
            <option value="30d">آخر 30 يوم</option>
            <option value="90d">آخر 90 يوم</option>
          </select>

          <Button variant="outline" size="sm" onClick={() => window.print()}>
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

      {/* إجماليات الصنف */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 sm:gap-4">
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-xs font-bold text-ink-muted">إجمالي الوارد</span>
              <ArrowDownLeft strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-success" />
            </div>
            <div className="text-2xl font-black font-mono text-success">
              +{formatNumber(summary.totalIn)}
            </div>
            <p className="text-[11px] text-ink-muted mt-1">
              مشتريات: {formatNumber(summary.totalReceived)} {product.unit}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-xs font-bold text-ink-muted">الوحدات المباعة</span>
              <ArrowUpRight strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-primary" />
            </div>
            <div className="text-2xl font-black font-mono text-primary">
              {formatNumber(summary.totalSold)}
            </div>
            <p className="text-[11px] text-ink-muted mt-1">
              قيمة تقديرية: {formatCurrency(estimatedSalesRevenue)}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-xs font-bold text-ink-muted">المرتجع السليم</span>
              <RotateCcw strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-warning" />
            </div>
            <div className="text-2xl font-black font-mono text-warning">
              +{formatNumber(summary.totalReturned)}
            </div>
            <p className="text-[11px] text-ink-muted mt-1">أعيدت للرصيد المتاح</p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-xs font-bold text-ink-muted">الهالك والتوالف</span>
              <AlertOctagon strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-danger-text" />
            </div>
            <div className="text-2xl font-black font-mono text-danger-text">
              -{formatNumber(summary.totalDamaged)}
            </div>
            <p className="text-[11px] text-ink-muted mt-1">
              {canViewCost ? `خسارة: ${formatCurrency(summary.totalDamaged * unitCost)}` : 'خصم هالك'}
            </p>
          </CardContent>
        </Card>

        <Card className="col-span-2 lg:col-span-1 bg-gradient-to-br from-abyssal to-fantastic text-palladian border-abyssal">
          <CardContent className="p-4">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-xs font-bold text-oatmeal">الرصيد الحالي</span>
              <Boxes strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-flame" />
            </div>
            <div className="text-2xl font-black font-mono text-flame">
              {formatNumber(product.currentStock)} <span className="text-xs font-sans">{product.unit}</span>
            </div>
            <p className="text-[11px] text-oatmeal mt-1">
              {canViewCost ? `القيمة بالتكلفة: ${formatCurrency(stockValueAtCost)}` : `سعر البيع: ${formatCurrency(product.salePrice)}`}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* الرسم البياني للوحدات المباعة بمرور الوقت + توزيع الحركات */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2">
          <ProductSalesChart
            points={chartSeries}
            unit={product.unit}
            granularity={granularity}
            onGranularityChange={setGranularity}
          />
        </div>

        <Card>
          <CardHeader>
            <CardTitle>توزيع الحركات حسب النوع</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {breakdownByType.map((row) => {
              const pct = Math.round((row.totalQty / maxBreakdownQty) * 100);
              return (
                <div key={row.type} className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2">
                      <Badge variant={row.meta.badgeVariant}>{row.meta.shortLabel}</Badge>
                      <span className="text-ink-muted">({row.count} حركة)</span>
                    </div>
                    <span className="font-mono font-bold text-ink-strong">
                      {formatNumber(row.totalQty)} {product.unit}
                    </span>
                  </div>
                  <div className="h-2 rounded-pill bg-surface-alt overflow-hidden">
                    <div
                      className="h-full rounded-pill bg-primary transition-all"
                      style={{ width: `${row.totalQty > 0 ? Math.max(6, pct) : 0}%` }}
                    />
                  </div>
                </div>
              );
            })}

            {canViewCost && (
              <div className="pt-3 border-t border-divider space-y-1.5 text-xs">
                <div className="flex justify-between">
                  <span className="text-ink-muted">إجمالي تكلفة المشتريات بالفترة:</span>
                  <span className="font-mono font-bold text-ink-strong">
                    {formatCurrency(totalPurchasesCost)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-ink-muted">عدد الحركات المسجلة:</span>
                  <span className="font-mono font-bold text-ink-strong">
                    {formatNumber(rangeMovements.length)} حركة
                  </span>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* جدول جميع الحركات الكامل */}
      <Card>
        <CardHeader>
          <CardTitle>سجل الحركات التفصيلي للصنف ({rangeMovements.length})</CardTitle>
        </CardHeader>
        <CardContent className="p-0 overflow-x-auto">
          {rangeMovements.length === 0 ? (
            <div className="p-10 text-center text-sm text-ink-muted">
              لا توجد حركات مسجلة لهذا الصنف خلال الفترة المختارة.
            </div>
          ) : (
            <table className="w-full text-right text-xs sm:text-sm">
              <thead className="bg-surface-alt text-ink font-bold border-b border-line">
                <tr>
                  <th className="p-3 sm:p-4">التاريخ</th>
                  <th className="p-3 sm:p-4">النوع</th>
                  <th className="p-3 sm:p-4 text-center">وارد (+)</th>
                  <th className="p-3 sm:p-4 text-center">صادر (-)</th>
                  {canViewCost && <th className="p-3 sm:p-4 text-center">تكلفة الوحدة</th>}
                  <th className="p-3 sm:p-4 text-center">الرصيد بعد</th>
                  <th className="p-3 sm:p-4">المستند المرجعي</th>
                  <th className="p-3 sm:p-4">ملاحظات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-divider">
                {rangeMovements.map((mv) => {
                  const meta = MOVEMENT_TYPE_META[mv.movementType];
                  const isInbound = mv.quantityDelta > 0;
                  const refLink = getStockReferenceLink(
                    mv.referenceType,
                    mv.referenceId,
                    stockRefResolver
                  );
                  return (
                    <tr key={mv.id} className="hover:bg-surface-alt/60 transition-colors">
                      <td className="p-3 sm:p-4 whitespace-nowrap font-mono text-xs text-ink-muted">
                        {formatArabicDateTime(mv.createdAt)}
                      </td>
                      <td className="p-3 sm:p-4 whitespace-nowrap">
                        <Badge variant={meta.badgeVariant}>{meta.label}</Badge>
                      </td>
                      <td className="p-3 sm:p-4 text-center font-mono font-bold">
                        {isInbound ? (
                          <span className="text-success">+{formatNumber(mv.quantityDelta)}</span>
                        ) : (
                          <span className="text-ink-muted">—</span>
                        )}
                      </td>
                      <td className="p-3 sm:p-4 text-center font-mono font-bold">
                        {!isInbound ? (
                          <span className="text-danger-text">-{formatNumber(Math.abs(mv.quantityDelta))}</span>
                        ) : (
                          <span className="text-ink-muted">—</span>
                        )}
                      </td>
                      {canViewCost && (
                        <td className="p-3 sm:p-4 text-center font-mono text-xs text-ink">
                          {mv.unitCost !== null ? formatCurrency(mv.unitCost) : '—'}
                        </td>
                      )}
                      <td className="p-3 sm:p-4 text-center font-mono font-black text-ink-strong">
                        {formatNumber(mv.balanceAfter)} {product.unit}
                      </td>
                      <td className="p-3 sm:p-4 whitespace-nowrap">
                        {refLink.href ? (
                          <Link
                            href={refLink.href}
                            className="inline-flex items-center gap-1 text-xs font-bold text-primary hover:underline"
                          >
                            <span>{refLink.label}</span>
                            <ExternalLink strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
                          </Link>
                        ) : (
                          <span className="text-xs text-ink-muted">{refLink.label}</span>
                        )}
                      </td>
                      <td className="p-3 sm:p-4 text-xs text-ink-muted">{mv.note || '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
