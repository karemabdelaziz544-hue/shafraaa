'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  ArrowRight,
  Package,
  History,
  SlidersHorizontal,
  BarChart3,
  ArrowDownLeft,
  ArrowUpRight,
  Boxes,
  Clock,
  ExternalLink,
  AlertTriangle,
  Plus,
  Minus,
} from 'lucide-react';
import { useShop } from '@/lib/store/shop-store';
import {
  MOVEMENT_TYPE_META,
  computeProductStockSummary,
  getStockReferenceLink,
  type StockMovementType,
} from '@/lib/stock-ledger';
import { calculateProfitMargin } from '@/lib/calculations';
import { formatArabicDateTime, formatCurrency, formatNumber, formatPercent } from '@/lib/formatters';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button, type SaveButtonState } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { TablePageSkeleton } from '@/components/ui/skeleton';
import { ICON_TOKENS } from '@/lib/design-tokens';

const MOVEMENT_FILTERS: Array<{ key: 'all' | StockMovementType; label: string }> = [
  { key: 'all', label: 'كل الحركات' },
  { key: 'purchase_in', label: 'توريد / مشتريات' },
  { key: 'sale_out', label: 'مبيعات وطلبات' },
  { key: 'return_in', label: 'مرتجع وإلغاء' },
  { key: 'adjustment', label: 'تسويات ورصيد' },
  { key: 'damage', label: 'هالك وتوالف' },
];

export default function ProductDetailPage() {
  const params = useParams<{ id: string }>();

  const {
    products,
    stockMovements,
    purchaseInvoices = [],
    adjustProductStock,
    getCategoryPath,
    can,
    isInitialLoading,
  } = useShop();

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
  const canAdjustStock = can('inventory.manage') || can('products.edit');

  const [activeTab, setActiveTab] = useState<'movements' | 'details'>('movements');

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const sp = new URLSearchParams(window.location.search);
      if (sp.get('tab') === 'details') {
        setActiveTab('details');
      }
    }
  }, []);
  const [typeFilter, setTypeFilter] = useState<'all' | StockMovementType>('all');
  const [isAdjustOpen, setIsAdjustOpen] = useState(false);
  const [adjustDirection, setAdjustDirection] = useState<'in' | 'out'>('in');
  const [adjustQty, setAdjustQty] = useState('1');
  const [adjustNote, setAdjustNote] = useState('');
  const [adjustError, setAdjustError] = useState<string | null>(null);
  const [adjustSaveState, setAdjustSaveState] = useState<SaveButtonState>('idle');
  const adjustLockRef = useRef(false);

  const product = useMemo(
    () => products.find((p) => p.id === params.id) || null,
    [products, params.id]
  );

  const productMovements = useMemo(
    () =>
      stockMovements
        .filter((m) => m.productId === params.id)
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()),
    [stockMovements, params.id]
  );

  const filteredMovements = useMemo(
    () =>
      typeFilter === 'all'
        ? productMovements
        : productMovements.filter((m) => m.movementType === typeFilter),
    [productMovements, typeFilter]
  );

  const summary = useMemo(
    () => computeProductStockSummary(product?.currentStock || 0, productMovements),
    [product, productMovements]
  );

  if (isInitialLoading) {
    return <TablePageSkeleton columns={7} rows={6} />;
  }

  if (!product) {
    return (
      <Card>
        <CardContent className="p-10 text-center space-y-4">
          <Package strokeWidth={ICON_TOKENS.strokeWidth} className="w-10 h-10 text-ink-muted mx-auto" />
          <div>
            <h2 className="text-lg font-bold text-ink-strong">الصنف غير موجود</h2>
            <p className="text-sm text-ink-muted mt-1">
              قد يكون الصنف محذوفاً أو الرابط غير صحيح.
            </p>
          </div>
          <Link href="/products">
            <Button variant="primary" size="md">
              <ArrowRight strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 ml-1" />
              <span>العودة لقائمة المنتجات</span>
            </Button>
          </Link>
        </CardContent>
      </Card>
    );
  }

  const totalCost = product.costPrice + product.extraCost;
  const margin = calculateProfitMargin(product.costPrice, product.extraCost, product.salePrice);
  const isLow = product.currentStock <= product.minStockAlert;

  const handleAdjustSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (adjustLockRef.current) return;
    setAdjustError(null);

    const parsedQty = parseFloat(adjustQty);
    if (!Number.isFinite(parsedQty) || parsedQty <= 0) {
      setAdjustError('أدخل كمية صحيحة أكبر من صفر.');
      return;
    }

    const signedDelta = adjustDirection === 'in' ? parsedQty : -parsedQty;
    if (product.currentStock + signedDelta < 0) {
      setAdjustError(
        `لا يمكن خصم ${parsedQty} ${product.unit} لأن الرصيد الحالي هو ${product.currentStock} فقط.`
      );
      return;
    }

    adjustLockRef.current = true;
    setAdjustSaveState('saving');
    const res = await adjustProductStock({
      productId: product.id,
      quantityDelta: signedDelta,
      note: adjustNote.trim() || (adjustDirection === 'in' ? 'إضافة رصيد يدوية' : 'خصم رصيد يدوي'),
      movementType: 'adjustment',
    });

    if (!res.ok) {
      setAdjustError(res.error || 'تعذر تسجيل التعديل');
      setAdjustSaveState('idle');
      adjustLockRef.current = false;
      return;
    }

    setAdjustSaveState('saved');
    setTimeout(() => {
      setAdjustSaveState('idle');
      adjustLockRef.current = false;
      setAdjustQty('1');
      setAdjustNote('');
      setIsAdjustOpen(false);
    }, 450);
  };

  return (
    <div className="space-y-5">
      {/* شريط العنوان */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-3 border-b border-line">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs text-ink-muted">
            <Link href="/products" className="hover:text-primary font-semibold inline-flex items-center gap-1">
              <ArrowRight strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
              <span>المنتجات</span>
            </Link>
            <span>/</span>
            <span className="text-ink-strong font-semibold truncate">{product.name}</span>
          </div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-xl sm:text-2xl font-black text-ink-strong flex items-center gap-2">
              <Package strokeWidth={ICON_TOKENS.strokeWidth} className="w-6 h-6 text-primary shrink-0" />
              <span>{product.name}</span>
            </h1>
            <Badge variant="default">{getCategoryPath(product.categoryId) || product.category || 'عام'}</Badge>
            {isLow && (
              <Badge variant="danger">
                <AlertTriangle strokeWidth={ICON_TOKENS.strokeWidth} className="w-3 h-3 ml-1" />
                <span>نواقص</span>
              </Badge>
            )}
          </div>
          <p className="text-xs font-mono text-ink-muted">
            الباركود: {product.barcode || 'بدون باركود'} • سعر البيع: {formatCurrency(product.salePrice)}
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {canAdjustStock && (
            <Button
              variant="outline"
              size="md"
              onClick={() => {
                setAdjustError(null);
                setAdjustDirection('in');
                setAdjustQty('1');
                setAdjustNote('');
                setIsAdjustOpen(true);
              }}
            >
              <SlidersHorizontal strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 ml-1" />
              <span>تعديل يدوي للمخزون</span>
            </Button>
          )}
          {can('reports.view') && (
            <Link href={`/reports/products/${product.id}`}>
              <Button variant="primary" size="md">
                <BarChart3 strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 ml-1" />
                <span>تقرير الصنف الكامل</span>
              </Button>
            </Link>
          )}
        </div>
      </div>

      {/* بطاقات ملخص الحركة (4 Summary Tiles) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <Card>
          <CardContent className="p-4 sm:p-5">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold text-ink-muted">إجمالي الوارد</span>
              <div className="w-8 h-8 rounded-control bg-success-bg text-success flex items-center justify-center">
                <ArrowDownLeft strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
              </div>
            </div>
            <div className="text-2xl font-black font-mono text-success">
              +{formatNumber(summary.totalIn)}
            </div>
            <p className="text-[11px] text-ink-muted mt-1">
              توريد مشتريات: {formatNumber(summary.totalReceived)} {product.unit}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4 sm:p-5">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold text-ink-muted">إجمالي المباع</span>
              <div className="w-8 h-8 rounded-control bg-info-bg text-info flex items-center justify-center">
                <ArrowUpRight strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
              </div>
            </div>
            <div className="text-2xl font-black font-mono text-ink-strong">
              {formatNumber(summary.totalSold)}
            </div>
            <p className="text-[11px] text-ink-muted mt-1">
              مرتجع: {formatNumber(summary.totalReturned)} • هالك: {formatNumber(summary.totalDamaged)}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4 sm:p-5">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold text-ink-muted">الرصيد الحالي</span>
              <div className="w-8 h-8 rounded-control bg-primary-tint text-primary flex items-center justify-center">
                <Boxes strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
              </div>
            </div>
            <div className={`text-2xl font-black font-mono ${isLow ? 'text-danger-text' : 'text-ink-strong'}`}>
              {formatNumber(product.currentStock)} <span className="text-xs font-sans font-semibold text-ink-muted">{product.unit}</span>
            </div>
            <p className="text-[11px] text-ink-muted mt-1">
              حد التنبيه: {formatNumber(product.minStockAlert)} {product.unit}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4 sm:p-5">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold text-ink-muted">آخر حركة مسجلة</span>
              <div className="w-8 h-8 rounded-control bg-surface-alt text-ink-muted flex items-center justify-center">
                <Clock strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
              </div>
            </div>
            {summary.lastMovementAt && summary.lastMovementType ? (
              <>
                <div className="text-sm font-bold text-ink-strong">
                  {MOVEMENT_TYPE_META[summary.lastMovementType].label}
                </div>
                <p className="text-[11px] text-ink-muted mt-1">
                  {formatArabicDateTime(summary.lastMovementAt)}
                </p>
              </>
            ) : (
              <>
                <div className="text-sm font-bold text-ink-muted">لا توجد حركات</div>
                <p className="text-[11px] text-ink-muted mt-1">لم تُسجل حركة بعد</p>
              </>
            )}
          </CardContent>
        </Card>
      </div>

      {/* التبويبات */}
      <div className="flex items-center gap-2 border-b border-line pb-2">
        <button
          type="button"
          onClick={() => setActiveTab('movements')}
          className={`flex items-center gap-2 px-4 py-2 rounded-control text-xs sm:text-sm font-bold transition-colors ${
            activeTab === 'movements'
              ? 'bg-primary text-primary-fg shadow-sm'
              : 'bg-surface text-ink hover:bg-surface-alt border border-line'
          }`}
        >
          <History strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
          <span>سجل حركات المخزون ({productMovements.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('details')}
          className={`flex items-center gap-2 px-4 py-2 rounded-control text-xs sm:text-sm font-bold transition-colors ${
            activeTab === 'details'
              ? 'bg-primary text-primary-fg shadow-sm'
              : 'bg-surface text-ink hover:bg-surface-alt border border-line'
          }`}
        >
          <Package strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
          <span>بيانات الصنف والتسعير</span>
        </button>
      </div>

      {/* محتوى تبويب حركات المخزون */}
      {activeTab === 'movements' && (
        <Card>
          <CardHeader className="flex-col sm:flex-row sm:items-center gap-3">
            <div>
              <CardTitle>دفتر حركات الصنف (Stock Ledger)</CardTitle>
              <p className="text-xs text-ink-muted mt-0.5">
                سجل كامل بكل عملية توريد أو بيع أو مرتجع أو جرد أو هالك مع الرصيد بعد كل حركة
              </p>
            </div>
            <div className="flex items-center gap-1.5 flex-wrap">
              {MOVEMENT_FILTERS.map((f) => (
                <button
                  key={f.key}
                  type="button"
                  onClick={() => setTypeFilter(f.key)}
                  className={`px-3 py-1.5 rounded-pill text-xs font-bold border transition-colors ${
                    typeFilter === f.key
                      ? 'bg-primary-tint border-primary text-primary'
                      : 'bg-surface border-line text-ink-muted hover:text-ink-strong hover:bg-surface-alt'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </CardHeader>
          <CardContent className="p-0 overflow-x-auto">
            {filteredMovements.length === 0 ? (
              <div className="p-10 text-center text-sm text-ink-muted">
                لا توجد حركات مخزنية مطابقة لهذا الفلتر حتى الآن.
              </div>
            ) : (
              <table className="w-full text-right text-xs sm:text-sm">
                <thead className="bg-surface-alt text-ink font-bold border-b border-line">
                  <tr>
                    <th className="p-3 sm:p-4">التاريخ والوقت</th>
                    <th className="p-3 sm:p-4">نوع الحركة</th>
                    <th className="p-3 sm:p-4 text-center">وارد (+)</th>
                    <th className="p-3 sm:p-4 text-center">صادر (-)</th>
                    <th className="p-3 sm:p-4 text-center">الرصيد بعد الحركة</th>
                    <th className="p-3 sm:p-4">المستند المرجعي</th>
                    <th className="p-3 sm:p-4">ملاحظات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-divider">
                  {filteredMovements.map((mv) => {
                    const meta = MOVEMENT_TYPE_META[mv.movementType];
                    const isInbound = mv.quantityDelta > 0;
                    const refLink = getStockReferenceLink(
                      mv.referenceType,
                      mv.referenceId,
                      stockRefResolver
                    );

                    return (
                      <tr key={mv.id} className="hover:bg-surface-alt/60 transition-colors">
                        <td className="p-3 sm:p-4 whitespace-nowrap text-ink-muted font-mono text-xs">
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
                            <span className="text-xs text-ink-muted font-medium">{refLink.label}</span>
                          )}
                        </td>
                        <td className="p-3 sm:p-4 text-xs text-ink-muted max-w-xs">
                          <p className="truncate" title={mv.note}>
                            {mv.note || '—'}
                          </p>
                          {mv.createdByName && (
                            <span className="text-[10px] text-ink-muted">بواسطة: {mv.createdByName}</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </CardContent>
        </Card>
      )}

      {/* محتوى تبويب بيانات الصنف */}
      {activeTab === 'details' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Card>
            <CardHeader>
              <CardTitle>بيانات الصنف والتسعير</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <div className="flex justify-between py-2 border-b border-divider">
                <span className="text-ink-muted">الاسم</span>
                <span className="font-bold text-ink-strong">{product.name}</span>
              </div>
              <div className="flex justify-between py-2 border-b border-divider">
                <span className="text-ink-muted">الباركود</span>
                <span className="font-mono font-bold text-ink-strong">{product.barcode || '—'}</span>
              </div>
              <div className="flex justify-between py-2 border-b border-divider">
                <span className="text-ink-muted">القسم</span>
                <Badge variant="default">{getCategoryPath(product.categoryId) || product.category || 'عام'}</Badge>
              </div>
              <div className="flex justify-between py-2 border-b border-divider">
                <span className="text-ink-muted">سعر البيع</span>
                <span className="font-mono font-bold text-primary">{formatCurrency(product.salePrice)}</span>
              </div>
              {canViewCost && (
                <>
                  <div className="flex justify-between py-2 border-b border-divider">
                    <span className="text-ink-muted">التكلفة الإجمالية للوحدة</span>
                    <span className="font-mono font-bold text-ink-strong">{formatCurrency(totalCost)}</span>
                  </div>
                  <div className="flex justify-between py-2 border-b border-divider">
                    <span className="text-ink-muted">هامش الربح</span>
                    <span className="font-mono font-bold text-success">{formatPercent(margin)}</span>
                  </div>
                  <div className="flex justify-between py-2 border-b border-divider">
                    <span className="text-ink-muted">قيمة المخزون الحالي بالتكلفة</span>
                    <span className="font-mono font-bold text-ink-strong">
                      {formatCurrency(product.currentStock * totalCost)}
                    </span>
                  </div>
                </>
              )}
              <div className="flex justify-between py-2">
                <span className="text-ink-muted">وحدة القياس / حد النواقص</span>
                <span className="font-bold text-ink-strong">
                  {product.unit} / {formatNumber(product.minStockAlert)}
                </span>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>ملخص توازن المخزون</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <div className="flex justify-between py-2 border-b border-divider">
                <span className="text-ink-muted">إجمالي التوريد (مشتريات)</span>
                <span className="font-mono font-bold text-success">+{formatNumber(summary.totalReceived)}</span>
              </div>
              <div className="flex justify-between py-2 border-b border-divider">
                <span className="text-ink-muted">إجمالي المرتجع السليم</span>
                <span className="font-mono font-bold text-warning">+{formatNumber(summary.totalReturned)}</span>
              </div>
              <div className="flex justify-between py-2 border-b border-divider">
                <span className="text-ink-muted">إجمالي المبيعات والطلبات</span>
                <span className="font-mono font-bold text-info">-{formatNumber(summary.totalSold)}</span>
              </div>
              <div className="flex justify-between py-2 border-b border-divider">
                <span className="text-ink-muted">إجمالي الهالك والتوالف</span>
                <span className="font-mono font-bold text-danger-text">-{formatNumber(summary.totalDamaged)}</span>
              </div>
              <div className="flex justify-between py-2 border-b border-divider">
                <span className="text-ink-muted">صافي التسويات والرصيد الافتتاحي</span>
                <span className="font-mono font-bold text-ink-strong">
                  {summary.totalAdjustedNet >= 0
                    ? `+${formatNumber(summary.totalAdjustedNet)}`
                    : formatNumber(summary.totalAdjustedNet)}
                </span>
              </div>
              <div className="flex justify-between pt-2">
                <span className="font-bold text-ink-strong">الرصيد الحالي الفعلي</span>
                <span className="font-mono font-black text-base text-primary">
                  {formatNumber(product.currentStock)} {product.unit}
                </span>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* نافذة التعديل اليدوي للمخزون */}
      <Dialog
        isOpen={isAdjustOpen}
        onClose={() => setIsAdjustOpen(false)}
        title={`تعديل يدوي لمخزون: ${product.name}`}
        description={`الرصيد الحالي: ${product.currentStock} ${product.unit} — يتم تسجيل الحركة تلقائياً في دفتر المخزون`}
        maxWidth="md"
      >
        <form onSubmit={handleAdjustSubmit} className="space-y-4">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setAdjustDirection('in')}
              className={`h-11 rounded-control border text-sm font-bold flex items-center justify-center gap-1.5 transition-colors ${
                adjustDirection === 'in'
                  ? 'bg-success-bg border-success-border text-success'
                  : 'bg-surface border-line text-ink-muted hover:bg-surface-alt'
              }`}
            >
              <Plus strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
              <span>زيادة رصيد (+)</span>
            </button>
            <button
              type="button"
              onClick={() => setAdjustDirection('out')}
              className={`h-11 rounded-control border text-sm font-bold flex items-center justify-center gap-1.5 transition-colors ${
                adjustDirection === 'out'
                  ? 'bg-danger-bg border-danger-border text-danger-text'
                  : 'bg-surface border-line text-ink-muted hover:bg-surface-alt'
              }`}
            >
              <Minus strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
              <span>خصم رصيد (-)</span>
            </button>
          </div>

          <div>
            <label className="text-xs font-bold text-ink block mb-1">الكمية ({product.unit})</label>
            <input
              type="number"
              min="0.01"
              step="any"
              required
              value={adjustQty}
              onChange={(e) => setAdjustQty(e.target.value)}
              className="w-full h-11 px-3 text-sm font-mono font-bold border border-line bg-surface text-ink-strong rounded-control focus:outline-none focus:border-primary"
            />
          </div>

          <div>
            <label className="text-xs font-bold text-ink block mb-1">سبب التعديل / ملاحظة</label>
            <input
              type="text"
              required
              value={adjustNote}
              onChange={(e) => setAdjustNote(e.target.value)}
              placeholder="مثال: تصحيح عد يدوي للرف أو إضافة بضاعة مستلمة"
              className="w-full h-11 px-3 text-sm border border-line bg-surface text-ink-strong placeholder:text-ink-muted rounded-control focus:outline-none focus:border-primary"
            />
          </div>

          {adjustError && (
            <div className="p-3 rounded-control bg-danger-bg border border-danger-border text-danger-text text-xs font-semibold">
              {adjustError}
            </div>
          )}

          <div className="pt-2 border-t border-divider flex justify-end gap-2">
            <Button type="button" variant="outline" size="md" onClick={() => setIsAdjustOpen(false)}>
              إلغاء
            </Button>
            <Button type="submit" variant="primary" size="md" saveState={adjustSaveState}>
              حفظ حركة التعديل
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
