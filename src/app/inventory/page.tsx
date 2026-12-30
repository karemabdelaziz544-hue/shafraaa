'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Boxes,
  ClipboardCheck,
  AlertTriangle,
  CheckCircle2,
  DollarSign,
  Layers,
  Info,
  AlertOctagon,
  History,
  BarChart3,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { useShop } from '@/lib/store/shop-store';
import { computeProductStockSummary } from '@/lib/stock-ledger';
import { detectStocktakeBalanceDrift } from '@/lib/calculations';
import { Button } from '@/components/ui/button';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Dialog } from '@/components/ui/dialog';
import { TableSkeletonRows } from '@/components/ui/skeleton';
import { formatCurrency, formatNumber, formatUserGreeting } from '@/lib/formatters';
import { getShopTodayDateKey } from '@/lib/timezone';
import { ICON_TOKENS } from '@/lib/design-tokens';

export default function InventoryPage() {
  const {
    currentUserName,
    shopTimezone,
    products,
    stockMovements,
    physicalCounts,
    savePhysicalCountDraft,
    approvePhysicalCount,
    isDateLocked = () => ({ locked: false }),
    can,
    isInitialLoading,
  } = useShop();
  const canViewCost = can('finance.view_cost_profit');
  const todayKey = getShopTodayDateKey(shopTimezone);
  const todayLock = isDateLocked(todayKey);
  const stocktakeClosedDayMsg = todayLock.locked
    ? todayLock.scope === 'monthly'
      ? `لا يمكن حفظ مسودة الجرد الفعلي لأن شهر ${todayKey.slice(0, 7)} مقفل. الجرد الفعلي يحتاج أن يكون اليوم والشهر مفتوحين — أعد فتح الشهر أولاً.`
      : `لا يمكن حفظ مسودة الجرد الفعلي لأن يوم ${todayKey} مقفل. الجرد الفعلي يحتاج أن يكون اليوم مفتوحاً — أعد فتح اليوم من شاشة الإقفال اليومي أولاً.`
    : null;

  const [isCountModalOpen, setIsCountModalOpen] = useState(false);
  const [countItems, setCountItems] = useState<Record<string, string>>({});
  const [countNotes, setCountNotes] = useState('');
  const [countFormError, setCountFormError] = useState<string | null>(null);
  const [isSavingCount, setIsSavingCount] = useState(false);
  const [countSuccessMsg, setCountSuccessMsg] = useState<string | null>(null);
  const [expandedCountId, setExpandedCountId] = useState<string | null>(null);
  const [approveErrorsByCountId, setApproveErrorsByCountId] = useState<Record<string, string>>({});

  const stockSummaryByProduct = useMemo(() => {
    const map = new Map<string, ReturnType<typeof computeProductStockSummary>>();
    for (const p of products) {
      const pMovs = stockMovements.filter((m) => m.productId === p.id);
      map.set(p.id, computeProductStockSummary(p.currentStock, pMovs));
    }
    return map;
  }, [products, stockMovements]);

  const totalStockCostValue = products.reduce(
    (sum, p) => sum + p.currentStock * (p.costPrice + p.extraCost),
    0
  );

  const totalItemsCount = products.reduce((sum, p) => sum + p.currentStock, 0);

  const handleOpenNewCount = () => {
    setCountItems({});
    setCountNotes('');
    setCountFormError(null);
    setIsCountModalOpen(true);
  };

  const handleSaveDraft = async () => {
    if (isSavingCount) return;
    setCountFormError(null);
    setCountSuccessMsg(null);
    if (stocktakeClosedDayMsg) {
      setCountFormError(stocktakeClosedDayMsg);
      return;
    }
    const items: Array<{ productId: string; countedStock: number }> = [];
    for (const [productId, raw] of Object.entries(countItems)) {
      const trimmed = String(raw ?? '').trim();
      if (trimmed === '') continue;
      const parsed = parseFloat(trimmed);
      if (!Number.isFinite(parsed) || parsed < 0) {
        const prodName = products.find((p) => p.id === productId)?.name || 'صنف';
        setCountFormError(`أدخل عدداً فعلياً صالحاً (0 أو أكثر) للصنف "${prodName}".`);
        return;
      }
      items.push({ productId, countedStock: Number(parsed.toFixed(2)) });
    }
    if (items.length === 0) {
      setCountFormError('يرجى إدخال العدد الفعلي لصنف واحد على الأقل قبل حفظ مسودة الجرد.');
      return;
    }
    setIsSavingCount(true);
    try {
      const res = await savePhysicalCountDraft(items, countNotes);
      if (!res.ok) {
        setCountFormError(res.error || 'تعذر حفظ مسودة الجرد');
        return;
      }
      setCountSuccessMsg(`تم حفظ مسودة الجرد بنجاح (${items.length} صنف).`);
      setIsCountModalOpen(false);
    } catch (err: any) {
      setCountFormError(err?.message || 'حدث خطأ غير متوقع أثناء حفظ مسودة الجرد.');
    } finally {
      setIsSavingCount(false);
    }
  };

  const liveStockByProductId = useMemo(
    () => new Map(products.map((p) => [p.id, Number(p.currentStock || 0)])),
    [products]
  );

  const enteredCountItemsNum = useMemo(
    () => Object.values(countItems).filter((v) => String(v ?? '').trim() !== '').length,
    [countItems]
  );

  return (
    <div className="space-y-6">
      {/* رأس الصفحة */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2 border-b border-line">
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-ink-strong flex items-center gap-2">
            <Boxes strokeWidth={ICON_TOKENS.strokeWidth} className="w-6 h-6 text-truffle dark:text-flame" />
            <span>المخزون والجرد الفعلي وقيمة البضاعة</span>
          </h1>
          <p className="text-xs text-ink-muted">
            {formatUserGreeting(currentUserName)} - معادلة المخزون الصارمة: رصيد أول + مشتريات - مبيعات + مرتجع سليم - توالف
          </p>
        </div>

        {can('inventory.manage') && (
          <Button variant="primary" size="md" onClick={handleOpenNewCount}>
            <ClipboardCheck strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 ml-1" />
            <span>بدء جرد فعلي جديد</span>
          </Button>
        )}
      </div>

      {countSuccessMsg && (
        <div
          role="status"
          className="p-3 rounded-xl bg-success-bg border border-success-border text-success text-xs font-bold flex items-center justify-between gap-2"
        >
          <span className="flex items-center gap-2">
            <CheckCircle2 strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 shrink-0" />
            <span>{countSuccessMsg}</span>
          </span>
          <button
            type="button"
            onClick={() => setCountSuccessMsg(null)}
            className="underline underline-offset-2 shrink-0"
          >
            إخفاء
          </button>
        </div>
      )}

      {/* التبديل بين شاشات قسم المخزون */}
      <div className="flex items-center gap-2 border-b border-line pb-2">
        <Link
          href="/inventory"
          className="flex items-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-bold bg-primary text-primary-fg shadow-sm transition-colors"
        >
          <Boxes strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
          <span>المخزون والجرد وقيمة البضاعة</span>
        </Link>

        <Link
          href="/inventory/damaged"
          className="flex items-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-bold bg-surface text-ink hover:bg-surface-alt border border-line transition-colors"
        >
          <AlertOctagon strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-truffle dark:text-flame" />
          <span>سجل الهالك والتوالف (الخسائر)</span>
        </Link>
      </div>

      {/* بطاقات الإحصاءات المخزنية */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {canViewCost && (
          <Card className="bg-gradient-to-br from-abyssal to-fantastic text-palladian border-abyssal">
            <CardContent className="p-5">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-bold text-oatmeal">إجمالي قيمة البضاعة (بالتكلفة)</span>
                <DollarSign strokeWidth={ICON_TOKENS.strokeWidth} className="w-5 h-5 text-flame" />
              </div>
              <div className="text-2xl sm:text-3xl font-black text-flame">
                {formatCurrency(totalStockCostValue)}
              </div>
              <p className="text-xs text-oatmeal mt-1">
                رأس مالك المربوط في البضاعة حاليًا
              </p>
            </CardContent>
          </Card>
        )}

        <Card>
          <CardContent className="p-5">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold text-ink-muted">إجمالي عدد القطع بالمخزن</span>
              <Layers strokeWidth={ICON_TOKENS.strokeWidth} className="w-5 h-5 text-ink-muted" />
            </div>
            <div className="text-2xl sm:text-3xl font-black text-ink-strong">
              {totalItemsCount} وحدة
            </div>
            <p className="text-xs text-ink-muted mt-1">
              موزعة على {products.length} صنف مسجل
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-5">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold text-ink-muted">الأصناف الحرجة (نواقص)</span>
              <AlertTriangle strokeWidth={ICON_TOKENS.strokeWidth} className="w-5 h-5 text-warning" />
            </div>
            <div className="text-2xl sm:text-3xl font-black text-warning">
              {products.filter((p) => p.currentStock <= p.minStockAlert).length} أصناف
            </div>
            <p className="text-xs text-ink-muted mt-1">
              تحتاج إلى إصدار فواتير توريد فوري
            </p>
          </CardContent>
        </Card>
      </div>

      {/* تفاصيل مخزون الأصناف الحالية */}
      <Card>
        <CardHeader>
          <CardTitle>أرصدة المخزون وقيمتها بالتكلفة</CardTitle>
        </CardHeader>
        <CardContent className="p-0 overflow-x-auto">
          {isInitialLoading ? (
            <TableSkeletonRows columns={6} rows={5} />
          ) : (
            <table className="w-full text-right text-xs sm:text-sm">
              <thead className="bg-surface-alt text-ink font-bold border-b border-line">
                <tr>
                  <th className="p-3 sm:p-4">الصنف والباركود</th>
                  <th className="p-3 sm:p-4">القسم</th>
                  <th className="p-3 sm:p-4 text-center">إجمالي الوارد</th>
                  <th className="p-3 sm:p-4 text-center">الكمية المباعة</th>
                  <th className="p-3 sm:p-4 text-center">الهالك / التالف</th>
                  <th className="p-3 sm:p-4 text-center">الرصيد الحالي</th>
                  {canViewCost && <th className="p-3 sm:p-4">سعر التكلفة</th>}
                  {canViewCost && <th className="p-3 sm:p-4">قيمة الرصيد بالتكلفة</th>}
                  <th className="p-3 sm:p-4">الحالة</th>
                  <th className="p-3 sm:p-4 text-center">سجل وتقرير</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-divider">
                {products.map((p) => {
                  const totalCost = p.costPrice + p.extraCost;
                  const valueAtCost = p.currentStock * totalCost;
                  const isLow = p.currentStock <= p.minStockAlert;
                  const summary = stockSummaryByProduct.get(p.id);
                  const totalReceived = summary ? summary.totalIn : p.openingStock;
                  const totalSold = summary ? summary.totalSold : 0;
                  const totalDamaged = summary ? summary.totalDamaged : 0;

                  return (
                    <tr key={p.id} className="hover:bg-surface-alt/60 transition-colors">
                      <td className="p-3 sm:p-4">
                        <Link
                          href={`/products/${p.id}`}
                          className="font-bold text-ink-strong hover:text-primary transition-colors block"
                        >
                          {p.name}
                        </Link>
                        <p className="text-[10px] font-mono text-ink-muted">{p.barcode || 'بدون باركود'}</p>
                      </td>
                      <td className="p-3 sm:p-4">
                        <Badge variant="default">{p.category}</Badge>
                      </td>
                      <td className="p-3 sm:p-4 text-center font-mono font-bold text-success">
                        +{formatNumber(totalReceived)}
                      </td>
                      <td className="p-3 sm:p-4 text-center font-mono font-bold text-info">
                        {formatNumber(totalSold)}
                      </td>
                      <td className="p-3 sm:p-4 text-center font-mono font-bold text-danger-text">
                        {totalDamaged > 0 ? `-${formatNumber(totalDamaged)}` : formatNumber(0)}
                      </td>
                      <td className="p-3 sm:p-4 text-center font-mono font-black text-ink-strong">
                        {formatNumber(p.currentStock)} {p.unit}
                      </td>
                      {canViewCost && (
                        <td className="p-3 sm:p-4 font-mono text-ink">{formatCurrency(totalCost)}</td>
                      )}
                      {canViewCost && (
                        <td className="p-3 sm:p-4 font-mono font-bold text-danger-text dark:text-flame">
                          {formatCurrency(valueAtCost)}
                        </td>
                      )}
                      <td className="p-3 sm:p-4">
                        {isLow ? (
                          <Badge variant="danger">أقل من حد الطلب ({p.minStockAlert})</Badge>
                        ) : (
                          <Badge variant="success">متوفر</Badge>
                        )}
                      </td>
                      <td className="p-3 sm:p-4 text-center">
                        <div className="flex items-center justify-center gap-1">
                          <Link href={`/products/${p.id}`} title="حركات الصنف">
                            <Button variant="ghost" size="sm">
                              <History strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-primary" />
                            </Button>
                          </Link>
                          {can('reports.view') && (
                            <Link href={`/reports/products/${p.id}`} title="تقرير الصنف">
                              <Button variant="ghost" size="sm">
                                <BarChart3 strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 text-ink" />
                              </Button>
                            </Link>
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

      {/* سجل جلسات الجرد الفعلي والاعتماد */}
      <Card id="physical-counts">
        <CardHeader>
          <CardTitle>سجل جلسات الجرد الفعلي وتطبيق التسويات</CardTitle>
        </CardHeader>
        <CardContent className="p-0 overflow-x-auto">
          {physicalCounts.length === 0 ? (
            <div className="p-10 text-center text-ink-muted text-xs">
              لم يتم إجراء أي جلسات جرد فعلي حتى الآن. اضغط &quot;بدء جرد فعلي جديد&quot; للمقارنة بين رصيد النظام والعدد الواقعي بالمحل.
            </div>
          ) : (
            <div className="divide-y divide-divider">
              {physicalCounts.map((count) => {
                const isExpanded = expandedCountId === count.id;
                const driftCheck =
                  count.status === 'draft'
                    ? detectStocktakeBalanceDrift(count.items, liveStockByProductId)
                    : { hasDrift: false, driftedItems: [] };
                const driftedMap = new Map(
                  driftCheck.driftedItems.map((d) => [d.productId, d])
                );
                const approveErr = approveErrorsByCountId[count.id];
                return (
                  <div key={count.id} className="p-4 sm:p-5 space-y-3">
                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <h4 className="font-bold text-ink-strong text-sm">
                            جلسة جرد رقم #{count.countNumber}
                          </h4>
                          <Badge variant={count.status === 'approved' ? 'success' : 'warning'}>
                            {count.status === 'approved' ? 'معتمد رسميًا' : 'مسودة قيد المراجعة'}
                          </Badge>
                          {driftCheck.hasDrift && (
                            <Badge variant="danger">
                              تغيّر رصيد {driftCheck.driftedItems.length} صنف منذ فتح الجرد
                            </Badge>
                          )}
                        </div>
                        <p className="text-xs text-ink-muted mt-1">
                          التاريخ: {count.countDate} | عدد الأصناف المجرودة: {count.items.length} صنف
                        </p>
                        {count.notes && <p className="text-xs text-ink-muted mt-0.5">{count.notes}</p>}
                        {count.approvedAt && (
                          <p className="text-[11px] text-success font-semibold mt-1">
                            اعتمدها: {count.approvedBy} في{' '}
                            {new Date(count.approvedAt).toLocaleDateString('ar-EG', {
                              timeZone: shopTimezone,
                            })}
                          </p>
                        )}
                      </div>

                      <div className="flex items-center gap-3 flex-wrap">
                        {canViewCost && (
                          <div className="text-left">
                            <span className="text-[11px] text-ink-muted block">تكلفة فارق الجرد:</span>
                            <span
                              className={`font-black text-sm ${count.totalVarianceCost < 0
                                ? 'text-danger-text'
                                : count.totalVarianceCost > 0
                                  ? 'text-success'
                                  : 'text-ink-strong'
                                }`}
                            >
                              {formatCurrency(count.totalVarianceCost)}
                            </span>
                          </div>
                        )}

                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setExpandedCountId(isExpanded ? null : count.id)}
                        >
                          {isExpanded ? (
                            <ChevronUp strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 ml-1" />
                          ) : (
                            <ChevronDown strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 ml-1" />
                          )}
                          <span>{isExpanded ? 'إخفاء التفاصيل' : 'عرض الأصناف'}</span>
                        </Button>

                        {count.status === 'draft' && can('inventory.manage') && (
                          <Button
                            variant="success"
                            size="sm"
                            onClick={async () => {
                              if (
                                !confirm(
                                  'هل أنت متأكد من اعتماد نتائج هذا الجرد وتحديث أرصدة المخزن الحقيقية الآن؟'
                                )
                              ) {
                                return;
                              }
                              setApproveErrorsByCountId((prev) => {
                                const next = { ...prev };
                                delete next[count.id];
                                return next;
                              });
                              const res = await approvePhysicalCount(count.id);
                              if (!res.ok) {
                                setApproveErrorsByCountId((prev) => ({
                                  ...prev,
                                  [count.id]: res.error || 'تعذر اعتماد الجرد.',
                                }));
                                setExpandedCountId(count.id);
                              }
                            }}
                            className="font-bold gap-1"
                          >
                            <CheckCircle2 strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
                            <span>اعتماد وتحديث المخزن</span>
                          </Button>
                        )}
                      </div>
                    </div>

                    {approveErr && (
                      <div
                        role="alert"
                        className="p-3 rounded-xl bg-danger-bg border border-danger-border text-danger-text text-xs font-bold flex items-start gap-2"
                      >
                        <AlertTriangle strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 shrink-0 mt-0.5" />
                        <span>{approveErr}</span>
                      </div>
                    )}

                    {isExpanded && count.items.length > 0 && (
                      <div className="overflow-x-auto rounded-control border border-line bg-surface-alt/40">
                        <table className="w-full text-right text-xs">
                          <thead className="bg-surface-alt text-ink font-bold border-b border-line">
                            <tr>
                              <th className="p-2.5">الصنف</th>
                              <th className="p-2.5 text-center">إجمالي الوارد</th>
                              <th className="p-2.5 text-center">المباع</th>
                              <th className="p-2.5 text-center">التالف</th>
                              <th className="p-2.5 text-center">رصيد النظام عند الفتح</th>
                              <th className="p-2.5 text-center">العدد الفعلي</th>
                              <th className="p-2.5 text-center">الفارق</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-divider">
                            {count.items.map((it) => {
                              const sum = stockSummaryByProduct.get(it.productId);
                              const drifted = driftedMap.get(it.productId);
                              return (
                                <tr key={it.id} className={drifted ? 'bg-danger-bg/60' : ''}>
                                  <td className="p-2.5 font-bold text-ink-strong">
                                    <Link href={`/products/${it.productId}`} className="hover:text-primary">
                                      {it.productName}
                                    </Link>
                                    {drifted && (
                                      <p className="text-[11px] font-bold text-danger-text mt-0.5">
                                        تغيّر الرصيد: عند الفتح {formatNumber(drifted.baselineStock)} ← الآن {formatNumber(drifted.liveStock)}
                                      </p>
                                    )}
                                  </td>
                                  <td className="p-2.5 text-center font-mono text-success font-bold">
                                    +{formatNumber(sum?.totalIn || 0)}
                                  </td>
                                  <td className="p-2.5 text-center font-mono text-info font-bold">
                                    {formatNumber(sum?.totalSold || 0)}
                                  </td>
                                  <td className="p-2.5 text-center font-mono text-danger-text font-bold">
                                    {(sum?.totalDamaged || 0) > 0
                                      ? `-${formatNumber(sum?.totalDamaged || 0)}`
                                      : formatNumber(0)}
                                  </td>
                                  <td className="p-2.5 text-center font-mono text-ink-strong">
                                    {formatNumber(it.systemStock)}
                                  </td>
                                  <td className="p-2.5 text-center font-mono font-bold text-ink-strong">
                                    {formatNumber(it.countedStock)}
                                  </td>
                                  <td className="p-2.5 text-center font-mono font-black">
                                    <span
                                      className={
                                        it.variance < 0
                                          ? 'text-danger-text'
                                          : it.variance > 0
                                            ? 'text-success'
                                            : 'text-ink-muted'
                                      }
                                    >
                                      {it.variance > 0 ? `+${formatNumber(it.variance)}` : formatNumber(it.variance)}
                                    </span>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* نافذة الجرد الفعلي */}
      {isCountModalOpen && (
        <Dialog
          isOpen={true}
          onClose={() => setIsCountModalOpen(false)}
          title="تسجيل جلسة جرد فعلي للمحل"
          maxWidth="2xl"
        >
          <div className="space-y-4">
            <div className="p-3 bg-warning-bg border border-warning-border rounded-xl text-xs text-warning flex items-start gap-2">
              <Info strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 shrink-0 text-warning mt-0.5" />
              <span>
                تبدأ خانات العدد الفعلي فارغة لتجنب التسويات الخاطئة عند تغير الرصيد أثناء الجرد. أدخل العدد الفعلي للأصناف التي عددتها فقط، وسيتم رفض الاعتماد إذا تغيّر رصيد أي صنف بعد فتح الجلسة.
              </span>
            </div>

            <div className="flex items-center justify-between text-xs text-ink-muted">
              <span>تم إدخال العدد الفعلي لـ <strong className="text-ink-strong">{enteredCountItemsNum}</strong> من <strong className="text-ink-strong">{products.length}</strong> صنف</span>
            </div>

            {(countFormError || stocktakeClosedDayMsg) && (
              <div role="alert" className="p-3 rounded-xl bg-danger-bg border border-danger-border text-danger-text text-xs font-bold">
                {countFormError || stocktakeClosedDayMsg}
              </div>
            )}

            <div className="max-h-96 overflow-y-auto border border-line rounded-control">
              <table className="w-full text-right text-xs">
                <thead className="bg-surface-alt text-ink font-bold border-b border-line sticky top-0 z-10">
                  <tr>
                    <th className="p-2.5">الصنف</th>
                    <th className="p-2.5 text-center">إجمالي الوارد</th>
                    <th className="p-2.5 text-center">المباع</th>
                    <th className="p-2.5 text-center">التالف</th>
                    <th className="p-2.5 text-center">الرصيد الحالي (للمرجعية)</th>
                    <th className="p-2.5 text-center w-36">العدد الفعلي</th>
                    <th className="p-2.5 text-center">الفارق</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-divider">
                  {products.map((p) => {
                    const rawVal = countItems[p.id] ?? '';
                    const hasValue = rawVal.trim() !== '';
                    const parsedCount = hasValue ? parseFloat(rawVal) : NaN;
                    const isValidValue = hasValue && Number.isFinite(parsedCount) && parsedCount >= 0;
                    const variance = isValidValue ? Number((parsedCount - p.currentStock).toFixed(2)) : null;
                    const cost = p.costPrice + p.extraCost;
                    const varCost = variance !== null ? variance * cost : 0;
                    const summary = stockSummaryByProduct.get(p.id);

                    return (
                      <tr key={p.id}>
                        <td className="p-2.5">
                          <p className="font-bold text-ink-strong truncate max-w-[180px]">{p.name}</p>
                        </td>
                        <td className="p-2.5 text-center font-mono font-bold text-success">
                          +{formatNumber(summary?.totalIn ?? p.openingStock)}
                        </td>
                        <td className="p-2.5 text-center font-mono font-bold text-info">
                          {formatNumber(summary?.totalSold ?? 0)}
                        </td>
                        <td className="p-2.5 text-center font-mono font-bold text-danger-text">
                          {(summary?.totalDamaged ?? 0) > 0
                            ? `-${formatNumber(summary?.totalDamaged ?? 0)}`
                            : formatNumber(0)}
                        </td>
                        <td className="p-2.5 text-center font-mono font-bold text-ink-strong">
                          {formatNumber(p.currentStock)}
                        </td>
                        <td className="p-2.5 space-y-1">
                          <input
                            type="number"
                            inputMode="decimal"
                            step="0.001"
                            min="0"
                            placeholder="أدخل العدد"
                            value={rawVal}
                            onChange={(e) => {
                              const nextVal = e.target.value;
                              setCountItems((prev) => ({ ...prev, [p.id]: nextVal }));
                            }}
                            className="w-full h-9 px-2 text-center text-xs font-bold border border-line bg-surface text-ink-strong placeholder:text-ink-muted rounded-lg focus:outline-none focus:border-flame"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setCountItems((prev) => ({ ...prev, [p.id]: String(p.currentStock) }))
                            }
                            className="w-full text-[10px] text-primary hover:underline font-semibold"
                          >
                            استخدام الرصيد (مقترح)
                          </button>
                        </td>
                        <td className="p-2.5 text-center">
                          {variance === null ? (
                            <span className="text-ink-muted font-mono">—</span>
                          ) : (
                            <>
                              <span
                                className={`font-black font-mono ${variance < 0
                                  ? 'text-danger-text'
                                  : variance > 0
                                    ? 'text-success'
                                    : 'text-ink-muted'
                                  }`}
                              >
                                {variance > 0 ? `+${formatNumber(variance)}` : formatNumber(variance)}
                              </span>
                              {canViewCost && (
                                <p className="text-[10px] text-ink-muted font-mono">{formatCurrency(varCost)}</p>
                              )}
                            </>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div>
              <label className="text-xs font-bold text-ink block mb-1">ملاحظات الجرد</label>
              <input
                type="text"
                value={countNotes}
                onChange={(e) => setCountNotes(e.target.value)}
                placeholder="مثال: جرد نصف شهري لبضاعة الإكسسوار والشواحن"
                className="w-full h-10 px-3 text-xs border border-line bg-surface text-ink-strong placeholder:text-ink-muted rounded-xl focus:outline-none focus:border-flame"
              />
            </div>

            <div className="pt-2 border-t border-divider flex justify-end gap-2">
              <Button variant="outline" size="md" onClick={() => setIsCountModalOpen(false)}>
                إلغاء
              </Button>
              <Button variant="primary" size="md" isLoading={isSavingCount} onClick={handleSaveDraft}>
                حفظ مسودة الجرد للمراجعة
              </Button>
            </div>
          </div>
        </Dialog>
      )}
    </div>
  );
}
