'use client';

import React, { useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Bike,
  Phone,
  MapPin,
  Clock,
  Banknote,
  CheckCircle2,
  XCircle,
  Truck,
  ChefHat,
  ChevronLeft,
  Lock,
} from 'lucide-react';
import { useShop } from '@/lib/store/shop-store';
import {
  DELIVERY_STATUS_LABELS,
  DELIVERY_PAYMENT_METHOD_LABELS,
  getElapsedMinutes,
  getDeliveryDurationMinutes,
  formatDurationArabic,
  formatElapsedMinutesArabic,
  formatDeliveryTime12h,
  formatArabicTime12h,
  formatArabicDateShort,
  isDeliveryOverdue,
  type DeliveryOrder,
  type DeliveryStatus,
  type DeliveryCollectMethod,
} from '@/lib/delivery';
import { Button, SaveButtonState } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { formatCurrency } from '@/lib/formatters';
import { DEFAULT_SHOP_TIMEZONE, toShopDateKey } from '@/lib/timezone';
import { getActiveWallets, resolveWalletName } from '@/lib/wallets';
import { ICON_TOKENS } from '@/lib/design-tokens';

const TIMELINE_STEPS: Array<{
  status: 'received' | 'ready' | 'dispatched' | 'delivered';
  timestampField: 'receivedAt' | 'readyAt' | 'dispatchedAt' | 'deliveredAt';
}> = [
  { status: 'received', timestampField: 'receivedAt' },
  { status: 'ready', timestampField: 'readyAt' },
  { status: 'dispatched', timestampField: 'dispatchedAt' },
  { status: 'delivered', timestampField: 'deliveredAt' },
];

type DeliveryFilterKey =
  | 'active'
  | 'received'
  | 'ready'
  | 'dispatched'
  | 'delivered'
  | 'cancelled';

function getStatusDotAndTextClasses(status: DeliveryStatus): {
  dot: string;
  text: string;
} {
  if (status === 'ready') return { dot: 'bg-warning', text: 'text-warning' };
  if (status === 'dispatched') return { dot: 'bg-primary', text: 'text-primary' };
  if (status === 'delivered') return { dot: 'bg-success', text: 'text-success' };
  if (status === 'cancelled') return { dot: 'bg-danger', text: 'text-danger' };
  return { dot: 'bg-ink-muted/40', text: 'text-ink-muted' };
}

export default function DeliveryPage() {
  const {
    deliveryOrders = [],
    deliveryOrderEvents = [],
    salesInvoices = [],
    invoicePayments = [],
    shopWallets = [],
    features = { preparations: false, returns: true, delivery: false },
    shopTimezone = DEFAULT_SHOP_TIMEZONE,
    updateDeliveryStatus,
    collectInvoicePayment,
    can,
    isInitialLoading,
  } = useShop();
  const tz = shopTimezone || DEFAULT_SHOP_TIMEZONE;

  const [activeFilter, setActiveFilter] = useState<DeliveryFilterKey>('active');
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);

  // حوار إلغاء طلب الدليفري
  const [cancelOrder, setCancelOrder] = useState<DeliveryOrder | null>(null);
  const [cancelNote, setCancelNote] = useState('');
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [cancelSaveState, setCancelSaveState] = useState<SaveButtonState>('idle');
  const cancelLockRef = useRef(false);

  // حوار تحصيل قيمة الفاتورة
  const [collectOrder, setCollectOrder] = useState<{
    delivery: DeliveryOrder;
    invoiceNumber: string;
    remainingAmount: number;
  } | null>(null);
  const [collectMethod, setCollectMethod] = useState<DeliveryCollectMethod>('cash');
  const [collectWalletId, setCollectWalletId] = useState<string | null>(null);
  const [collectAmountInput, setCollectAmountInput] = useState('');
  const [collectNotes, setCollectNotes] = useState('');
  const [collectError, setCollectError] = useState<string | null>(null);
  const [collectSaveState, setCollectSaveState] = useState<SaveButtonState>('idle');
  const collectLockRef = useRef(false);

  const activeWallets = useMemo(() => getActiveWallets(shopWallets), [shopWallets]);

  const invoiceById = useMemo(() => {
    const map = new Map<string, (typeof salesInvoices)[number]>();
    for (const inv of salesInvoices) {
      map.set(inv.id, inv);
    }
    return map;
  }, [salesInvoices]);

  const countsByStatus = useMemo(() => {
    const counts: Record<DeliveryStatus, number> = {
      received: 0,
      ready: 0,
      dispatched: 0,
      delivered: 0,
      cancelled: 0,
    };
    for (const d of deliveryOrders) {
      if (d.status in counts) {
        counts[d.status] += 1;
      }
    }
    return counts;
  }, [deliveryOrders]);

  const activeOrders = useMemo(
    () =>
      deliveryOrders
        .filter((d) => d.status === 'received' || d.status === 'ready' || d.status === 'dispatched')
        .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt)),
    [deliveryOrders]
  );

  const deliveredOrders = useMemo(
    () =>
      deliveryOrders
        .filter((d) => d.status === 'delivered')
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)),
    [deliveryOrders]
  );

  const cancelledOrders = useMemo(
    () =>
      deliveryOrders
        .filter((d) => d.status === 'cancelled')
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)),
    [deliveryOrders]
  );

  const filteredOrders = useMemo(() => {
    if (activeFilter === 'active') return activeOrders;
    if (activeFilter === 'delivered') return deliveredOrders;
    if (activeFilter === 'cancelled') return cancelledOrders;
    return activeOrders.filter((d) => d.status === activeFilter);
  }, [activeFilter, activeOrders, deliveredOrders, cancelledOrders]);

  const filterChips = useMemo<Array<{ key: DeliveryFilterKey; label: string; count: number }>>(
    () => [
      {
        key: 'active',
        label: 'النشطة',
        count: countsByStatus.received + countsByStatus.ready + countsByStatus.dispatched,
      },
      { key: 'received', label: 'تم الاستلام', count: countsByStatus.received },
      { key: 'ready', label: 'تم التجهيز', count: countsByStatus.ready },
      { key: 'dispatched', label: 'في الطريق', count: countsByStatus.dispatched },
      { key: 'delivered', label: 'تم التسليم', count: countsByStatus.delivered },
      { key: 'cancelled', label: 'ملغاة', count: countsByStatus.cancelled },
    ],
    [countsByStatus]
  );

  const emptyStateMessage =
    activeFilter === 'active'
      ? 'لا توجد طلبات نشطة حالياً.'
      : activeFilter === 'delivered'
      ? 'لا توجد طلبات مسلّمة بعد.'
      : activeFilter === 'cancelled'
      ? 'لا توجد طلبات ملغاة.'
      : 'لا توجد طلبات في هذه الحالة.';

  const selectedOrder = useMemo(
    () => (selectedOrderId ? deliveryOrders.find((d) => d.id === selectedOrderId) || null : null),
    [deliveryOrders, selectedOrderId]
  );
  const selectedInvoice = selectedOrder ? invoiceById.get(selectedOrder.invoiceId) : undefined;
  const selectedEvents = useMemo(
    () =>
      selectedOrder
        ? deliveryOrderEvents
            .filter((ev) => ev.deliveryId === selectedOrder.id)
            .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
        : [],
    [deliveryOrderEvents, selectedOrder]
  );

  // مستخدم المطبخ (delivery.view + delivery.update_status فقط) لا يرى أي مبالغ أو أزرار تحصيل أو إلغاء
  const canCollect = can('customers.collect_payment');
  const canUpdateStatus = can('delivery.update_status');
  const canCancel = canUpdateStatus && can('sales.view');
  const canViewMoney =
    canCollect ||
    can('sales.view') ||
    can('pos.view') ||
    can('reports.view') ||
    can('dashboard.view');

  if (!isInitialLoading && !features?.delivery) {
    return (
      <div className="max-w-xl mx-auto mt-10">
        <Card>
          <CardContent className="p-8 text-center space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-warning-bg text-warning flex items-center justify-center mx-auto">
              <Bike strokeWidth={ICON_TOKENS.strokeWidth} className="w-6 h-6" />
            </div>
            <h1 className="text-lg font-black text-ink-strong">ميزة الدليفري غير مفعّلة</h1>
            <p className="text-xs text-ink-muted leading-relaxed">
              شاشة إدارة طلبات الدليفري متاحة فقط لأنشطة المطاعم. يمكنك تغيير نوع النشاط من إعدادات المحل.
            </p>
            <Link href="/settings">
              <Button variant="primary" size="md">
                الذهاب إلى الإعدادات
              </Button>
            </Link>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (!isInitialLoading && !can('delivery.view')) {
    return (
      <div className="max-w-xl mx-auto mt-10">
        <Card>
          <CardContent className="p-8 text-center space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-danger-bg text-danger-text flex items-center justify-center mx-auto">
              <Lock strokeWidth={ICON_TOKENS.strokeWidth} className="w-6 h-6" />
            </div>
            <h1 className="text-lg font-black text-ink-strong">غير مصرح لك بعرض الدليفري</h1>
            <p className="text-xs text-ink-muted">
              تحتاج إلى صلاحية عرض طلبات الدليفري للدخول إلى هذه الشاشة.
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  const handleAdvanceStatus = async (order: DeliveryOrder, nextStatus: DeliveryStatus) => {
    setActionMsg(null);
    setBusyOrderId(order.id);
    const res = await updateDeliveryStatus(order.id, nextStatus);
    setBusyOrderId(null);
    setActionMsg({
      ok: res.ok,
      text: res.ok
        ? nextStatus === 'delivered'
          ? `تم تسليم طلب "${order.customerName}" وإزالته من القائمة النشطة.`
          : `تم نقل طلب "${order.customerName}" إلى «${DELIVERY_STATUS_LABELS[nextStatus]}».`
        : res.error || 'تعذر تحديث حالة الطلب.',
    });
  };

  const handleOpenCancel = (order: DeliveryOrder) => {
    setCancelOrder(order);
    setCancelNote('');
    setCancelError(null);
    setCancelSaveState('idle');
  };

  const handleConfirmCancel = async () => {
    if (!cancelOrder || cancelLockRef.current) return;
    const trimmed = cancelNote.trim();
    if (trimmed.length < 5) {
      setCancelError('يرجى كتابة سبب إلغاء واضح (5 أحرف على الأقل).');
      return;
    }
    cancelLockRef.current = true;
    setCancelSaveState('saving');
    setCancelError(null);
    const res = await updateDeliveryStatus(cancelOrder.id, 'cancelled', trimmed);
    if (!res.ok) {
      setCancelSaveState('idle');
      cancelLockRef.current = false;
      setCancelError(res.error || 'تعذر إلغاء طلب الدليفري.');
      return;
    }
    setCancelSaveState('idle');
    cancelLockRef.current = false;
    setActionMsg({ ok: true, text: `تم إلغاء طلب "${cancelOrder.customerName}".` });
    setCancelOrder(null);
    setCancelNote('');
  };

  const handleOpenCollect = (
    order: DeliveryOrder,
    invoiceNumber: string,
    remainingAmount: number
  ) => {
    setCollectOrder({ delivery: order, invoiceNumber, remainingAmount });
    setCollectMethod('cash');
    setCollectWalletId(null);
    setCollectAmountInput(String(remainingAmount));
    setCollectNotes('');
    setCollectError(null);
    setCollectSaveState('idle');
  };

  const handleConfirmCollect = async () => {
    if (!collectOrder || collectLockRef.current) return;
    const parsed = parseFloat(collectAmountInput);
    if (!Number.isFinite(parsed) || parsed <= 0 || parsed > collectOrder.remainingAmount) {
      setCollectError(
        `أدخل مبلغاً أكبر من صفر ولا يتجاوز المتبقي (${formatCurrency(collectOrder.remainingAmount)}).`
      );
      return;
    }
    if (collectMethod === 'wallet' && activeWallets.length > 0 && !collectWalletId) {
      setCollectError('اختار المحفظة اللي استلمت المبلغ.');
      return;
    }
    collectLockRef.current = true;
    setCollectSaveState('saving');
    setCollectError(null);
    const res = await collectInvoicePayment({
      invoiceId: collectOrder.delivery.invoiceId,
      amount: parsed,
      method: collectMethod,
      walletId: collectMethod === 'wallet' ? collectWalletId : null,
      notes: collectNotes.trim() || undefined,
    });
    if (!res.ok) {
      setCollectSaveState('idle');
      collectLockRef.current = false;
      setCollectError(res.error || 'تعذر تسجيل التحصيل.');
      return;
    }
    setCollectSaveState('idle');
    collectLockRef.current = false;
    setActionMsg({
      ok: true,
      text: `تم تحصيل ${formatCurrency(parsed)} من الفاتورة #${collectOrder.invoiceNumber}.`,
    });
    setCollectOrder(null);
  };

  const actionBanner = actionMsg ? (
    <div
      role={actionMsg.ok ? 'status' : 'alert'}
      className={`p-3 rounded-xl border text-xs font-bold flex items-center justify-between gap-2 ${
        actionMsg.ok
          ? 'bg-success-bg border-success-border text-success'
          : 'bg-danger-bg border-danger-border text-danger-text'
      }`}
    >
      <span>{actionMsg.text}</span>
      <button
        type="button"
        onClick={() => setActionMsg(null)}
        className="hover:underline text-[11px]"
      >
        إخفاء
      </button>
    </div>
  ) : null;

  return (
    <div className="space-y-5">
      <div className="pb-2 border-b border-line flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-ink-strong flex items-center gap-2">
            <span className="inline-flex items-center justify-center w-9 h-9 rounded-xl bg-flame/10 text-flame shrink-0">
              <Bike strokeWidth={ICON_TOKENS.strokeWidth} className="w-5 h-5" />
            </span>
            <span>طلبات الدليفري</span>
          </h1>
          <p className="text-xs text-ink-muted">
            تابع طلبات الدليفري، افتح أي طلب لتفاصيله، وحدّث حالته من جوّه.
          </p>
        </div>
      </div>

      {!selectedOrder && actionBanner}

      {/* شريط الفلاتر (6 شرائح في مجموعتين: الحية | الأرشيف) */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {filterChips.map((chip) => {
          const isActive = activeFilter === chip.key;
          return (
            <React.Fragment key={chip.key}>
              {chip.key === 'delivered' && (
                <span aria-hidden="true" className="w-px h-5 bg-line mx-1 shrink-0" />
              )}
              <button
                type="button"
                aria-pressed={isActive}
                onClick={() => setActiveFilter(chip.key)}
                className={`inline-flex items-center gap-1 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-bold transition-colors ${
                  isActive
                    ? 'bg-flame text-primary-fg shadow-sm'
                    : 'border border-line bg-surface text-ink-muted hover:bg-surface-alt'
                }`}
              >
                <span>{chip.label}</span>
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10px] font-black ${
                    isActive ? 'bg-surface/20' : 'bg-ink/10'
                  }`}
                >
                  {chip.count}
                </span>
              </button>
            </React.Fragment>
          );
        })}
      </div>

      {/* شبكة الطلبات بهيكل ثابت لبطاقات متساوية الارتفاع */}
      {filteredOrders.length === 0 ? (
        <Card>
          <CardContent className="p-10 text-center text-sm text-ink-muted">
            {emptyStateMessage}
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
          {filteredOrders.map((order) => {
            const invoice = invoiceById.get(order.invoiceId);
            const elapsed = getElapsedMinutes(order.createdAt);
            const overdue = isDeliveryOverdue(
              order.status,
              order.createdAt,
              order.promisedTime,
              undefined,
              tz
            );
            const isDelivered = order.status === 'delivered';
            const isCancelled = order.status === 'cancelled';
            const deliveredTs = order.deliveredAt || order.updatedAt || order.createdAt;
            const deliveredTimeLabel = isDelivered ? formatArabicTime12h(deliveredTs, tz) : '';
            const deliveredDuration = isDelivered
              ? formatDurationArabic(getDeliveryDurationMinutes(order.createdAt, deliveredTs))
              : '';
            const cancelledTs = order.updatedAt || order.cancelledAt || order.createdAt;
            const cancelledTimeLabel = isCancelled ? formatArabicTime12h(cancelledTs, tz) : '';
            const itemsCount = invoice?.items?.length ?? 0;
            const kitchenFirstLine = order.kitchenNote
              ? order.kitchenNote.split('\n')[0].trim()
              : '';
            const statusStyle = getStatusDotAndTextClasses(order.status);

            return (
              <button
                key={order.id}
                type="button"
                onClick={() => {
                  setActionMsg(null);
                  setSelectedOrderId(order.id);
                }}
                className={`h-full w-full text-right rounded-card bg-surface p-4 flex flex-col gap-2 border border-line transition-colors hover:bg-surface-alt focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-flame/40 ${
                  isCancelled ? 'opacity-65' : ''
                }`}
              >
                {/* 1. اسم العميل + الوقت (أو وقت التسليم/الإلغاء) + متأخر كنص برتقالي فقط */}
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-black text-ink-strong truncate">
                    {order.customerName}
                  </p>
                  <div className="flex items-center gap-1.5 shrink-0 text-[11px] text-ink-muted">
                    {isDelivered ? (
                      <span className="font-semibold">
                        سُلّم في {deliveredTimeLabel} · خلال {deliveredDuration}
                      </span>
                    ) : isCancelled ? (
                      <span className="font-semibold">أُلغي في {cancelledTimeLabel}</span>
                    ) : (
                      <>
                        <span className="inline-flex items-center gap-1 font-semibold">
                          <Clock strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
                          <span>{formatElapsedMinutesArabic(elapsed)}</span>
                        </span>
                        {overdue && (
                          <span className="text-[11px] font-bold text-warning">متأخر</span>
                        )}
                      </>
                    )}
                  </div>
                </div>

                {/* 2. رقم الفاتورة الثانوي + الحالة (نقطة ملونة + تسمية) */}
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold text-ink-muted font-mono" dir="ltr">
                    #{invoice?.invoiceNumber || '—'}
                  </span>
                  <span
                    className={`inline-flex items-center gap-1.5 text-[11px] font-bold shrink-0 ${statusStyle.text}`}
                  >
                    <span className={`w-2 h-2 rounded-full ${statusStyle.dot}`} />
                    <span>{DELIVERY_STATUS_LABELS[order.status]}</span>
                  </span>
                </div>

                {/* 3. أشرطة المعلومات (ملاحظة المطبخ ثم وقت التسليم أو فراغ بنفس الارتفاع) */}
                <div className="space-y-1 min-h-[32px]" data-card-note="true">
                  {kitchenFirstLine ? (
                    <div className="h-8 rounded-md bg-warning-bg/70 px-2 py-1.5 flex items-center gap-1.5 min-w-0">
                      <ChefHat
                        strokeWidth={ICON_TOKENS.strokeWidth}
                        className="w-3.5 h-3.5 text-warning shrink-0"
                      />
                      <span className="text-xs font-black text-ink-strong truncate">
                        {kitchenFirstLine}
                      </span>
                    </div>
                  ) : null}
                  {order.promisedTime ? (
                    <div className="h-8 rounded-md bg-surface-alt px-2 py-1.5 flex items-center gap-1.5 min-w-0">
                      <Clock
                        strokeWidth={ICON_TOKENS.strokeWidth}
                        className="w-3.5 h-3.5 text-ink-muted shrink-0"
                      />
                      <span className="text-[11px] font-bold text-ink-muted shrink-0">
                        التسليم
                      </span>
                      <span className="text-sm font-black text-ink-strong truncate">
                        {formatDeliveryTime12h(order.promisedTime)}
                      </span>
                    </div>
                  ) : null}
                  {!kitchenFirstLine && !order.promisedTime ? (
                    <div className="h-8" aria-hidden="true" />
                  ) : null}
                </div>

                {/* 4. التذييل بارتفاع ثابت h-5 */}
                <div className="mt-auto pt-1.5 border-t border-divider">
                  <div
                    data-card-footer="true"
                    className="h-5 flex items-center justify-between gap-2 text-[11px]"
                  >
                    <span className="font-semibold text-ink-muted">{itemsCount} صنف</span>
                    <span className="inline-flex items-center gap-0.5 font-bold text-flame shrink-0">
                      <span>التفاصيل</span>
                      <ChevronLeft
                        strokeWidth={ICON_TOKENS.strokeWidth}
                        className="w-3.5 h-3.5"
                      />
                    </span>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* نافذة تفاصيل الطلب والخط الزمني وتحديث الحالة */}
      {selectedOrder && (() => {
        const selectedStatusStyle = getStatusDotAndTextClasses(selectedOrder.status);
        const selectedOverdue = isDeliveryOverdue(
          selectedOrder.status,
          selectedOrder.createdAt,
          selectedOrder.promisedTime,
          undefined,
          tz
        );
        const hasStickyActions =
          canUpdateStatus &&
          (selectedOrder.status === 'received' ||
            selectedOrder.status === 'ready' ||
            selectedOrder.status === 'dispatched');
        const selDeliveredTs =
          selectedOrder.deliveredAt || selectedOrder.updatedAt || selectedOrder.createdAt;
        const selCancelledTs =
          selectedOrder.updatedAt || selectedOrder.cancelledAt || selectedOrder.createdAt;

        return (
        <Dialog
          isOpen={true}
          onClose={() => {
            if (busyOrderId !== selectedOrder.id) {
              setSelectedOrderId(null);
            }
          }}
          title={`طلب #${selectedInvoice?.invoiceNumber || '—'} - ${selectedOrder.customerName}`}
          maxWidth="lg"
          isDirty={false}
        >
          <div className={`space-y-4 ${hasStickyActions ? 'pb-16' : ''}`}>
            {actionBanner}

            {/* أ. الحالة الآن */}
            <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-surface-alt border border-line">
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold text-ink-muted">الحالة الآن:</span>
                <span
                  className={`inline-flex items-center gap-1.5 text-xs font-bold ${selectedStatusStyle.text}`}
                >
                  <span className={`w-2 h-2 rounded-full ${selectedStatusStyle.dot}`} />
                  <span>{DELIVERY_STATUS_LABELS[selectedOrder.status]}</span>
                </span>
                {selectedOverdue && (
                  <span className="text-[11px] font-bold text-warning">متأخر</span>
                )}
              </div>
              <span className="text-xs font-semibold text-ink-muted inline-flex items-center gap-1">
                {selectedOrder.status === 'delivered' ? (
                  <span>
                    سُلّم في {formatArabicTime12h(selDeliveredTs, tz)} · خلال{' '}
                    {formatDurationArabic(
                      getDeliveryDurationMinutes(selectedOrder.createdAt, selDeliveredTs)
                    )}
                  </span>
                ) : selectedOrder.status === 'cancelled' ? (
                  <span>أُلغي في {formatArabicTime12h(selCancelledTs, tz)}</span>
                ) : (
                  <>
                    <Clock strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
                    <span>
                      {formatElapsedMinutesArabic(getElapsedMinutes(selectedOrder.createdAt))}
                    </span>
                  </>
                )}
              </span>
            </div>

            {selectedOrder.status === 'delivered' && (
              <div className="p-3 rounded-xl bg-success-bg border border-success-border text-xs font-bold text-success flex items-center gap-2">
                <CheckCircle2 strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 shrink-0" />
                <span>تم تسليم هذا الطلب بنجاح وأُزيل من القائمة النشطة.</span>
              </div>
            )}

            {/* ب. المسار (التاريخ مرة واحدة بالأعلى، والوقت أسفل كل خطوة) */}
            <div className="space-y-2">
              {(() => {
                const reachedSteps = TIMELINE_STEPS.map((step) => {
                  const matchingEvent = selectedEvents.find((ev) => ev.toStatus === step.status);
                  const stepTimestamp =
                    selectedOrder[step.timestampField] || matchingEvent?.createdAt || null;
                  return {
                    status: step.status,
                    timestamp: stepTimestamp,
                    note: matchingEvent?.note || null,
                    dateKey: stepTimestamp ? toShopDateKey(stepTimestamp, tz) : '',
                    dateLabel: stepTimestamp ? formatArabicDateShort(stepTimestamp, tz) : '',
                    timeLabel: stepTimestamp ? formatArabicTime12h(stepTimestamp, tz) : '',
                  };
                }).filter(
                  (
                    step
                  ): step is {
                    status: 'received' | 'ready' | 'dispatched' | 'delivered';
                    timestamp: string;
                    note: string | null;
                    dateKey: string;
                    dateLabel: string;
                    timeLabel: string;
                  } => Boolean(step.timestamp)
                );
                const hasPendingSteps = reachedSteps.length < TIMELINE_STEPS.length;

                return (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <h4 className="text-xs font-black text-ink-strong">المسار</h4>
                      {reachedSteps[0]?.dateLabel && (
                        <span className="text-[11px] font-bold text-ink-muted">
                          {reachedSteps[0].dateLabel}
                        </span>
                      )}
                    </div>
                    <ol className="space-y-2.5">
                      {reachedSteps.map((step, idx) => {
                        const showDateChange =
                          idx > 0 && step.dateKey !== reachedSteps[idx - 1].dateKey;
                        const showRailBelow = idx < reachedSteps.length - 1 || hasPendingSteps;
                        return (
                          <li key={step.status} className="relative pr-5 text-xs">
                            <span className="absolute right-0 top-1 w-2.5 h-2.5 rounded-full bg-success" />
                            {showRailBelow && (
                              <span
                                className={`absolute right-[4px] top-[14px] bottom-[-14px] w-px ${
                                  idx < reachedSteps.length - 1 ? 'bg-success' : 'bg-line'
                                }`}
                              />
                            )}
                            <div className="font-bold text-ink-strong">
                              {DELIVERY_STATUS_LABELS[step.status]}
                            </div>
                            {showDateChange && (
                              <div className="text-[10px] font-bold text-ink-muted mt-0.5">
                                {step.dateLabel}
                              </div>
                            )}
                            <div className="text-[10px] font-mono text-ink-muted mt-0.5">
                              {step.timeLabel}
                            </div>
                            {step.note && (
                              <p className="text-[11px] text-ink mt-0.5">{step.note}</p>
                            )}
                          </li>
                        );
                      })}
                      {hasPendingSteps && (
                        <li className="relative pr-5 text-[11px] text-ink-muted">
                          <span className="absolute right-0 top-1 w-2.5 h-2.5 rounded-full border border-line bg-surface" />
                          <span>لم يبدأ بعد</span>
                        </li>
                      )}
                    </ol>
                  </div>
                );
              })()}
            </div>

            {/* ج. بيانات العميل */}
            <div className="p-2.5 rounded-xl bg-surface-alt border border-line space-y-1 text-xs">
              <h4 className="font-black text-ink-strong mb-1">بيانات العميل</h4>
              <p className="font-bold text-ink-strong">{selectedOrder.customerName}</p>
              <a
                href={`tel:${selectedOrder.customerPhone}`}
                dir="ltr"
                className="inline-flex items-center gap-1.5 font-mono font-bold text-primary hover:underline"
              >
                <Phone strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5 shrink-0" />
                <span>{selectedOrder.customerPhone}</span>
              </a>
              <p className="text-ink flex items-start gap-1.5 leading-relaxed">
                <MapPin strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5 shrink-0 mt-0.5 text-ink-muted" />
                <span>{selectedOrder.customerAddress}</span>
              </p>
              {selectedOrder.driverName && (
                <p className="text-[11px] text-ink-muted">
                  المندوب: <strong className="text-ink-strong">{selectedOrder.driverName}</strong>
                </p>
              )}
            </div>

            {/* د. الملاحظات */}
            {(selectedOrder.kitchenNote ||
              selectedOrder.promisedTime ||
              selectedOrder.notes ||
              (selectedOrder.status === 'cancelled' && selectedOrder.cancelledReason)) && (
              <div className="space-y-2">
                <h4 className="text-xs font-black text-ink-strong">الملاحظات</h4>
                {selectedOrder.kitchenNote && (
                  <div
                    role="note"
                    data-kitchen-note-block="true"
                    className="bg-warning-bg border-2 border-warning-border rounded-lg p-2.5 space-y-1"
                  >
                    <div className="flex items-center gap-1.5 text-[11px] font-black text-warning">
                      <ChefHat strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5 shrink-0" />
                      <span>ملاحظة للمطبخ</span>
                    </div>
                    <p className="text-sm font-bold text-ink-strong leading-relaxed whitespace-pre-wrap">
                      {selectedOrder.kitchenNote}
                    </p>
                  </div>
                )}
                {selectedOrder.promisedTime && (
                  <div
                    data-promised-time-band="true"
                    className="rounded-md bg-surface-alt px-2.5 py-2 flex items-center gap-1.5"
                  >
                    <Clock strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5 text-ink-muted shrink-0" />
                    <span className="text-[11px] font-bold text-ink-muted">التسليم</span>
                    <span className="text-sm font-black text-ink-strong">
                      {formatDeliveryTime12h(selectedOrder.promisedTime)}
                    </span>
                  </div>
                )}
                {selectedOrder.notes && (
                  <p className="text-xs text-ink bg-surface-alt border border-line rounded-lg p-2.5">
                    <span className="font-bold text-ink-strong">ملاحظات التوصيل: </span>
                    <span>{selectedOrder.notes}</span>
                  </p>
                )}
                {selectedOrder.status === 'cancelled' && selectedOrder.cancelledReason && (
                  <p className="text-xs text-danger-text bg-danger-bg border border-danger-border rounded-lg p-2.5 font-bold">
                    سبب الإلغاء: {selectedOrder.cancelledReason}
                  </p>
                )}
              </div>
            )}

            {/* هـ. الأصناف (بدون أي أسعار) */}
            {selectedInvoice && selectedInvoice.items && selectedInvoice.items.length > 0 && (
              <div className="space-y-1.5 pt-2 border-t border-divider">
                <h4 className="text-xs font-black text-ink-strong">الأصناف</h4>
                <ul className="space-y-1.5 text-xs">
                  {selectedInvoice.items.map((item) => (
                    <li
                      key={item.id}
                      className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg bg-surface-alt border border-line"
                    >
                      <span className="font-bold text-ink-strong">
                        {item.productName}
                        {item.preparationName ? ` (${item.preparationName})` : ''}
                      </span>
                      <span className="font-mono font-bold text-ink shrink-0">
                        × {item.quantity}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* حالة الدفع والمبالغ (تُخفى بالكامل عن مستخدم المطبخ) */}
            {canViewMoney && selectedInvoice && (() => {
              const remainingAmount = Number(selectedInvoice.remainingAmount ?? 0);
              const isPaid = remainingAmount <= 0;
              return (
                <div className="pt-3 border-t border-divider flex items-center justify-between gap-2 text-xs">
                  <div>
                    <span className="text-ink-muted text-[11px] block">الإجمالي</span>
                    <span className="font-mono font-black text-ink-strong">
                      {formatCurrency(selectedInvoice.totalAmount)}
                    </span>
                  </div>
                  <div className="flex flex-col items-end gap-1">
                    <div className="flex items-center gap-2">
                      {isPaid ? (
                        <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-success">
                          <span className="w-2 h-2 rounded-full bg-success" />
                          <span>مدفوع</span>
                        </span>
                      ) : (
                        <>
                          <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-warning">
                            <span className="w-2 h-2 rounded-full bg-warning" />
                            <span>معلقة</span>
                          </span>
                          {canCollect && selectedInvoice.status !== 'cancelled' && (
                            <Button
                              type="button"
                              variant="primary"
                              size="sm"
                              onClick={() =>
                                handleOpenCollect(
                                  selectedOrder,
                                  selectedInvoice.invoiceNumber,
                                  remainingAmount
                                )
                              }
                              className="text-xs gap-1"
                            >
                              <Banknote strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
                              <span>تحصيل</span>
                            </Button>
                          )}
                        </>
                      )}
                    </div>
                    {invoicePayments
                      .filter((ip) => ip.invoiceId === selectedInvoice.id)
                      .map((ip) => (
                        <span key={ip.id} className="text-[11px] font-semibold text-ink-muted">
                          {ip.method === 'wallet'
                            ? `محفظة · ${resolveWalletName(shopWallets, ip.walletId)}`
                            : DELIVERY_PAYMENT_METHOD_LABELS[ip.method]}
                          {' · '}
                          <span className="font-mono">{formatCurrency(ip.amount)}</span>
                        </span>
                      ))}
                  </div>
                </div>
              );
            })()}
          </div>

          {/* و. أزرار الإجراءات */}
          {hasStickyActions && (
            <div className="sticky bottom-0 -mx-4 sm:-mx-6 -mb-4 sm:-mb-6 px-4 sm:px-6 py-3 bg-surface border-t border-divider flex flex-wrap items-center gap-2">
              {selectedOrder.status === 'received' && (
                <Button
                  type="button"
                  variant="primary"
                  size="md"
                  disabled={busyOrderId === selectedOrder.id}
                  onClick={() => handleAdvanceStatus(selectedOrder, 'ready')}
                  className="flex-1 text-xs font-bold gap-1.5"
                >
                  <ChefHat strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
                  <span>تم التجهيز</span>
                </Button>
              )}
              {selectedOrder.status === 'ready' && (
                <Button
                  type="button"
                  variant="primary"
                  size="md"
                  disabled={busyOrderId === selectedOrder.id}
                  onClick={() => handleAdvanceStatus(selectedOrder, 'dispatched')}
                  className="flex-1 text-xs font-bold gap-1.5"
                >
                  <Truck strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
                  <span>في الطريق</span>
                </Button>
              )}
              {selectedOrder.status === 'dispatched' && (
                <Button
                  type="button"
                  variant="primary"
                  size="md"
                  disabled={busyOrderId === selectedOrder.id}
                  onClick={() => handleAdvanceStatus(selectedOrder, 'delivered')}
                  className="flex-1 text-xs font-bold gap-1.5"
                >
                  <CheckCircle2 strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
                  <span>تم التسليم</span>
                </Button>
              )}
              {canCancel &&
                (selectedOrder.status === 'received' || selectedOrder.status === 'ready') && (
                  <Button
                    type="button"
                    variant="outline"
                    size="md"
                    disabled={busyOrderId === selectedOrder.id}
                    onClick={() => handleOpenCancel(selectedOrder)}
                    className="text-xs font-bold text-danger-text border-danger-border hover:bg-danger-bg gap-1.5"
                  >
                    <XCircle strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
                    <span>إلغاء</span>
                  </Button>
                )}
            </div>
          )}
        </Dialog>
        );
      })()}

      {/* حوار إلغاء طلب الدليفري */}
      {cancelOrder && (
        <Dialog
          isOpen={true}
          onClose={() => {
            if (cancelSaveState !== 'saving') setCancelOrder(null);
          }}
          title={`إلغاء طلب الدليفري — ${cancelOrder.customerName}`}
          maxWidth="sm"
          isDirty={false}
        >
          <div className="space-y-4">
            {cancelError && (
              <div
                role="alert"
                className="p-2.5 rounded-xl bg-danger-bg border border-danger-border text-xs text-danger-text font-bold"
              >
                {cancelError}
              </div>
            )}
            <div>
              <label htmlFor="delivery-cancel-note" className="text-xs font-bold text-ink block mb-1">
                سبب الإلغاء (5 أحرف على الأقل) <span className="text-danger-text">*</span>
              </label>
              <textarea
                id="delivery-cancel-note"
                rows={3}
                value={cancelNote}
                onChange={(e) => {
                  setCancelError(null);
                  setCancelNote(e.target.value);
                }}
                placeholder="مثال: العميل اعتذر عن الطلب قبل خروج المندوب"
                className="w-full p-3 text-xs border border-line bg-surface text-ink-strong rounded-xl focus:outline-none focus:border-flame"
              />
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-divider">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={cancelSaveState === 'saving'}
                onClick={() => setCancelOrder(null)}
              >
                رجوع
              </Button>
              <Button
                type="button"
                variant="danger"
                size="sm"
                saveState={cancelSaveState}
                disabled={cancelNote.trim().length < 5 || cancelSaveState === 'saving'}
                onClick={handleConfirmCancel}
              >
                تأكيد الإلغاء
              </Button>
            </div>
          </div>
        </Dialog>
      )}

      {/* حوار تحصيل قيمة الفاتورة */}
      {collectOrder && (
        <Dialog
          isOpen={true}
          onClose={() => {
            if (collectSaveState !== 'saving') setCollectOrder(null);
          }}
          title={`تحصيل الفاتورة #${collectOrder.invoiceNumber}`}
          maxWidth="sm"
          isDirty={false}
        >
          <div className="space-y-4">
            <div className="p-3 rounded-xl bg-surface-alt border border-line text-xs flex justify-between">
              <span className="text-ink-muted">المتبقي على الفاتورة:</span>
              <strong className="font-mono text-danger-text">
                {formatCurrency(collectOrder.remainingAmount)}
              </strong>
            </div>
            {collectError && (
              <div
                role="alert"
                className="p-2.5 rounded-xl bg-danger-bg border border-danger-border text-xs text-danger-text font-bold"
              >
                {collectError}
              </div>
            )}
            <div>
              <span className="text-xs font-bold text-ink block mb-1.5">طريقة التحصيل</span>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {(['cash', 'wallet', 'instapay', 'card'] as DeliveryCollectMethod[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => {
                      setCollectMethod(m);
                      if (m !== 'wallet') setCollectWalletId(null);
                      setCollectError(null);
                    }}
                    className={`h-9 rounded-xl text-xs font-bold border transition-colors ${
                      collectMethod === m
                        ? 'bg-primary border-primary text-primary-fg'
                        : 'bg-surface border-line text-ink hover:bg-surface-alt'
                    }`}
                  >
                    {DELIVERY_PAYMENT_METHOD_LABELS[m]}
                  </button>
                ))}
              </div>
              {collectMethod === 'wallet' && activeWallets.length > 0 && (
                <div className="space-y-1.5 pt-2" data-delivery-collect-wallet-picker="true">
                  <span className="text-xs font-bold text-ink block">المحفظة المستلمة</span>
                  <div className="flex flex-wrap gap-1.5">
                    {activeWallets.map((w) => (
                      <button
                        key={w.id}
                        type="button"
                        aria-pressed={collectWalletId === w.id}
                        onClick={() => {
                          setCollectWalletId(w.id);
                          setCollectError(null);
                        }}
                        className={`py-2 px-3 rounded-xl font-bold border text-xs transition-colors ${
                          collectWalletId === w.id
                            ? 'bg-primary text-primary-fg border-flame'
                            : 'bg-surface-alt text-ink border-line hover:bg-oatmeal/50'
                        }`}
                      >
                        {w.name}
                      </button>
                    ))}
                  </div>
                  {!collectWalletId && (
                    <p className="text-[11px] text-danger-text font-bold">
                      اختار المحفظة اللي استلمت المبلغ.
                    </p>
                  )}
                </div>
              )}
            </div>
            <div>
              <label htmlFor="delivery-collect-amount" className="text-xs font-bold text-ink block mb-1">
                المبلغ المحصّل
              </label>
              <input
                id="delivery-collect-amount"
                type="number"
                step="0.01"
                min="0.01"
                value={collectAmountInput}
                onChange={(e) => {
                  setCollectError(null);
                  setCollectAmountInput(e.target.value);
                }}
                className="w-full h-10 px-3 text-sm font-mono font-bold border border-line bg-surface text-ink-strong rounded-xl focus:outline-none focus:border-flame"
              />
            </div>
            <div>
              <label htmlFor="delivery-collect-notes" className="text-xs font-bold text-ink block mb-1">
                ملاحظات (اختياري)
              </label>
              <input
                id="delivery-collect-notes"
                type="text"
                value={collectNotes}
                onChange={(e) => setCollectNotes(e.target.value)}
                placeholder="مثال: تم التحصيل عن طريق المندوب"
                className="w-full h-10 px-3 text-xs border border-line bg-surface text-ink-strong rounded-xl focus:outline-none focus:border-flame"
              />
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-divider">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={collectSaveState === 'saving'}
                onClick={() => setCollectOrder(null)}
              >
                رجوع
              </Button>
              <Button
                type="button"
                variant="primary"
                size="sm"
                saveState={collectSaveState}
                disabled={
                  collectSaveState === 'saving' ||
                  (collectMethod === 'wallet' && activeWallets.length > 0 && !collectWalletId)
                }
                onClick={handleConfirmCollect}
              >
                تأكيد التحصيل
              </Button>
            </div>
          </div>
        </Dialog>
      )}
    </div>
  );
}
